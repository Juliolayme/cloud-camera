/**
 * upload-engine.ts — streaming multipart upload to Cloudflare R2 with a bounded queue,
 * backpressure, retry with backoff + jitter, offline handling and reload recovery.
 *
 * Data path: MediaRecorder chunk → PartAssembler (current part only) → bounded queue of parts
 *            → 1–2 concurrent presigned PUTs to R2 → ETag recorded → Blob reference dropped.
 *
 * Nothing here ever holds the whole video. The only Blobs alive are: the chunks of the part
 * being assembled, parts waiting in the queue, and parts in flight. Backpressure keeps that sum
 * under QUEUE_* thresholds (see lib/shared/constants.ts).
 */
import {
  DEFAULT_PART_SIZE,
  DEFAULT_UPLOAD_CONCURRENCY,
  MAX_TARGET_PART_SIZE,
  MIN_TARGET_PART_SIZE,
} from "../shared/constants";
import type { CompleteMultipartRequest, RecordingSummary, UploadState, UploadedPart } from "../shared/types";
import { api, ApiRequestError } from "./api-client";
import { backoffDelay, sleep } from "./backoff";
import { PartAssembler, type AssembledPart } from "./part-assembler";
import { classifyPressure, DEFAULT_PRESSURE, isFallingBehind, type PressureLevel, type PressureThresholds } from "./pressure";
import { RateMeter } from "./rate-meter";
import { clearPersistedSession, savePersistedSession, type PersistedSession } from "./session-store";

export interface UploadSession {
  recordingId: string;
  uploadId: string;
  objectKey: string;
  mimeType: string;
  /** For resumed sessions: parts R2 already holds (from list-parts). */
  existingParts?: UploadedPart[];
}

export interface UploadEngineOptions {
  partSize?: number;
  concurrency?: 1 | 2;
  pressure?: PressureThresholds;
  maxAttemptsPerPart?: number;
  /** Abort a PUT if no upload progress for this long. */
  stallTimeoutMs?: number;
  /** Absolute cap per PUT attempt. */
  putTimeoutMs?: number;
  onState?: (state: UploadState, detail?: string) => void;
  onPressure?: (level: PressureLevel, pendingBytes: number) => void;
  onPartUploaded?: (part: UploadedPart) => void;
  onLog?: (line: string) => void;
}

export interface UploadStats {
  state: UploadState;
  pressure: PressureLevel;
  /** Bytes buffered + queued + in flight (not yet acknowledged by storage). */
  pendingBytes: number;
  /** Bytes of the part currently being assembled (0..partSize). */
  bufferedBytes: number;
  partSize: number;
  /** Bytes of in-flight parts already sent on the wire (for a live progress readout). */
  inflightSentBytes: number;
  queuedParts: number;
  inflightParts: number;
  uploadedParts: number;
  uploadedBytes: number;
  /** Throughput of acknowledged bytes over the last 10 s. */
  uploadMbps: number;
  /** Data generation rate seen from pushChunk over the last 10 s. */
  generationMbps: number;
  fallingBehind: boolean;
  online: boolean;
  totalRetries: number;
  lastError: string | null;
  droppedBytes: number;
}

interface InflightEntry {
  part: AssembledPart;
  abort: () => void;
  sent: number;
}

export class UploadEngine {
  private session: UploadSession | null = null;
  private assembler: PartAssembler | null = null;
  private queue: AssembledPart[] = [];
  private inflight = new Map<number, InflightEntry>();
  private completed = new Map<number, UploadedPart>();
  private pendingAck: UploadedPart[] = [];
  private state: UploadState = "IDLE";
  private pressure: PressureLevel = "ok";
  private online = typeof navigator !== "undefined" ? navigator.onLine : true;
  private uploadRate = new RateMeter(10_000);
  private genRate = new RateMeter(10_000);
  private uploadedBytes = 0;
  private totalRetries = 0;
  private lastError: string | null = null;
  private droppedBytes = 0;
  private finishing = false;
  private aborted = false;
  private startedAt = new Date().toISOString();
  private recorderStopped = false;
  private readonly partSize: number;
  private readonly concurrency: number;
  private readonly thresholds: PressureThresholds;
  private readonly maxAttempts: number;
  private readonly stallTimeoutMs: number;
  private readonly putTimeoutMs: number;
  private onlineWaiters: (() => void)[] = [];
  private drainWaiters: (() => void)[] = [];
  private readonly abortCtrl = new AbortController();
  private readonly onOnline = () => this.setOnline(true);
  private readonly onOffline = () => this.setOnline(false);

