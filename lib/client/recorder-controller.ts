/**
 * recorder-controller.ts — orchestrates camera, recorder and upload engines for the UI.
 * Framework-agnostic: the React screen subscribes to snapshots.
 */
import { QUALITY_MODES, type QualityMode } from "../shared/constants";
import type { RecordingSummary, UploadState } from "../shared/types";
import { api } from "./api-client";
import {
  acquireWakeLock,
  detectCameraSupport,
  openCamera,
  startPreviewFpsMeter,
  stopStream,
  watchTrack,
  type CameraOpenResult,
  type CameraSupport,
  type FacingMode,
  type PreviewFpsSample,
  type WakeLockController,
} from "./camera-engine";
import { detectRecorderSupport, RecorderEngine, type RecorderStats, type RecorderSupport } from "./recorder-engine";
import type { PressureLevel } from "./pressure";
import { clearPersistedSession, loadPersistedSession, type PersistedSession } from "./session-store";
import { UploadEngine, type UploadStats } from "./upload-engine";
import { EMPTY_NET_CHECK, netVerdict, runNetCheck, type NetCheck } from "./net-test";

export type Phase =
  | "init"
  | "unsupported"
  | "camera-starting"
  | "camera-error"
  | "ready"
  | "starting"
  | "recording"
  | "paused"
  | "finishing"
  | "completed"
  | "failed"
  | "recovery";

export interface Snapshot {
  phase: Phase;
  message: string | null;
  warning: string | null;
  cameraSupport: CameraSupport | null;
  recorderSupport: RecorderSupport | null;
  camera: {
    facing: FacingMode;
    quality: QualityMode;
    audio: boolean;
    settings: MediaTrackSettings | null;
    capabilities: MediaTrackCapabilities | null;
    meetsRequest: boolean;
    notes: string[];
    attempts: CameraOpenResult["attempts"];
  };
  previewFps: PreviewFpsSample | null;
  recorder: RecorderStats | null;
  upload: UploadStats | null;
  uploadState: UploadState;
  pressure: PressureLevel;
  autoPaused: boolean;
  wakeLock: "active" | "inactive" | "unsupported";
  recordingId: string | null;
  result: RecordingSummary | null;
  recovery: PersistedSession | null;
  hidden: boolean;
  storage: { backend: "local" | "s3"; freeBytes: number | null; totalBytes: number | null } | null;
  /** Upload bandwidth probe run when the screen opens / on demand (never during recording). */
  netCheck: NetCheck;
  logs: string[];
}

type Listener = (s: Snapshot) => void;

const MAX_LOG_LINES = 300;

