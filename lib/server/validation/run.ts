import "server-only";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { getEnv } from "../env";
import { getStorage } from "../storage";
import { getRecording, saveValidation, setStatus } from "../recordings-repo";
import { classify, failedReport } from "./classify";
import { listSegments, markSegmentPurged } from "../segments-repo";
import { probeMetadata, probeVideoPts } from "./ffprobe";
import type { ValidationReport } from "../../shared/types";

/**
 * Validate a completed recording with ffprobe and persist the report.
 * Mode "download": stream the object to a temp file (never buffered in RAM), probe, delete.
 * Mode "url": hand ffprobe a presigned GET URL (uses HTTP range requests; no local disk).
 */
export async function validateRecording(recordingId: string): Promise<ValidationReport> {
  const env = getEnv();
  const rec = getRecording(recordingId);
  if (!rec) throw new Error("Recording not found");
  if (!["completed", "validated", "validating"].includes(rec.status)) {
    throw new Error(`Recording status ${rec.status} cannot be validated`);
  }
  setStatus(recordingId, "validating");

  let tmpFile: string | null = null;
  try {
    const storage = getStorage();
    const head = await storage.headObject(rec.object_key);
    let input: string;
    const local = storage.localPath(rec.object_key);
    if (local) {
      input = local; // file already on this machine: probe in place, no copy
    } else if (env.VALIDATION_MODE === "url") {
      const dl = await storage.downloadUrl(rec.object_key);
      if (!dl) throw new Error("Backend cannot provide a download URL");
      input = dl.url;
    } else {
      const dir = env.VALIDATION_TMP_DIR ?? os.tmpdir();
      fs.mkdirSync(dir, { recursive: true });
      tmpFile = path.join(dir, `cc-validate-${recordingId}-${process.pid}.bin`);
      const { body } = await storage.getObjectStream(rec.object_key);
      // body is a Node Readable in Node runtimes (SdkStream). Pipe to disk.
      const nodeStream = body as unknown as Readable;
      await pipeline(nodeStream, fs.createWriteStream(tmpFile));
      input = tmpFile;
    }

    const probe = await probeMetadata(input);
    let pts: number[] | null = null;
    try {
      pts = await probeVideoPts(input);
    } catch (e) {
      pts = null;
      console.warn(`[validate] packet scan failed for ${recordingId}: ${(e as Error).message.slice(0, 200)}`);
    }
    const report = classify({ probe, videoPts: pts, fileSizeBytes: head.size });
    saveValidation(recordingId, report);
    if (rec.mode === "segments" && env.DELETE_SEGMENTS_AFTER_VALIDATION && report.verdict !== "VALIDATION_FAILED") {
      // The assembled MP4 is good: the per-segment copies only cost storage now.
      for (const s of listSegments(recordingId)) {
        if (s.status === "purged") continue;
        try {
          await storage.deleteObject(s.object_key);
          markSegmentPurged(recordingId, s.seq);
        } catch (e) {
          console.warn(`[validate] purge segment ${s.seq} of ${recordingId} failed: ${(e as Error).message.slice(0, 120)}`);
        }
      }
    }
    return report;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const report = failedReport(msg.slice(0, 500));
    saveValidation(recordingId, report);
    return report;
  } finally {
    if (tmpFile) fs.rm(tmpFile, { force: true }, () => {});
  }
}