  constructor(private readonly opts: UploadEngineOptions = {}) {
    const ps = opts.partSize ?? DEFAULT_PART_SIZE;
    this.partSize = Math.min(MAX_TARGET_PART_SIZE, Math.max(MIN_TARGET_PART_SIZE, ps));
    this.concurrency = Math.min(2, Math.max(1, opts.concurrency ?? DEFAULT_UPLOAD_CONCURRENCY));
    this.thresholds = opts.pressure ?? DEFAULT_PRESSURE;
    this.maxAttempts = opts.maxAttemptsPerPart ?? 8;
    this.stallTimeoutMs = opts.stallTimeoutMs ?? 30_000;
    this.putTimeoutMs = opts.putTimeoutMs ?? 10 * 60_000;
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.onOnline);
      window.addEventListener("offline", this.onOffline);
    }
  }

  /* ---------------- lifecycle ---------------- */

  /** Bind to a created multipart upload. Call before the recorder starts. */
  start(session: UploadSession): void {
    if (this.session) throw new Error("UploadEngine already started");
    this.session = session;
    const existing = session.existingParts ?? [];
    for (const p of existing) this.completed.set(p.partNumber, p);
    const first = existing.length ? Math.max(...existing.map((p) => p.partNumber)) + 1 : 1;
    this.assembler = new PartAssembler(this.partSize, first);
    this.uploadedBytes = existing.reduce((n, p) => n + p.size, 0);
    this.startedAt = new Date().toISOString();
    this.setState("CONNECTED", `multipart ready, part size ${(this.partSize / 1048576).toFixed(0)} MiB`);
    this.persist();
  }

  /** Feed a MediaRecorder chunk. Never blocks; backpressure is signalled through onPressure. */
  pushChunk(blob: Blob): void {
    if (!this.session || !this.assembler) throw new Error("UploadEngine not started");
    if (this.isTerminal()) {
      // Upload is dead; refusing data loudly is better than growing memory silently.
      this.droppedBytes += blob.size;
      return;
    }
    this.genRate.add(blob.size);
    for (const part of this.assembler.push(blob)) this.enqueue(part);
    this.updatePressure();
    this.pump();
  }

  /** Tell the engine the recorder has stopped; affects the persisted recovery hint only. */
  markRecorderStopped(): void {
    this.recorderStopped = true;
    this.persist();
  }

  /**
   * Flush the final part, wait for every part to be acknowledged, then CompleteMultipartUpload.
   * Resolves with the server's recording summary, or throws if the upload failed.
   */
  async finish(meta: Omit<CompleteMultipartRequest, "parts"> = {}): Promise<RecordingSummary> {
    if (!this.session || !this.assembler) throw new Error("UploadEngine not started");
    if (this.finishing) throw new Error("finish() already called");
    this.finishing = true;
    this.recorderStopped = true;

    const final = this.assembler.finish();
    if (final) this.enqueue(final);
    this.updatePressure();
    this.pump();
    await this.waitForDrain();

    if (this.isTerminal()) throw new Error(this.lastError ?? `Upload ${this.state}`);
    const parts = this.sortedParts();
    if (parts.length === 0) {
      this.fail("No data was uploaded (recorder produced no chunks)");
      await this.safeAbortRemote();
      throw new Error(this.lastError!);
    }
    return this.complete(parts, meta);
  }

  /**
   * Recovery path after a page reload: no recorder, no new chunks. Reconciles with R2 and
   * completes the *contiguous prefix* of parts R2 holds. Chunks that were still in RAM when
   * the page died are gone; the caller must tell the user the file is partial.
   */
  async finalizeFromRemote(): Promise<{ recording: RecordingSummary; usedParts: number; droppedParts: number }> {
    if (!this.session) throw new Error("UploadEngine not started");
    this.finishing = true;
    this.setState("RECOVERING", "reconciling parts with R2");
    const listed = await api.listParts(this.session.recordingId);
    const prefix = contiguousPrefix(listed.parts);
    if (prefix.length === 0) {
      this.fail("R2 holds no complete parts for this upload; nothing to finalize");
      throw new Error(this.lastError!);
    }
    this.completed.clear();
    for (const p of prefix) this.completed.set(p.partNumber, p);
    const recording = await this.complete(prefix, { partial: true });
    return { recording, usedParts: prefix.length, droppedParts: listed.parts.length - prefix.length };
  }

  /** Cancel everything and abort the multipart upload server-side. */
  async abort(reason = "aborted by user"): Promise<void> {
    if (this.aborted) return;
    this.aborted = true;
    this.lastError = reason;
    this.abortCtrl.abort();
    for (const e of this.inflight.values()) e.abort();
    this.inflight.clear();
    this.releaseQueue();
    this.setState("FAILED", reason);
    this.notifyDrain();
    await this.safeAbortRemote();
    clearPersistedSession();
  }

  /** Remove listeners. Safe to call more than once. */
  dispose(): void {
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.onOnline);
      window.removeEventListener("offline", this.onOffline);
    }
    this.abortCtrl.abort();
  }

  /* ---------------- stats ---------------- */

  stats(): UploadStats {
    const gen = this.genRate.bytesPerSecond();
    const up = this.uploadRate.bytesPerSecond();
    return {
      state: this.state,
      pressure: this.pressure,
      pendingBytes: this.pendingBytes(),
      bufferedBytes: this.assembler?.bufferedBytes ?? 0,
      partSize: this.partSize,
      inflightSentBytes: [...this.inflight.values()].reduce((n, e) => n + e.sent, 0),
      queuedParts: this.queue.length,
      inflightParts: this.inflight.size,
      uploadedParts: this.completed.size,
      uploadedBytes: this.uploadedBytes,
      uploadMbps: (up * 8) / 1e6,
      generationMbps: (gen * 8) / 1e6,
      // Parts are bursty: the uploader idles between parts, so a rate comparison alone would cry wolf.
      // Only report falling behind when a finished part is actually waiting for a slot.
      fallingBehind: this.queue.length > 0 && isFallingBehind(gen, up),
      online: this.online,
      totalRetries: this.totalRetries,
      lastError: this.lastError,
      droppedBytes: this.droppedBytes,
    };
  }

  get currentState(): UploadState {
    return this.state;
  }

  get completedParts(): UploadedPart[] {
    return this.sortedParts();
  }

  /* ---------------- internals ---------------- */

  private pendingBytes(): number {
    let n = this.assembler?.bufferedBytes ?? 0;
    for (const p of this.queue) n += p.size;
    for (const e of this.inflight.values()) n += e.part.size;
    return n;
  }

  private isTerminal(): boolean {
    return this.state === "FAILED" || this.state === "COMPLETED";
  }

  private enqueue(part: AssembledPart) {
    this.queue.push(part);
    this.log(`part ${part.partNumber} ready (${(part.size / 1048576).toFixed(1)} MiB, ${part.chunkCount} chunks${part.isFinal ? ", final" : ""})`);
  }

  private releaseQueue() {
    for (const p of this.queue) this.droppedBytes += p.size;
    this.queue = [];
  }

  private updatePressure() {
    const bytes = this.pendingBytes();
    const next = classifyPressure(bytes, this.pressure, this.thresholds);
    if (next !== this.pressure) {
      this.pressure = next;
      this.log(`pressure → ${next} (${(bytes / 1048576).toFixed(1)} MiB pending)`);
      this.opts.onPressure?.(next, bytes);
    }
  }

  private pump() {
    if (this.isTerminal() || this.aborted) return;
    while (this.inflight.size < this.concurrency && this.queue.length > 0) {
      const part = this.queue.shift()!;
      void this.uploadPart(part);
    }
    if (this.inflight.size > 0 && (this.state === "CONNECTED" || this.state === "PAUSED")) {
      this.setState("UPLOADING");
    }
  }

  private async uploadPart(part: AssembledPart): Promise<void> {
    const session = this.session!;
    let attempt = 0;
    const entry: InflightEntry = { part, abort: () => {}, sent: 0 };
    this.inflight.set(part.partNumber, entry);
    try {
      for (;;) {
        if (this.aborted) return;
        await this.waitForOnline();
        try {
          const ack = this.pendingAck.slice(0, 50);
          const signed = await api.signPart(session.recordingId, { partNumber: part.partNumber, size: part.size, ack });
          // Only forget the acks once the server has recorded them.
          this.pendingAck = this.pendingAck.filter((p) => !ack.includes(p));
          const etag = await this.putToR2(signed.url, part.blob, entry);
          const done: UploadedPart = { partNumber: part.partNumber, etag, size: part.size };
          this.completed.set(part.partNumber, done);
          this.pendingAck.push(done);
          this.uploadedBytes += part.size;
          this.lastError = null;
          // Drop the Blob reference so the browser can free the memory.
          (part as { blob: Blob | null }).blob = null;
          this.opts.onPartUploaded?.(done);
          this.persist();
          if (this.state === "RECOVERING" || this.state === "NETWORK_DEGRADED") this.setState("UPLOADING", "recovered");
          return;
        } catch (e) {
          if (this.aborted) return;
          const err = e as Error & { status?: number; code?: string };
          // Non-retryable server decisions: wrong state, auth, size limits, bad part.
          if (e instanceof ApiRequestError && !e.retryable) {
            this.fail(`server refused part ${part.partNumber}: ${e.code} ${e.message}`);
            return;
          }
          if (err.name === "AbortError") return;
          if (e instanceof PutError && !e.retryable) {
            this.fail(`storage refused part ${part.partNumber}: HTTP ${e.status} ${e.message}`);
            return;
          }
          attempt += 1;
          this.totalRetries += 1;
          this.lastError = `part ${part.partNumber} attempt ${attempt} failed: ${err.message}`;
          this.log(this.lastError);
          if (attempt >= this.maxAttempts) {
            this.fail(`part ${part.partNumber} failed after ${attempt} attempts: ${err.message}`);
            return;
          }
          this.setState(this.online ? (attempt >= 2 ? "NETWORK_DEGRADED" : "RECOVERING") : "NETWORK_OFFLINE");
          await sleep(backoffDelay(attempt, { baseMs: 1000, maxMs: 30_000 }), this.abortCtrl.signal).catch(() => {});
        }
      }
    } finally {
      this.inflight.delete(part.partNumber);
      this.updatePressure();
      this.pump();
      if (this.inflight.size === 0 && this.queue.length === 0) this.notifyDrain();
    }
  }

  /**
   * PUT a part with XMLHttpRequest (fetch has no upload progress in Safari).
   * Resolves with the ETag; rejects on network error, non-2xx, stall or missing ETag.
   */
  private putToR2(url: string, blob: Blob, entry: InflightEntry): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let lastProgressAt = performance.now();
      let lastLoaded = 0;
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearInterval(stallTimer);
        clearTimeout(hardTimer);
        fn();
      };
      const stallTimer = setInterval(() => {
        if (performance.now() - lastProgressAt > this.stallTimeoutMs) {
          xhr.abort();
          finish(() => reject(new Error(`upload stalled for ${Math.round(this.stallTimeoutMs / 1000)} s`)));
        }
      }, 5000);
      const hardTimer = setTimeout(() => {
        xhr.abort();
        finish(() => reject(new Error("upload timed out")));
      }, this.putTimeoutMs);
      entry.abort = () => {
        xhr.abort();
        finish(() => reject(new DOMException("Aborted", "AbortError")));
      };
      xhr.upload.onprogress = (ev) => {
        if (ev.loaded > lastLoaded) {
          // Throughput is measured as bytes leave the device (progress deltas), so the UI
          // updates smoothly instead of jumping once per part.
          this.uploadRate.add(ev.loaded - lastLoaded);
          lastLoaded = ev.loaded;
          entry.sent = ev.loaded;
          lastProgressAt = performance.now();
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          const etag = xhr.getResponseHeader("ETag");
          if (!etag) {
            finish(() =>
              reject(
                new Error("storage response has no readable ETag header — for S3/R2 check the bucket CORS policy exposes ETag (ExposeHeaders)"),
              ),
            );
            return;
          }
          finish(() => resolve(etag));
        } else {
          let detail = "";
          if (xhr.status === 403) detail = " (signature/expiry/CORS?)";
          else if (xhr.status === 507) detail = " (server disk full)";
          else if (xhr.status === 413) detail = " (recording too large)";
          finish(() => reject(new PutError(xhr.status, `storage responded ${xhr.status}${detail}`)));
        }
      };
      xhr.onerror = () => finish(() => reject(new Error(this.online ? "network error during PUT" : "offline")));
      xhr.onabort = () => finish(() => reject(new DOMException("Aborted", "AbortError")));
      xhr.open("PUT", url, true);
      // Do not set Content-Type: the presigned URL was signed without it, and Safari would add one.
      xhr.send(blob);
    });
  }

  private async complete(parts: UploadedPart[], meta: Omit<CompleteMultipartRequest, "parts">): Promise<RecordingSummary> {
    const session = this.session!;
    this.setState("COMPLETING", `${parts.length} parts`);
    let attempt = 0;
    let current = parts;
    for (;;) {
      try {
        const res = await api.complete(session.recordingId, { parts: current, ...meta });
        this.setState("COMPLETED");
        clearPersistedSession();
        return res.recording;
      } catch (e) {
        if (e instanceof ApiRequestError && e.code === "PARTS_MISMATCH" && attempt === 0) {
          // Reconcile once: trust R2's ETags for the part numbers we know about.
          attempt += 1;
          const listed = await api.listParts(session.recordingId);
          const remote = new Map(listed.parts.map((p) => [p.partNumber, p]));
          const missing = current.filter((p) => !remote.has(p.partNumber)).map((p) => p.partNumber);
          if (missing.length > 0) {
            this.fail(`R2 is missing parts ${missing.join(", ")}; cannot complete without data loss`);
            throw new Error(this.lastError!);
          }
          current = current.map((p) => remote.get(p.partNumber)!);
          this.log("reconciled ETags with R2; retrying complete");
          continue;
        }
        if (e instanceof ApiRequestError && !e.retryable) {
          this.fail(`complete refused: ${e.code} ${e.message}`);
          throw new Error(this.lastError!);
        }
        attempt += 1;
        this.totalRetries += 1;
        if (attempt > 6) {
          this.fail(`complete failed after ${attempt} attempts: ${(e as Error).message}`);
          throw new Error(this.lastError!);
        }
        this.lastError = `complete attempt ${attempt} failed: ${(e as Error).message}`;
        this.setState(this.online ? "RECOVERING" : "NETWORK_OFFLINE", this.lastError);
        await this.waitForOnline();
        await sleep(backoffDelay(attempt, { baseMs: 2000, maxMs: 30_000 }));
        this.setState("COMPLETING", `retry ${attempt}`);
      }
    }
  }

  private async safeAbortRemote() {
    if (!this.session) return;
    try {
      await api.abort(this.session.recordingId);
    } catch (e) {
      this.log(`abort request failed: ${(e as Error).message}`);
    }
  }

  private fail(message: string) {
    this.lastError = message;
    this.setState("FAILED", message);
    this.releaseQueue();
    this.notifyDrain();
  }

  private setState(state: UploadState, detail?: string) {
    if (this.state === state && !detail) return;
    this.state = state;
    this.log(`state → ${state}${detail ? ` (${detail})` : ""}`);
    this.opts.onState?.(state, detail);
  }

  private setOnline(online: boolean) {
    this.online = online;
    if (online) {
      const w = this.onlineWaiters;
      this.onlineWaiters = [];
      w.forEach((r) => r());
      if (this.state === "NETWORK_OFFLINE") this.setState("RECOVERING", "back online");
    } else if (!this.isTerminal()) {
      this.setState("NETWORK_OFFLINE");
    }
  }

  private waitForOnline(): Promise<void> {
    if (this.online || this.aborted) return Promise.resolve();
    return new Promise((resolve) => this.onlineWaiters.push(resolve));
  }

  private waitForDrain(): Promise<void> {
    if ((this.inflight.size === 0 && this.queue.length === 0) || this.isTerminal()) return Promise.resolve();
    return new Promise((resolve) => this.drainWaiters.push(resolve));
  }

  private notifyDrain() {
    const w = this.drainWaiters;
    this.drainWaiters = [];
    w.forEach((r) => r());
  }

  private sortedParts(): UploadedPart[] {
    return [...this.completed.values()].sort((a, b) => a.partNumber - b.partNumber);
  }

  private persist() {
    if (!this.session) return;
    const s: PersistedSession = {
      version: 1,
      recordingId: this.session.recordingId,
      uploadId: this.session.uploadId,
      objectKey: this.session.objectKey,
      mimeType: this.session.mimeType,
      startedAt: this.startedAt,
      updatedAt: new Date().toISOString(),
      nextPartNumber: this.assembler?.upcomingPartNumber ?? 1,
      parts: this.sortedParts(),
      recorderStopped: this.recorderStopped,
    };
    savePersistedSession(s);
  }

  private log(line: string) {
    this.opts.onLog?.(`[upload] ${line}`);
  }
}

/** Non-2xx answer from the part PUT. 4xx (except 408/429) and 507 will not get better by retrying. */
export class PutError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
  get retryable(): boolean {
    if (this.status === 408 || this.status === 429) return true;
    if (this.status === 403) return true; // presigned URL expiry: the next attempt re-signs
    if (this.status === 507) return false;
    return this.status >= 500;
  }
}

/** Longest run 1..k of parts present (sorted). Pure, testable. */
export function contiguousPrefix(parts: UploadedPart[]): UploadedPart[] {
  const sorted = parts.slice().sort((a, b) => a.partNumber - b.partNumber);
  const out: UploadedPart[] = [];
  for (const p of sorted) {
    if (p.partNumber !== out.length + 1) break;
    out.push(p);
  }
  return out;
}