export class RecorderController {
  private snap: Snapshot;
  private listeners = new Set<Listener>();
  private cam: CameraOpenResult | null = null;
  private recorder: RecorderEngine | null = null;
  private upload: UploadEngine | null = null;
  private wake: WakeLockController | null = null;
  private unwatchTrack: (() => void) | null = null;
  private stopFpsMeter: (() => void) | null = null;
  private statsTimer: number | null = null;
  private statusPoll: number | null = null;
  private storagePoll: number | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private autoPaused = false;
  private readonly onVisibility = () => this.handleVisibility();
  private readonly onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (this.snap.phase === "recording" || this.snap.phase === "paused" || this.snap.phase === "finishing") {
      e.preventDefault();
    }
  };

  constructor() {
    this.snap = {
      phase: "init",
      message: null,
      warning: null,
      cameraSupport: null,
      recorderSupport: null,
      camera: { facing: "environment", quality: "1080p60", audio: true, settings: null, capabilities: null, meetsRequest: false, notes: [], attempts: [] },
      previewFps: null,
      recorder: null,
      upload: null,
      uploadState: "IDLE",
      pressure: "ok",
      autoPaused: false,
      wakeLock: "inactive",
      recordingId: null,
      result: null,
      recovery: null,
      hidden: false,
      storage: null,
      netCheck: EMPTY_NET_CHECK,
      logs: [],
    };
  }

  /* ---------- subscription ---------- */

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.snap);
    return () => this.listeners.delete(fn);
  }

  get snapshot(): Snapshot {
    return this.snap;
  }

  private set(patch: Partial<Snapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l(this.snap);
  }

  private log(line: string) {
    const stamp = new Date().toISOString().slice(11, 23);
    const logs = [...this.snap.logs, `${stamp} ${line}`];
    if (logs.length > MAX_LOG_LINES) logs.splice(0, logs.length - MAX_LOG_LINES);
    this.set({ logs });
  }

  /* ---------- init / teardown ---------- */

  async init(video: HTMLVideoElement): Promise<void> {
    this.videoEl = video;
    const cameraSupport = detectCameraSupport();
    const recorderSupport = detectRecorderSupport();
    this.set({ cameraSupport, recorderSupport });
    this.log(`UA: ${cameraSupport.userAgent}`);
    this.log(`MediaRecorder: ${recorderSupport.hasMediaRecorder ? recorderSupport.chosen ?? "no supported MIME" : "missing"}`);
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("beforeunload", this.onBeforeUnload);

    void this.refreshStorage();
    this.storagePoll = window.setInterval(() => void this.refreshStorage(), 15_000);
    void this.checkNetwork();
    window.addEventListener("online", this.onOnline);

    const recovery = loadPersistedSession();
    if (recovery) {
      this.set({ phase: "recovery", recovery, message: "Phát hiện phiên upload chưa hoàn tất từ lần trước." });
      return;
    }
    if (!cameraSupport.secureContext || !cameraSupport.hasGetUserMedia) {
      this.set({ phase: "unsupported", message: "Trình duyệt không hỗ trợ getUserMedia hoặc trang không chạy trên HTTPS." });
      return;
    }
    if (!recorderSupport.hasMediaRecorder || !recorderSupport.chosen) {
      this.set({ phase: "unsupported", message: "Trình duyệt không hỗ trợ MediaRecorder với MIME type video nào. Cần iOS 14.5+ Safari." });
      return;
    }
    await this.openCamera();
  }

  private async refreshStorage() {
    try {
      const storage = await api.storage();
      this.set({ storage });
      if (storage.backend === "local" && storage.freeBytes !== null && storage.freeBytes < 3 * 1024 ** 3 && (this.snap.phase === "recording" || this.snap.phase === "ready")) {
        this.set({ warning: `Ổ đĩa server chỉ còn ${(storage.freeBytes / 1024 ** 3).toFixed(1)} GB trống. Upload sẽ dừng an toàn khi chạm ngưỡng dự trữ.` });
      }
    } catch {
      /* keep last value */
    }
  }

  private onOnline = () => {
    if (this.snap.phase === "ready" || this.snap.phase === "completed" || this.snap.phase === "failed") void this.checkNetwork();
  };

  /**
   * Upload bandwidth probe (2 MiB POST to the same server). Skipped while recording, since it would
   * compete with the real upload. Result is advisory: the recorder still adapts via backpressure.
   */
  async checkNetwork(): Promise<void> {
    if (this.snap.netCheck.state === "running") return;
    if (this.snap.phase === "recording" || this.snap.phase === "paused" || this.snap.phase === "starting" || this.snap.phase === "finishing") return;
    this.set({ netCheck: { ...this.snap.netCheck, state: "running", error: null } });
    const r = await runNetCheck();
    this.set({ netCheck: r });
    if (r.state === "done" && r.uploadMbps !== null) {
      const v = netVerdict(r.uploadMbps, this.snap.camera.quality);
      this.log(`net-test: upload ~${r.uploadMbps.toFixed(1)} Mbps, rtt ${r.rttMs?.toFixed(0)} ms, verdict=${v} for ${this.snap.camera.quality}`);
    } else {
      this.log(`net-test failed: ${r.error}`);
    }
  }

  dispose(): void {
    if (this.storagePoll !== null) clearInterval(this.storagePoll);
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("beforeunload", this.onBeforeUnload);
    window.removeEventListener("online", this.onOnline);
    this.stopStatsLoop();
    this.stopStatusPoll();
    this.stopFpsMeter?.();
    this.unwatchTrack?.();
    this.upload?.dispose();
    void this.wake?.release();
    stopStream(this.cam?.stream);
    this.cam = null;
  }

  /* ---------- camera ---------- */

  async openCamera(): Promise<void> {
    const { facing, quality, audio } = this.snap.camera;
    this.set({ phase: "camera-starting", message: "Đang chuẩn bị camera…", warning: null });
    this.stopFpsMeter?.();
    this.unwatchTrack?.();
    stopStream(this.cam?.stream);
    this.cam = null;
    try {
      const cam = await openCamera({ facingMode: facing, quality, audio });
      this.cam = cam;
      for (const a of cam.attempts) this.log(`gUM ${a.label}: ${a.ok ? "OK" : `${a.errorName ?? "error"}`}`);
      for (const n of cam.notes) this.log(`camera: ${n}`);
      const s = cam.settings;
      this.log(`track settings: ${s.width}x${s.height}@${s.frameRate ?? "?"} facing=${s.facingMode ?? "?"}`);
      if (this.videoEl) {
        this.videoEl.srcObject = cam.stream;
        this.videoEl.muted = true;
        this.videoEl.playsInline = true;
        await this.videoEl.play().catch(() => {});
        this.stopFpsMeter = startPreviewFpsMeter(this.videoEl, (sample) => this.set({ previewFps: sample }));
      }
      this.unwatchTrack = watchTrack(cam.videoTrack, (kind) => this.handleTrackEvent(kind));
      const q = QUALITY_MODES[quality];
      const warning = cam.meetsRequest
        ? null
        : `Camera không cấp đúng ${q.width}x${q.height}@${q.frameRate}. Track thực tế: ${s.width}x${s.height}@${s.frameRate ?? "?"}. Hãy chọn chế độ 1080p30 nếu cần FPS ổn định.`;
      this.set({
        phase: "ready",
        message: "Sẵn sàng quay.",
        warning,
        camera: { ...this.snap.camera, settings: s, capabilities: cam.capabilities, meetsRequest: cam.meetsRequest, notes: cam.notes, attempts: cam.attempts },
      });
    } catch (e) {
      const msg = (e as Error).message;
      this.log(`camera error: ${msg}`);
      this.set({ phase: "camera-error", message: msg });
    }
  }

  async setFacing(facing: FacingMode) {
    if (!this.canChangeCamera()) return;
    this.set({ camera: { ...this.snap.camera, facing } });
    await this.openCamera();
  }

  async setQuality(quality: QualityMode) {
    if (!this.canChangeCamera()) return;
    this.set({ camera: { ...this.snap.camera, quality } });
    await this.openCamera();
  }

  async setAudio(audio: boolean) {
    if (!this.canChangeCamera()) return;
    this.set({ camera: { ...this.snap.camera, audio } });
    await this.openCamera();
  }

  private canChangeCamera(): boolean {
    return this.snap.phase === "ready" || this.snap.phase === "camera-error" || this.snap.phase === "completed" || this.snap.phase === "failed";
  }

  private handleTrackEvent(kind: "mute" | "unmute" | "ended" | "devicechange") {
    this.log(`track event: ${kind}`);
    if (kind === "ended" && (this.snap.phase === "recording" || this.snap.phase === "paused")) {
      this.set({ warning: "Camera track đã kết thúc (iOS thu hồi camera?). Đang dừng và lưu phần đã quay." });
      void this.stop("track ended");
    } else if (kind === "mute" && this.snap.phase === "recording") {
      this.set({ warning: "Track bị mute — Safari có thể đã tạm dừng camera (chạy nền / cuộc gọi). Dữ liệu trong lúc mute sẽ thiếu frame." });
    } else if (kind === "unmute") {
      this.set({ warning: null });
    }
  }

  private handleVisibility() {
    const hidden = document.visibilityState === "hidden";
    this.set({ hidden });
    if (hidden && this.snap.phase === "recording") {
      this.log("page hidden while recording — iOS may suspend capture/encoding");
      this.set({ warning: "Safari đã chuyển nền. iOS có thể tạm dừng camera và encoder; hãy quay lại ứng dụng ngay." });
    }
    if (!hidden && this.recorder && this.recorder.state === "inactive" && this.snap.phase === "recording") {
      // The recorder died while we were hidden and 'unexpected-stop' should already have fired.
      this.log("recorder inactive after returning to foreground");
    }
  }

  /* ---------- recording ---------- */

  async start(): Promise<void> {
    if (this.snap.phase !== "ready" || !this.cam) return;
    const rs = this.snap.recorderSupport;
    if (!rs?.chosen) return;
    const q = QUALITY_MODES[this.snap.camera.quality];
    const s = this.cam.settings;
    this.set({ phase: "starting", message: "Đang tạo phiên upload…", warning: null, result: null, logs: this.snap.logs });
    try {
      const created = await api.createRecording({
        mimeType: rs.chosen,
        width: s.width,
        height: s.height,
        targetFps: q.frameRate,
        actualTrackFps: s.frameRate,
        bitrate: q.videoBitsPerSecond,
        clientInfo: { userAgent: navigator.userAgent.slice(0, 500), qualityMode: this.snap.camera.quality },
      });
      const id = created.recording.id;
      const mp = await api.multipartCreate(id);
      this.log(`recording ${id}, upload ${mp.uploadId.slice(0, 12)}…, key ${mp.objectKey}`);

      const upload = new UploadEngine({
        onState: (state, detail) => this.handleUploadState(state, detail),
        onPressure: (level, bytes) => this.handlePressure(level, bytes),
        onLog: (line) => this.log(line),
      });
      upload.start({ recordingId: id, uploadId: mp.uploadId, objectKey: mp.objectKey, mimeType: rs.chosen });
      this.upload = upload;

      const recorder = new RecorderEngine();
      recorder.start(this.cam.stream, {
        mimeType: rs.chosen,
        videoBitsPerSecond: q.videoBitsPerSecond,
        onChunk: (chunk) => upload.pushChunk(chunk.blob),
        onEvent: (ev) => this.handleRecorderEvent(ev.kind, ev.message, ev.errorName),
      });
      this.recorder = recorder;
      const st = recorder.stats();
      this.log(`recorder mimeType=${st.mimeType} videoBps=${st.videoBitsPerSecond ?? "n/a"} audioBps=${st.audioBitsPerSecond ?? "n/a"}`);

      this.wake = await acquireWakeLock((active) => this.set({ wakeLock: active ? "active" : "inactive" }));
      if (!this.wake.supported) this.set({ wakeLock: "unsupported" });

      this.set({ phase: "recording", recordingId: id, message: "Đang quay và upload.", uploadState: upload.currentState });
      this.startStatsLoop();
    } catch (e) {
      const msg = (e as Error).message;
      this.log(`start failed: ${msg}`);
      await this.upload?.abort("start failed").catch(() => {});
      this.upload?.dispose();
      this.upload = null;
      this.set({ phase: "ready", message: `Không bắt đầu được: ${msg}` });
    }
  }

  pause(): void {
    if (this.snap.phase !== "recording" || !this.recorder) return;
    if (this.recorder.pause()) {
      this.autoPaused = false;
      this.set({ phase: "paused", autoPaused: false, message: "Đã tạm dừng. Upload vẫn tiếp tục." });
    }
  }

  resume(): void {
    if (this.snap.phase !== "paused" || !this.recorder) return;
    if (this.snap.pressure === "pause" || this.snap.pressure === "hard") {
      this.set({ warning: "Hàng đợi upload vẫn đầy; sẽ tự tiếp tục khi upload bắt kịp." });
      return;
    }
    if (this.recorder.resume()) {
      this.autoPaused = false;
      this.set({ phase: "recording", autoPaused: false, message: "Đang quay và upload." });
    }
  }

  async stop(reason = "user"): Promise<void> {
    if (!(this.snap.phase === "recording" || this.snap.phase === "paused") || !this.recorder || !this.upload) return;
    const recorder = this.recorder;
    const upload = this.upload;
    this.set({ phase: "finishing", message: "Đang dừng ghi và upload phần còn lại…" });
    this.log(`stop requested (${reason})`);
    recorder.requestData();
    await recorder.stop();
    const rst = recorder.stats();
    upload.markRecorderStopped();
    void this.wake?.release();
    this.wake = null;
    try {
      const result = await upload.finish({
        durationSeconds: Math.round(rst.recordedMs / 100) / 10,
        recorderStats: {
          totalChunks: rst.chunkCount,
          totalBytes: rst.totalBytes,
          recorderMimeType: rst.mimeType,
          recorderVideoBitsPerSecond: rst.videoBitsPerSecond,
          observedPreviewFps: this.snap.previewFps?.supported ? this.snap.previewFps.fps : null,
        },
      });
      this.stopStatsLoop();
      this.set({ phase: "completed", result, message: "Đã lưu lên Cloud. Đang kiểm tra chất lượng file bằng ffprobe…", upload: upload.stats() });
      this.startStatusPoll(result.id);
    } catch (e) {
      this.stopStatsLoop();
      this.set({ phase: "failed", message: `Upload thất bại: ${(e as Error).message}`, upload: upload.stats() });
    } finally {
      this.recorder = null;
      upload.dispose();
      this.upload = null;
    }
  }

  /** Discard the current recording: stop recorder and abort the multipart upload. */
  async discard(): Promise<void> {
    if (!this.upload) return;
    const upload = this.upload;
    this.set({ phase: "finishing", message: "Đang huỷ…" });
    await this.recorder?.stop();
    this.recorder = null;
    this.stopStatsLoop();
    await upload.abort("discarded by user");
    upload.dispose();
    this.upload = null;
    void this.wake?.release();
    this.set({ phase: "ready", message: "Đã huỷ bản ghi.", recordingId: null, upload: null, recorder: null });
  }

  /* ---------- recovery ---------- */

  async recoverFinalize(): Promise<void> {
    const rec = this.snap.recovery;
    if (!rec) return;
    this.set({ phase: "finishing", message: "Đang đối chiếu các part với R2 và hoàn tất…" });
    const upload = new UploadEngine({ onState: (s, d) => this.handleUploadState(s, d), onLog: (l) => this.log(l) });
    upload.start({ recordingId: rec.recordingId, uploadId: rec.uploadId, objectKey: rec.objectKey, mimeType: rec.mimeType });
    try {
      const { recording, usedParts, droppedParts } = await upload.finalizeFromRemote();
      this.set({
        phase: "completed",
        result: recording,
        recovery: null,
        recordingId: recording.id,
        message: `Đã hoàn tất file một phần từ ${usedParts} part đã upload${droppedParts ? ` (${droppedParts} part rời rạc bị bỏ)` : ""}. Phần video còn trong RAM lúc trang bị đóng đã mất.`,
      });
      this.startStatusPoll(recording.id);
    } catch (e) {
      this.set({ phase: "failed", recovery: null, message: `Không thể hoàn tất: ${(e as Error).message}` });
    } finally {
      upload.dispose();
    }
  }

  async recoverAbort(): Promise<void> {
    const rec = this.snap.recovery;
    if (!rec) return;
    try {
      await api.abort(rec.recordingId);
    } catch (e) {
      this.log(`abort failed: ${(e as Error).message}`);
    }
    clearPersistedSession();
    this.set({ recovery: null, phase: "init" });
    if (this.videoEl) await this.init(this.videoEl);
  }

  /* ---------- engine callbacks ---------- */

  private handleRecorderEvent(kind: string, message?: string, errorName?: string) {
    this.log(`recorder ${kind}${message ? `: ${message}` : ""}${errorName ? ` [${errorName}]` : ""}`);
    if (kind === "error") {
      this.set({ warning: `MediaRecorder lỗi: ${message ?? errorName ?? "unknown"}. Đang lưu phần đã quay.` });
      void this.stop("recorder error");
    } else if (kind === "unexpected-stop" && (this.snap.phase === "recording" || this.snap.phase === "paused")) {
      this.set({ warning: "MediaRecorder bị dừng bất thường (iOS thu hồi camera/encoder?). Đang lưu phần đã quay." });
      void this.stop("unexpected stop");
    } else if (kind === "stalled") {
      this.set({ warning: message ?? "Recorder không sinh dữ liệu." });
    }
  }

  private handleUploadState(state: UploadState, detail?: string) {
    this.set({ uploadState: state });
    if (state === "FAILED" && (this.snap.phase === "recording" || this.snap.phase === "paused")) {
      this.set({ warning: `Upload lỗi (${detail ?? "unknown"}). Dừng quay để không tiếp tục âm thầm.` });
      void this.stop("upload failed");
    }
  }

  private handlePressure(level: PressureLevel, bytes: number) {
    this.set({ pressure: level });
    const mb = (bytes / 1048576).toFixed(0);
    if (level === "hard") {
      this.set({ warning: `Hàng đợi upload vượt giới hạn bộ nhớ (${mb} MB). Dừng quay an toàn và upload phần còn lại.` });
      void this.stop("memory hard limit");
    } else if (level === "pause") {
      if (this.snap.phase === "recording" && this.recorder?.pause()) {
        this.autoPaused = true;
        this.set({ phase: "paused", autoPaused: true, warning: `Upload chậm hơn tốc độ quay; đã tạm dừng ghi (${mb} MB đang chờ).` });
      }
    } else if (level === "ok") {
      if (this.autoPaused && this.snap.phase === "paused" && this.recorder?.resume()) {
        this.autoPaused = false;
        this.set({ phase: "recording", autoPaused: false, warning: null, message: "Upload đã bắt kịp, tiếp tục quay." });
      }
    } else if (level === "warn") {
      this.set({ warning: `Upload chậm: ${mb} MB đang chờ.` });
    }
  }

  /* ---------- timers ---------- */

  private startStatsLoop() {
    this.stopStatsLoop();
    this.statsTimer = window.setInterval(() => {
      this.set({ recorder: this.recorder?.stats() ?? this.snap.recorder, upload: this.upload?.stats() ?? this.snap.upload });
    }, 500);
  }

  private stopStatsLoop() {
    if (this.statsTimer !== null) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  /** After completion, poll status until ffprobe validation has run (max ~15 min). */
  private startStatusPoll(id: string) {
    this.stopStatusPoll();
    const startedAt = Date.now();
    this.statusPoll = window.setInterval(async () => {
      try {
        const { recording } = await api.status(id);
        this.set({ result: recording });
        if (recording.status === "validated" || recording.status === "failed" || Date.now() - startedAt > 15 * 60_000) {
          this.stopStatusPoll();
          this.set({ message: recording.status === "validated" ? "Đã lưu và kiểm tra xong." : this.snap.message });
        }
      } catch {
        /* keep polling */
      }
    }, 5000);
  }

  private stopStatusPoll() {
    if (this.statusPoll !== null) {
      clearInterval(this.statusPoll);
      this.statusPoll = null;
    }
  }

  /** Reset to ready after completion/failure so another recording can start. */
  async reset(): Promise<void> {
    this.stopStatusPoll();
    this.set({ phase: "ready", message: "Sẵn sàng quay.", warning: null, result: null, recordingId: null, upload: null, recorder: null, uploadState: "IDLE", pressure: "ok" });
    if (!this.cam) await this.openCamera();
  }
}
