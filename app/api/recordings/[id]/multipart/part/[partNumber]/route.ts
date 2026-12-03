import { Readable } from "node:stream";
import { enforceRateLimit, handle, HttpError, requireUser, routeId } from "@/lib/server/api";
import { RATE_POLICIES } from "@/lib/server/rate-limit";
import { getOwnedRecording, upsertPart } from "@/lib/server/recordings-repo";
import { getLocalStorage } from "@/lib/server/storage";
import { S3_MAX_PARTS, S3_MAX_PART_SIZE } from "@/lib/shared/constants";

type Ctx = { params: Promise<{ id: string; partNumber: string }> };

/**
 * PUT /api/recordings/:id/multipart/part/:partNumber  (local backend only)
 * Raw part body, streamed straight to disk while hashing. Responds like S3: 200 + ETag header.
 * The body is never buffered in memory; Next.js route handlers expose the request as a stream.
 */
export const PUT = handle<Ctx>(async (req, ctx) => {
  const local = getLocalStorage();
  if (!local) throw new HttpError(404, "NOT_LOCAL", "Direct part upload is only available with STORAGE_BACKEND=local");
  const user = await requireUser(req);
  const id = await routeId(ctx);
  await enforceRateLimit("part", user.id, RATE_POLICIES.signPart);
  const { partNumber: pnRaw } = await ctx.params;
  const partNumber = Number(pnRaw);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > S3_MAX_PARTS) {
    throw new HttpError(400, "BAD_PART", "Invalid part number");
  }
  const size = Number(req.headers.get("content-length") ?? "");
  if (!Number.isInteger(size) || size <= 0 || size > S3_MAX_PART_SIZE) {
    throw new HttpError(411, "LENGTH_REQUIRED", "Content-Length header with the part size is required");
  }

  const rec = getOwnedRecording(id, user.id);
  if (!rec) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (rec.status !== "uploading" || !rec.upload_id) throw new HttpError(409, "BAD_STATE", `Recording is ${rec.status}`);
  if (!req.body) throw new HttpError(400, "NO_BODY", "Empty body");

  const body = Readable.fromWeb(req.body as import("node:stream/web").ReadableStream);
  const part = await local.writePart(rec.upload_id, partNumber, body, size);
  upsertPart(rec.id, part);
  return new Response(null, { status: 200, headers: { ETag: part.etag, "Cache-Control": "no-store" } });
});
