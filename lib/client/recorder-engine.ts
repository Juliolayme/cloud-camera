/**
 * recorder-engine.ts — MediaRecorder wrapper for Safari iOS.
 *
 * Facts this module respects:
 * - MediaRecorder.isTypeSupported() is the only way to learn what the browser can produce;
 *   Safari produces MP4 (H.264/AAC), Chrome/Firefox produce WebM.
 * - videoBitsPerSecond is a request; recorder.videoBitsPerSecond is what the browser settled on,
 *   and the *actual* encoded bitrate is only known from the file (ffprobe).
 * - start(timeslice) does not guarantee a dataavailable event every timeslice ms; we watch for stalls.
 * - Chunks are handed to the consumer immediately and never accumulated here.
 */
import { DEFAULT_AUDIO_BITS_PER_SECOND, DEFAULT_TIMESLICE_MS } from "../shared/constants";
import { RateMeter } from "./rate-meter";

export const MIME_CANDIDATES: readonly string[] = [
  // Safari (iOS 14.5+): MP4 with H.264 + AAC. Explicit codecs first so we know what we got.
  'video/mp4;codecs="avc1.640028,mp4a.40.2"', // H.264 High@4.0 — 1080p60 capable
  'video/mp4;codecs="avc1.64002a,mp4a.40.2"', // H.264 High@4.2
  'video/mp4;codecs="avc1.4d0028,mp4a.40.2"', // Main@4.0
  "video/mp4;codecs=avc1,mp4a.40.2",
  "video/mp4;codecs=avc1",
  "video/mp4",
  // Non-Safari fallbacks
  'video/webm;codecs="vp9,opus"',
  'video/webm;codecs="vp8,opus"',
  'video/webm;codecs="h264,opus"',
  "video/webm",
];

export interface RecorderSupport {
  hasMediaRecorder: boolean;
  candidates: { mimeType: string; supported: boolean }[];
  chosen: string | null;
  /** Container family of the chosen type. */
  container: "mp4" | "webm" | null;
}

export function detectRecorderSupport(): RecorderSupport {
  if (typeof MediaRecorder === "undefined") {
    return { hasMediaRecorder: false, candidates: [], chosen: null, container: null };
  }
  const candidates = MIME_CANDIDATES.map((mimeType) => {
    let supported = false;
    try {
      supported = MediaRecorder.isTypeSupported(mimeType);
    } catch {
      supported = false;
    }
    return { mimeType, supported };
  });
  const chosen = candidates.find((c) => c.supported)?.mimeType ?? null;
  const container = chosen ? (chosen.startsWith("video/mp4") ? "mp4" : "webm") : null;
  return { hasMediaRecorder: true, candidates, chosen, container };
}

export type RecorderEventKind = "start" | "dataavailable" | "pause" | "resume" | "stop" | "error" | "stalled" | "unexpected-stop";

export interface RecorderEvent {
  kind: RecorderEventKind;
  at: number; // performance.now()
  message?: string;
  errorName?: string;
}

export interface RecorderChunk {
  blob: Blob;
  index: number;
  /** ms since recording start when the chunk arrived */
  atMs: number;
}

export interface RecorderStartOptions {
  mimeType: string;
  videoBitsPerSecond: number;
  audioBitsPerSecond?: number;
  timesliceMs?: number;
  onChunk: (chunk: RecorderChunk) => void;
  onEvent: (event: RecorderEvent) => void;
}

export interface RecorderStats {
  state: RecordingState | "inactive";
  /** The MIME type the browser reports for this recorder (may differ from requested). */
  mimeType: string;
  /** Bitrate the browser settled on (may be 0/undefined on some engines). */
  videoBitsPerSecond: number | null;
  audioBitsPerSecond: number | null;
  chunkCount: number;
  totalBytes: number;
  /** Data generation rate over the last 10 s. */
  bytesPerSecond: number;
  /** Wall-clock recording time excluding pauses. */
  recordedMs: number;
  lastChunkAgoMs: number | null;
}

export class RecorderEngine {
  private recorder: MediaRecorder | null = null;
  private chunkIndex = 0;
  private totalBytes = 0;
  private rate = new RateMeter(10_000, () => performance.now());
  private startedAt = 0;
  private pausedAt = 0;
  private pausedTotal = 0;
  private lastChunkAt: number | null = null;
  private watchdog: number | null = null;
  private stopping = false;
  private stopResolvers: (() => void)[] = [];
  private opts: RecorderStartOptions | null = null;
  private timeslice = DEFAULT_TIMESLICE_MS;

  get state(): RecordingState | "inactive" {
    return this.recorder?.state ?? "inactive";
  }

