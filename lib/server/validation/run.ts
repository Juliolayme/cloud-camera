import "server-only";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { getEnv } from "../env";
import { getObjectStream, headObject, presignDownload } from "../r2";
import { getRecording, saveValidation, setStatus } from "../recordings-repo";
import { classify, failedReport } from "./classify";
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
    const head = await headObject(rec.object_key);
    let input: string;
    if (env.VALIDATION_MODE === "url") {
      input = (await presignDownload(rec.object_key)).url;
    } else {
      const dir = env.VALIDATION_TMP_DIR ?? os.tmpdir();
      fs.mkdirSync(dir, { recursive: true });
      tmpFile = path.join(dir, `cc-validate-${recordingId}-${process.pid}.bin`);
      const { body } = await getObjectStream(rec.object_key);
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
