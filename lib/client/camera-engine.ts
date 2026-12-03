/**
 * camera-engine.ts — getUserMedia with an explicit constraint ladder, honest reporting of
 * requested vs. actual track settings, device/track event tracking, camera switching and
 * Screen Wake Lock.
 *
 * Terminology (kept distinct throughout the app):
 *   requestedFps  — what we asked getUserMedia for
 *   trackFps      — MediaStreamTrack.getSettings().frameRate (what the capture pipeline claims)
 *   previewFps    — frames actually presented to the <video> element (requestVideoFrameCallback)
 *   encodedFps    — frames in the uploaded file (ffprobe on the server; see validation module)
 */
import { QUALITY_MODES, type QualityMode } from "../shared/constants";

export type FacingMode = "environment" | "user";

export interface CameraSupport {
  secureContext: boolean;
  hasMediaDevices: boolean;
  hasGetUserMedia: boolean;
  supportedConstraints: Record<string, boolean>;
  hasRequestVideoFrameCallback: boolean;
  hasWakeLock: boolean;
  hasMediaRecorder: boolean;
  userAgent: string;
}

export function detectCameraSupport(): CameraSupport {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const md = nav?.mediaDevices;
  return {
    secureContext: typeof window !== "undefined" ? window.isSecureContext : false,
    hasMediaDevices: !!md,
    hasGetUserMedia: typeof md?.getUserMedia === "function",
    supportedConstraints: md?.getSupportedConstraints ? { ...(md.getSupportedConstraints() as Record<string, boolean>) } : {},
    hasRequestVideoFrameCallback:
      typeof HTMLVideoElement !== "undefined" && "requestVideoFrameCallback" in HTMLVideoElement.prototype,
    hasWakeLock: !!nav && "wakeLock" in nav,
    hasMediaRecorder: typeof MediaRecorder !== "undefined",
    userAgent: nav?.userAgent ?? "",
  };
}

export interface ConstraintAttempt {
  label: string;
  video: MediaTrackConstraints;
  ok: boolean;
  errorName?: string;
  errorMessage?: string;
  settings?: MediaTrackSettings;
}

export interface CameraOpenOptions {
  facingMode: FacingMode;
  quality: QualityMode;
  audio: boolean;
  /** Prefer an exact deviceId (from enumerateDevices) over facingMode. */
  deviceId?: string;
}

export interface CameraOpenResult {
  stream: MediaStream;
  videoTrack: MediaStreamTrack;
  audioTrack: MediaStreamTrack | null;
  settings: MediaTrackSettings;
  capabilities: MediaTrackCapabilities | null;
  attempts: ConstraintAttempt[];
  requested: { width: number; height: number; frameRate: number };
  /** True only if getSettings() reports the requested width/height and fps within 2%. */
  meetsRequest: boolean;
  /** Human readable notes about what was and was not achieved. */
  notes: string[];
}

/**
 * Build the constraint ladder for a quality mode. Order matters:
 * 1. exact facing + exact resolution + exact fps — fails fast with OverconstrainedError if unsupported
 * 2. exact facing + ideal resolution + ideal fps — browser picks the closest mode
 * 3. ideal facing + ideal resolution + ideal fps — for devices that do not label facingMode
 * 4./5. same with ideal 30 fps — the sanctioned fallback
 * 6. facingMode only — last resort, whatever the device gives
 */
export function buildConstraintLadder(opts: CameraOpenOptions): { label: string; video: MediaTrackConstraints }[] {
  const q = QUALITY_MODES[opts.quality];
  const facingExact: MediaTrackConstraints = opts.deviceId
    ? { deviceId: { exact: opts.deviceId } }
    : { facingMode: { exact: opts.facingMode } };
  const facingIdeal: MediaTrackConstraints = opts.deviceId
    ? { deviceId: { exact: opts.deviceId } }
    : { facingMode: opts.facingMode };
  const res = { width: { ideal: q.width }, height: { ideal: q.height } };
  const ladder: { label: string; video: MediaTrackConstraints }[] = [
    {
      label: `exact ${q.width}x${q.height}@${q.frameRate}`,
      video: { ...facingExact, width: { exact: q.width }, height: { exact: q.height }, frameRate: { exact: q.frameRate } },
    },
    { label: `ideal ${q.width}x${q.height}@${q.frameRate}`, video: { ...facingExact, ...res, frameRate: { ideal: q.frameRate } } },
    { label: `ideal ${q.width}x${q.height}@${q.frameRate} (facing ideal)`, video: { ...facingIdeal, ...res, frameRate: { ideal: q.frameRate } } },
  ];
  if (q.frameRate !== 30) {
    ladder.push({ label: `ideal ${q.width}x${q.height}@30`, video: { ...facingExact, ...res, frameRate: { ideal: 30 } } });
    ladder.push({ label: `ideal ${q.width}x${q.height}@30 (facing ideal)`, video: { ...facingIdeal, ...res, frameRate: { ideal: 30 } } });
  }
  ladder.push({ label: "facingMode only", video: { ...facingIdeal } });
  return ladder;
}