  start(stream: MediaStream, opts: RecorderStartOptions): void {
    if (this.recorder) throw new Error("Recorder already started");
    if (typeof MediaRecorder === "undefined") throw new Error("MediaRecorder not supported");
    if (!MediaRecorder.isTypeSupported(opts.mimeType)) {
      throw new Error(`MediaRecorder does not support ${opts.mimeType}`);
    }
    this.opts = opts;
    this.timeslice = opts.timesliceMs ?? DEFAULT_TIMESLICE_MS;
    const recorderOptions = {
      videoBitsPerSecond: opts.videoBitsPerSecond,
      audioBitsPerSecond: opts.audioBitsPerSecond ?? DEFAULT_AUDIO_BITS_PER_SECOND,
    };
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, { mimeType: opts.mimeType, ...recorderOptions });
    } catch (e) {
      // Some engines answer isTypeSupported() for a codecs string but reject it in the constructor.
      const base = opts.mimeType.split(";")[0].trim();
      if (base === opts.mimeType) throw e;
      rec = new MediaRecorder(stream, { mimeType: base, ...recorderOptions });
      opts.mimeType = base;
    }
    this.recorder = rec;
    this.chunkIndex = 0;
    this.totalBytes = 0;
    this.rate.reset();
    this.pausedTotal = 0;
    this.stopping = false;

    rec.addEventListener("start", () => {
      this.startedAt = performance.now();
      this.emit("start");
      this.armWatchdog();
    });
    rec.addEventListener("dataavailable", (ev: BlobEvent) => {
      const now = performance.now();
      this.lastChunkAt = now;
      if (ev.data && ev.data.size > 0) {
        this.totalBytes += ev.data.size;
        this.rate.add(ev.data.size);
        const chunk: RecorderChunk = { blob: ev.data, index: this.chunkIndex++, atMs: now - this.startedAt };
        this.emit("dataavailable");
        opts.onChunk(chunk);
      }
    });
    rec.addEventListener("pause", () => {
      this.pausedAt = performance.now();
      this.emit("pause");
    });
    rec.addEventListener("resume", () => {
      this.pausedTotal += performance.now() - this.pausedAt;
      this.emit("resume");
    });
    rec.addEventListener("error", (ev: Event) => {
      const err = (ev as { error?: DOMException }).error;
      this.emit("error", err?.message ?? "MediaRecorder error", err?.name);
    });
    rec.addEventListener("stop", () => {
      this.disarmWatchdog();
      if (!this.stopping) {
        // The browser stopped us (track ended, OS killed the capture session, incoming call…).
        this.emit("unexpected-stop", "MediaRecorder stopped without a stop() call");
      }
      this.emit("stop");
      const resolvers = this.stopResolvers;
      this.stopResolvers = [];
      this.recorder = null;
      resolvers.forEach((r) => r());
    });

    rec.start(this.timeslice);
  }

  pause(): boolean {
    if (this.recorder?.state === "recording") {
      this.recorder.pause();
      return true;
    }
    return false;
  }

  resume(): boolean {
    if (this.recorder?.state === "paused") {
      this.recorder.resume();
      return true;
    }
    return false;
  }

  /** Stops and resolves after the final dataavailable + stop events have fired. */
  stop(): Promise<void> {
    const rec = this.recorder;
    if (!rec || rec.state === "inactive") return Promise.resolve();
    this.stopping = true;
    return new Promise<void>((resolve) => {
      this.stopResolvers.push(resolve);
      try {
        rec.stop();
      } catch (e) {
        this.emit("error", (e as Error).message);
        resolve();
      }
    });
  }

  /** Ask the browser to flush a chunk now (used before pausing/stopping uploads). */
  requestData(): void {
    try {
      if (this.recorder?.state === "recording") this.recorder.requestData();
    } catch {
      /* Safari may throw if nothing is buffered */
    }
  }

  stats(): RecorderStats {
    const now = performance.now();
    const rec = this.recorder;
    const paused = rec?.state === "paused" ? now - this.pausedAt : 0;
    return {
      state: rec?.state ?? "inactive",
      mimeType: rec?.mimeType ?? this.opts?.mimeType ?? "",
      videoBitsPerSecond: rec ? (rec.videoBitsPerSecond ?? null) : null,
      audioBitsPerSecond: rec ? (rec.audioBitsPerSecond ?? null) : null,
      chunkCount: this.chunkIndex,
      totalBytes: this.totalBytes,
      bytesPerSecond: this.rate.bytesPerSecond(),
      recordedMs: this.startedAt ? Math.max(0, now - this.startedAt - this.pausedTotal - paused) : 0,
      lastChunkAgoMs: this.lastChunkAt ? now - this.lastChunkAt : null,
    };
  }

  private emit(kind: RecorderEventKind, message?: string, errorName?: string) {
    this.opts?.onEvent({ kind, at: performance.now(), message, errorName });
  }

  /** Flags a stall if no chunk arrives for 5× the timeslice while recording. */
  private armWatchdog() {
    this.disarmWatchdog();
    this.watchdog = window.setInterval(() => {
      const rec = this.recorder;
      if (!rec || rec.state !== "recording") return;
      const ref = this.lastChunkAt ?? this.startedAt;
      const silence = performance.now() - ref;
      if (silence > this.timeslice * 5) {
        this.emit("stalled", `No data from MediaRecorder for ${Math.round(silence / 1000)} s`);
      }
    }, this.timeslice * 2);
  }

  private disarmWatchdog() {
    if (this.watchdog !== null) {
      clearInterval(this.watchdog);
      this.watchdog = null;
    }
  }
}
