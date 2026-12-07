import { z } from "zod";
import { enforceRateLimit, handle, HttpError, json, parseBody, requireUser, routeId } from "@/lib/server/api";
import { RATE_POLICIES } from "@/lib/server/rate-limit";
import { getOwnedRecording, sumPartBytes, upsertPart } from "@/lib/server/recordings-repo";
import { getStorage } from "@/lib/server/storage";
import { getEnv } from "@/lib/server/env";
import { MAX_RECORDING_BYTES, S3_MAX_PART_SIZE, S3_MAX_PARTS } from "@/lib/shared/constants";
import type { SignPartResponse } from "@/lib/shared/types";
import { assertQuota } from "@/lib/server/quota";

type Ctx = { params: Promise<{ id: string }> };

const Body = z.object({
  partNumber: z.number().int().min(1).max(S3_MAX_PARTS),
  size: z.number().int().min(1).max(S3_MAX_PART_SIZE),
  /** Parts the client finished since the last call (piggybacked ack, avoids an extra round trip). */
  ack: z
    .array(
      z.object({
        partNumber: z.number().int().min(1).max(S3_MAX_PARTS),
        etag: z.string().min(1).max(200),
        size: z.number().int().min(0).max(S3_MAX_PART_SIZE),
      }),
    )
    .max(50)
    .optional(),
});

/**
 * POST /api/recordings/:id/multipart/sign-part
 * Returns a short-lived presigned PUT URL bound to this key/uploadId/partNumber/size.
 * The server never sees the video bytes; the browser PUTs straight to R2.
 */
export const POST = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  await enforceRateLimit("sign", user.id, RATE_POLICIES.signPart);
  const body = await parseBody(req, Body);

  const rec = getOwnedRecording(id, user.id);
  if (!rec) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (rec.status !== "uploading" || !rec.upload_id) {
    throw new HttpError(409, "BAD_STATE", `Recording is ${rec.status}; multipart upload not active`);
  }

  for (const p of body.ack ?? []) upsertPart(rec.id, p);

  const maxBytes = getEnv().MAX_RECORDING_BYTES ?? MAX_RECORDING_BYTES;
  const agg = sumPartBytes(rec.id);
  if (agg.bytes + body.size > maxBytes) {
    throw new HttpError(413, "RECORDING_TOO_LARGE", `Recording would exceed the ${Math.round(maxBytes / 1024 / 1024)} MiB limit`);
  }
  // Only acknowledged parts are counted, so re-signing a failed part is not double-counted.
  assertQuota(user.id, body.size, { grace: true });

  const { url, expiresAt } = await getStorage().partUploadTarget(rec.object_key, rec.upload_id, body.partNumber, body.size, rec.id);
  const res: SignPartResponse = { partNumber: body.partNumber, url, expiresAt: expiresAt.toISOString() };
  return json(res);
});