function audioConstraints(): MediaTrackConstraints {
  return { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 1 } };
}

export async function openCamera(opts: CameraOpenOptions): Promise<CameraOpenResult> {
  const support = detectCameraSupport();
  if (!support.secureContext) throw new Error("Camera requires HTTPS (secure context).");
  if (!support.hasGetUserMedia) throw new Error("navigator.mediaDevices.getUserMedia is not available in this browser.");

  const q = QUALITY_MODES[opts.quality];
  const attempts: ConstraintAttempt[] = [];
  let stream: MediaStream | null = null;
  let lastError: unknown = null;

  for (const step of buildConstraintLadder(opts)) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: step.video,
        audio: opts.audio ? audioConstraints() : false,
      });
      const t = stream.getVideoTracks()[0];
      attempts.push({ label: step.label, video: step.video, ok: true, settings: t?.getSettings() });
      break;
    } catch (e) {
      lastError = e;
      const err = e as { name?: string; message?: string };
      attempts.push({ label: step.label, video: step.video, ok: false, errorName: err.name, errorMessage: err.message });
      // Permission problems will not be fixed by relaxing constraints.
      if (err.name === "NotAllowedError" || err.name === "SecurityError") break;
    }
  }
  if (!stream) {
    const err = lastError as { name?: string; message?: string } | null;
    throw new Error(`Could not open camera (${err?.name ?? "unknown"}): ${err?.message ?? ""}`);
  }

  const videoTrack = stream.getVideoTracks()[0];
  const audioTrack = stream.getAudioTracks()[0] ?? null;
  const notes: string[] = [];

  // Second chance: if the track is below target fps but the hardware claims it can do more, ask again.
  let capabilities: MediaTrackCapabilities | null = null;
  try {
    capabilities = typeof videoTrack.getCapabilities === "function" ? videoTrack.getCapabilities() : null;
  } catch {
    capabilities = null;
  }
  let settings = videoTrack.getSettings();
  const maxFps = capabilities?.frameRate?.max;
  if (settings.frameRate && settings.frameRate < q.frameRate - 1 && maxFps && maxFps >= q.frameRate) {
    try {
      await videoTrack.applyConstraints({ frameRate: { ideal: q.frameRate } });
      settings = videoTrack.getSettings();
      notes.push(`applyConstraints(frameRate ${q.frameRate}) → track reports ${settings.frameRate ?? "?"} fps`);
    } catch (e) {
      notes.push(`applyConstraints(frameRate ${q.frameRate}) rejected: ${(e as Error).name}`);
    }
  }

  const w = settings.width ?? 0;
  const h = settings.height ?? 0;
  const fps = settings.frameRate ?? 0;
  const resOk = (w === q.width && h === q.height) || (w === q.height && h === q.width);
  const fpsOk = fps >= q.frameRate * 0.98;
  if (!resOk) notes.push(`Track resolution ${w}x${h} differs from requested ${q.width}x${q.height}`);
  if (!fpsOk) notes.push(`Track frameRate ${fps || "unknown"} is below requested ${q.frameRate}`);
  if (!capabilities) notes.push("getCapabilities() not available; cannot confirm hardware fps ceiling");
  else if (maxFps) notes.push(`Hardware reports max ${maxFps} fps for this track`);

  return {
    stream,
    videoTrack,
    audioTrack,
    settings,
    capabilities,
    attempts,
    requested: { width: q.width, height: q.height, frameRate: q.frameRate },
    meetsRequest: resOk && fpsOk,
    notes,
  };
}

export function stopStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((t) => {
    try {
      t.stop();
    } catch {
      /* ignore */
    }
  });
}

export type TrackEventKind = "mute" | "unmute" | "ended" | "devicechange";

