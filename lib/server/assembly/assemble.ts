import "server-only";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { getEnv } from "../env";
import { getStorage } from "../storage";
import { getRecording, markAssembled, setStatus } from "../recordings-repo";
import { listSegments, markSegmentPurged, segmentProgress } from "../segments-repo";
import { enqueueValidation } from "../validation/queue";

/**
 * ADR-0004: build final.mp4 from the fMP4 segments.
 *  1. assembled.fmp4 = init + seg-00001 + … + seg-N streamed from storage (never held in RAM).
 *     Concatenating a CMAF init segment with its media segments is a valid fragmented MP4.
 *  2. ffmpeg -c copy -movflags +faststart → regular MP4 (remux only, no re-encode; CPU-light,
 *     needs ~2× the recording size of free temp disk).
 *  3. Store as the recording's object_key, then queue ffprobe validation.
 * On any failure the recording goes back to `finishing` with error_message so it can be retried.
 */
export async function assembleRecording(recordingId: string, opts: { allowPartial?: boolean } = {}): Promise<void> {
  const env = getEnv();
  const rec = getRecording(recordingId);
  if (!rec) throw new Error("Recording not found");
  if (rec.mode === "file") return assembleFile(recordingId);
  if (rec.mode !== "segments") throw new Error("Not a segment recording");
  if (!["finishing", "assembling"].includes(rec.status)) throw new Error(`Recording status ${rec.status} cannot be assembled`);

  const progress = segmentProgress(recordingId, rec.segment_count);
  if (!progress.initVerified) throw new Error("Init segment not verified");
  if (progress.contiguous < 1) throw new Error("No verified media segment");
  const declared = rec.segment_count ?? progress.maxSeq;
  const partial = progress.contiguous < declared;
  if (partial && !opts.allowPartial) throw new Error(`Missing segments: ${progress.missing.slice(0, 20).join(",")}`);

  setStatus(recordingId, "assembling", { errorMessage: null });
  const dir = path.join(env.ASSEMBLY_TMP_DIR ?? os.tmpdir(), `cc-assemble-${recordingId}`);
  fs.mkdirSync(dir, { recursive: true });
  const fmp4 = path.join(dir, "assembled.fmp4");
  const final = path.join(dir, "final.mp4");
  const storage = getStorage();
  const segs = listSegments(recordingId);
  try {
    const out = fs.createWriteStream(fmp4, { flags: "w" });
    for (let seq = 0; seq <= progress.contiguous; seq++) {
      const s = segs.find((x) => x.seq === seq);
      if (!s || s.status !== "verified") throw new Error(`segment ${seq} not verified`);
      const local = storage.localPath(s.object_key);
      const body: Readable = local ? fs.createReadStream(local) : ((await storage.getObjectStream(s.object_key)).body as unknown as Readable);
      await new Promise<void>((resolve, reject) => {
        body.on("error", reject);
        body.on("end", resolve);
        body.pipe(out, { end: false });
      });
    }
    await new Promise<void>((resolve, reject) => out.end((e?: Error | null) => (e ? reject(e) : resolve())));

    await runFfmpeg(["-y", "-v", "error", "-i", fmp4, "-c", "copy", "-movflags", "+faststart", final]);
    fs.rmSync(fmp4, { force: true });
    const { size } = await storage.putObjectFromFile(rec.object_key, final, "video/mp4");
    const durationSec = progress.durationMs > 0 ? progress.durationMs / 1000 : null;
    markAssembled(recordingId, { fileSize: size, duration: durationSec, partial });
    console.info(`[assemble] ${recordingId}: ${progress.contiguous} segments → ${size} B${partial ? " (partial)" : ""}`);
    if (env.VALIDATION_AUTO) enqueueValidation(recordingId);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    setStatus(recordingId, "finishing", { errorMessage: `assemble: ${msg.slice(0, 300)}` });
    throw e;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Library file: join chunks 1…n byte-for-byte into the final object (no ffmpeg, no validation), check the
 * joined size equals the size the app declared, then delete the chunks. The app only offers to delete
 * the original from the phone once it sees `completed` with fileSize === its own size.
 */
async function assembleFile(recordingId: string): Promise<void> {
  const env = getEnv();
  const rec = getRecording(recordingId)!;
  if (!["finishing", "assembling"].includes(rec.status)) throw new Error(`File status ${rec.status} cannot be assembled`);
  const count = rec.segment_count ?? 0;
  const progress = segmentProgress(recordingId, count);
  if (count < 1 || progress.contiguous < count) throw new Error(`Missing chunks: ${progress.missing.slice(0, 20).join(",")}`);

  setStatus(recordingId, "assembling", { errorMessage: null });
  const dir = path.join(env.ASSEMBLY_TMP_DIR ?? os.tmpdir(), `cc-file-${recordingId}`);
  fs.mkdirSync(dir, { recursive: true });
  const joined = path.join(dir, "joined.bin");
  const storage = getStorage();
  const segs = listSegments(recordingId);
  try {
    const out = fs.createWriteStream(joined, { flags: "w" });
    for (let seq = 1; seq <= count; seq++) {
      const s = segs.find((x) => x.seq === seq);
      if (!s || s.status !== "verified") throw new Error(`chunk ${seq} not verified`);
      const local = storage.localPath(s.object_key);
      const body: Readable = local ? fs.createReadStream(local) : ((await storage.getObjectStream(s.object_key)).body as unknown as Readable);
      await new Promise<void>((resolve, reject) => {
        body.on("error", reject);
        body.on("end", resolve);
        body.pipe(out, { end: false });
      });
    }
    await new Promise<void>((resolve, reject) => out.end((e?: Error | null) => (e ? reject(e) : resolve())));
    const size = (await fs.promises.stat(joined)).size;
    if (rec.declared_size != null && size !== rec.declared_size) throw new Error(`joined ${size} B, declared ${rec.declared_size} B`);
    const stored = await storage.putObjectFromFile(rec.object_key, joined, rec.mime_type ?? "application/octet-stream");
    markAssembled(recordingId, { fileSize: stored.size, duration: null, partial: false });
    for (const s of segs) {
      await storage.deleteObject(s.object_key).catch(() => undefined);
      markSegmentPurged(recordingId, s.seq);
    }
    console.info(`[assemble] file ${recordingId}: ${count} chunks → ${stored.size} B`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    setStatus(recordingId, "finishing", { errorMessage: `assemble: ${msg.slice(0, 300)}` });
    throw e;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Copy of the concatenation step only (used by tests to check ffmpeg accepts init+segments). */
export function runFfmpeg(args: string[]): Promise<void> {
  const env = getEnv();
  return new Promise((resolve, reject) => {
    const child = spawn(env.FFMPEG_PATH, args, { stdio: ["ignore", "ignore", "pipe"] });
    const err: Buffer[] = [];
    child.stderr.on("data", (d: Buffer) => {
      if (err.reduce((n, b) => n + b.length, 0) < 64 * 1024) err.push(d);
    });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${Buffer.concat(err).toString("utf8").trim().slice(0, 400)}`))));
  });
}

/** Pipe helper kept for symmetry with validation (download mode). */
export async function streamToFile(body: Readable, file: string): Promise<void> {
  await pipeline(body, fs.createWriteStream(file));
}
