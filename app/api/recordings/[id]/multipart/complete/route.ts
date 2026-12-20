import { z } from "zod";
import { handle, HttpError, json, parseBody, requireUser, routeId } from "@/lib/server/api";
import {
  getOwnedRecording,
  markCompleted,
  replaceParts,
  setStatus,
  toSummary,
} from "@/lib/server/recordings-repo";
import { getStorage } from "@/lib/server/storage";
import { getEnv } from "@/lib/server/env";
import { enqueueValidation } from "@/lib/server/validation/queue";
import { MAX_RECORDING_BYTES, S3_MAX_PARTS, S3_MAX_PART_SIZE, S3_MIN_PART_SIZE } from "@/lib/shared/constants";
import type { CompleteMultipartResponse, UploadedPart } from "@/lib/shared/types";

type Ctx = { params: Promise<{ id: string }> };

const Body = z.object({
  parts: z
    .array(
      z.object({
        partNumber: z.number().int().min(1).max(S3_MAX_PARTS),
        etag: z.string().min(1).max(200),
        size: z.number().int().min(0).max(S3_MAX_PART_SIZE),
      }),
    )
    .min(1)
    .max(S3_MAX_PARTS),
  durationSeconds: z.number().min(0).max(24 * 3600).optional(),
  /** Recovery only: complete the listed contiguous prefix even if R2 holds extra unreported parts (they are discarded). */
  partial: z.boolean().optional(),
  recorderStats: z
    .object({
      totalChunks: z.number().int().min(0),
      totalBytes: z.number().int().min(0),
      recorderMimeType: z.string().max(200),
      recorderVideoBitsPerSecond: z.number().nullable(),
      observedPreviewFps: z.number().nullable(),
    })
    .optional(),
});

function normalizeEtag(e: string): string {
  return e.replace(/^"|"$/g, "").toLowerCase();
}

/**
 * POST /api/recordings/:id/multipart/complete
 * Reconciles the client's part list against R2's ListParts (never trusts the client alone),
 * requires parts 1..N with no gaps, then completes and queues ffprobe validation.
 */
export const POST = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const body = await parseBody(req, Body, 2 * 1024 * 1024);

  const rec = getOwnedRecording(id, user.id);
  if (!rec) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (rec.status === "completed" || rec.status === "validated" || rec.status === "validating") {
    // Idempotent: a retried complete after a lost response returns the current state.
    const res: CompleteMultipartResponse = { recording: toSummary(rec) };
    return json(res);
  }
  if (rec.status !== "uploading" || !rec.upload_id) {
    throw new HttpError(409, "BAD_STATE", `Recording is ${rec.status}; cannot complete`);
  }

  const storage = getStorage();
  const remote = await storage.listParts(rec.object_key, rec.upload_id);
  const remoteByNumber = new Map(remote.map((p) => [p.partNumber, p]));

  // Verify the client's list is a contiguous prefix 1..N and every part exists in R2 with the same ETag.
  const client = body.parts.slice().sort((a, b) => a.partNumber - b.partNumber);
  const missing: number[] = [];
  const mismatched: number[] = [];
  for (let i = 0; i < client.length; i++) {
    const p = client[i];
    if (p.partNumber !== i + 1) {
      throw new HttpError(400, "PARTS_NOT_CONTIGUOUS", `Part list must be 1..N without gaps (got ${p.partNumber} at index ${i})`);
    }
    const r = remoteByNumber.get(p.partNumber);
    if (!r) missing.push(p.partNumber);
    else if (normalizeEtag(r.etag) !== normalizeEtag(p.etag)) mismatched.push(p.partNumber);
  }
  if (missing.length || mismatched.length) {
    throw new HttpError(409, "PARTS_MISMATCH", "R2 does not hold the parts the client reported", {
      missing,
      mismatched,
      remoteParts: remote.map((p) => p.partNumber),
    });
  }
  if (remote.length > client.length && !body.partial) {
    // Extra parts in R2 beyond N would be silently dropped by CompleteMultipartUpload; refuse so no data is lost
    // unless the client explicitly asked for a partial (recovery) completion.
    throw new HttpError(409, "PARTS_MISMATCH", "R2 holds more parts than the client reported; reconcile with list-parts first", {
      remoteParts: remote.map((p) => p.partNumber),
    });
  }

  const finalParts: UploadedPart[] = client.map((p) => ({ ...p, size: remoteByNumber.get(p.partNumber)!.size }));
  for (let i = 0; i < finalParts.length - 1; i++) {
    if (finalParts[i].size < S3_MIN_PART_SIZE) {
      throw new HttpError(400, "PART_TOO_SMALL", `Part ${finalParts[i].partNumber} is smaller than 5 MiB and is not the last part`);
    }
    // R2 rejects uneven non-trailing parts ("All non-trailing parts must have the same length"); fail early with a clear code.
    if (finalParts[i].size !== finalParts[0].size) {
      throw new HttpError(400, "PART_SIZE_UNEVEN", `Part ${finalParts[i].partNumber} (${finalParts[i].size} B) differs from part 1 (${finalParts[0].size} B); R2 requires equal non-trailing parts`);
    }
  }
  const total = finalParts.reduce((n, p) => n + p.size, 0);
  const maxBytes = getEnv().MAX_RECORDING_BYTES ?? MAX_RECORDING_BYTES;
  if (total > maxBytes) throw new HttpError(413, "RECORDING_TOO_LARGE", "Recording exceeds size limit");
  // A file uploaded from the web library must arrive whole: the joined size must equal the size declared at create.
  if (rec.mode === "file" && rec.declared_size != null && total !== rec.declared_size) {
    throw new HttpError(409, "SIZE_MISMATCH", `Uploaded ${total} B but the file is ${rec.declared_size} B; the upload is still open and can be resumed`);
  }

  replaceParts(rec.id, finalParts);
  setStatus(rec.id, "completing");
  try {
    await storage.completeMultipartUpload(rec.object_key, rec.upload_id, finalParts);
  } catch (e) {
    setStatus(rec.id, "uploading", { errorMessage: `complete failed: ${(e as Error).message.slice(0, 200)}` });
    throw new HttpError(502, "COMPLETE_FAILED", "Storage rejected CompleteMultipartUpload; the upload is still open and can be retried");
  }

  let size: number | null = total;
  try {
    const head = await storage.headObject(rec.object_key);
    size = head.size ?? total;
  } catch {
    /* object exists after a successful complete; HEAD failure is non-fatal */
  }

  markCompleted(rec.id, {
    fileSize: size,
    duration: body.durationSeconds ?? null,
    clientInfo: {
      ...(body.recorderStats ? { recorderStats: body.recorderStats } : {}),
      ...(body.partial ? { partialRecovery: true, remoteParts: remote.length, usedParts: finalParts.length } : {}),
    },
  });

  // Library files are stored as-is (like the app's library uploads): no ffprobe validation.
  if (getEnv().VALIDATION_AUTO && rec.mode !== "file") enqueueValidation(rec.id);

  const updated = getOwnedRecording(rec.id, user.id)!;
  const res: CompleteMultipartResponse = { recording: toSummary(updated) };
  return json(res);
});