/** Subscribe to track health events; returns an unsubscribe function (no leaks). */
export function watchTrack(track: MediaStreamTrack, onEvent: (kind: TrackEventKind) => void): () => void {
  const onMute = () => onEvent("mute");
  const onUnmute = () => onEvent("unmute");
  const onEnded = () => onEvent("ended");
  const onDeviceChange = () => onEvent("devicechange");
  track.addEventListener("mute", onMute);
  track.addEventListener("unmute", onUnmute);
  track.addEventListener("ended", onEnded);
  navigator.mediaDevices?.addEventListener?.("devicechange", onDeviceChange);
  return () => {
    track.removeEventListener("mute", onMute);
    track.removeEventListener("unmute", onUnmute);
    track.removeEventListener("ended", onEnded);
    navigator.mediaDevices?.removeEventListener?.("devicechange", onDeviceChange);
  };
}

export async function listVideoInputs(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === "videoinput");
}

/* ---------------- Preview FPS meter (requestVideoFrameCallback) ---------------- */

export interface PreviewFpsSample {
  /** Presented frames per second over the last interval, from metadata.presentedFrames deltas. */
  fps: number;
  /** Total frames presented since the meter started. */
  presentedFrames: number;
  supported: boolean;
}

type RvfcVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: { presentedFrames: number }) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/**
 * Measures the *preview* frame rate using requestVideoFrameCallback. This counts frames the
 * compositor presented to the <video> element, which is not the same as encoded frames —
 * but it is the best in-page signal of whether the camera actually delivers 60 fps.
 */
export function startPreviewFpsMeter(video: HTMLVideoElement, onSample: (s: PreviewFpsSample) => void, intervalMs = 1000): () => void {
  const v = video as RvfcVideo;
  if (typeof v.requestVideoFrameCallback !== "function") {
    onSample({ fps: 0, presentedFrames: 0, supported: false });
    return () => {};
  }
  let handle = 0;
  let stopped = false;
  let lastPresented = -1;
  let lastTime = performance.now();
  let basePresented = -1;
  const tick = (now: number, meta: { presentedFrames: number }) => {
    if (stopped) return;
    if (basePresented < 0) basePresented = meta.presentedFrames;
    if (lastPresented < 0) {
      lastPresented = meta.presentedFrames;
      lastTime = now;
    } else if (now - lastTime >= intervalMs) {
      const frames = meta.presentedFrames - lastPresented;
      const fps = (frames * 1000) / (now - lastTime);
      onSample({ fps: Math.round(fps * 10) / 10, presentedFrames: meta.presentedFrames - basePresented, supported: true });
      lastPresented = meta.presentedFrames;
      lastTime = now;
    }
    handle = v.requestVideoFrameCallback!(tick);
  };
  handle = v.requestVideoFrameCallback(tick);
  return () => {
    stopped = true;
    v.cancelVideoFrameCallback?.(handle);
  };
}

/* ---------------- Screen Wake Lock ---------------- */

export interface WakeLockController {
  supported: boolean;
  release: () => Promise<void>;
  /** Current state for the UI. */
  isActive: () => boolean;
}

type WakeLockSentinelLike = { release: () => Promise<void>; addEventListener: (t: "release", cb: () => void) => void };

/**
 * Keeps the screen on while recording (Safari 16.4+). The lock is lost whenever the page is
 * hidden; we re-acquire on visibilitychange. If unsupported, the UI must tell the user to
 * disable Auto-Lock in iOS Settings — there is no reliable JS fallback that does not hack audio/video.
 */
export async function acquireWakeLock(onChange?: (active: boolean) => void): Promise<WakeLockController> {
  const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<WakeLockSentinelLike> } };
  if (!nav.wakeLock) {
    return { supported: false, release: async () => {}, isActive: () => false };
  }
  let sentinel: WakeLockSentinelLike | null = null;
  let released = false;
  const request = async () => {
    if (released) return;
    try {
      sentinel = await nav.wakeLock!.request("screen");
      onChange?.(true);
      sentinel.addEventListener("release", () => {
        sentinel = null;
        onChange?.(false);
      });
    } catch {
      sentinel = null;
      onChange?.(false);
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible" && !sentinel) void request();
  };
  document.addEventListener("visibilitychange", onVisibility);
  await request();
  return {
    supported: true,
    isActive: () => !!sentinel,
    release: async () => {
      released = true;
      document.removeEventListener("visibilitychange", onVisibility);
      try {
        await sentinel?.release();
      } catch {
        /* ignore */
      }
      sentinel = null;
      onChange?.(false);
    },
  };
}
