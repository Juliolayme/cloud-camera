import { z } from "zod";
import { canAccessRecording, enforceRateLimit, handle, HttpError, json, parseBody, requireDeviceUser, requireUser, routeId } from "@/lib/server/api";
import { RATE_POLICIES } from "@/lib/server/rate-limit";
import { getRecording, markRecordingStarted } from "@/lib/server/recordings-repo";
import { getSegment, listSegments, toSegmentDto, upsertSegment } from "@/lib/server/segments-repo";
import { getStorage } from "@/lib/server/storage";
import { prefixFromFinalKey, segmentKey } from "@/lib/server/storage/keys";
import { getEnv } from "@/lib/server/env";
import { MAX_RECORDING_BYTES, SEGMENT_MAX_BYTES, SEGMENT_MAX_COUNT } from "@/lib/shared/constants";

type Ctx = { params: Promise<{ id: string }> };

const Body = z.object({
  seq: z.number().int().min(0).max(SEGMENT_MAX_COUNT),
  kind: z.enum(["init", "media"]),
  size: z.number().int().min(1).max(SEGMENT_MAX_BYTES),
  durationMs: z.number().int().min(0).max(600_000).optional(),
  ptsStartMs: z.number().int().min(0).optional(),
  ptsEndMs: z.number().int().min(0).optional(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

/**
 * POST /api/v1/recordings/:id/segments — register a closed segment and get its upload target.
 * Idempotent per seq: re-registering an unverified segment returns a fresh target; a verified one
 * returns { alreadyVerified: true } so the app can skip the upload and delete its local copy.
 */
export const POST = handle<Ctx>(async (req, ctx) => {
  const user = await requireDeviceUser(req);
  const id = await routeId(ctx);
  await enforceRateLimit("segment", user.id, RATE_POLICIES.signPart);
  const body = await parseBody(req, Body);
  const rec = getRecording(id);
  if (!rec || rec.user_id !== user.id) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (rec.mode !== "segments") throw new HttpError(409, "BAD_MODE", "Not a segment recording");
  if (rec.device_id !== user.deviceId) throw new HttpError(403, "DEVICE_MISMATCH", "Recording belongs to another device");
  if (!["created", "recording", "finishing"].includes(rec.status)) throw new HttpError(409, "BAD_STATE", `Recording is ${rec.status}`);
  if ((body.kind === "init") !== (body.seq === 0)) throw new HttpError(400, "BAD_SEQ", "seq 0 is the init segment; media segments start at 1");

  const existing = getSegment(id, body.seq);
  if (existing && (existing.status === "verified" || existing.status === "purged")) {
    return json({ segment: toSegmentDto(existing), alreadyVerified: true });
  }
  const maxBytes = getEnv().MAX_RECORDING_BYTES ?? MAX_RECORDING_BYTES;
  const soFar = listSegments(id).reduce((n, s) => n + (s.size ?? s.declared_size), 0);
  if (soFar + body.size > maxBytes) throw new HttpError(413, "RECORDING_TOO_LARGE", `Recording would exceed ${maxBytes} bytes`);

  const key = segmentKey(prefixFromFinalKey(rec.object_key), body.seq);
  const seg = upsertSegment({ recordingId: id, seq: body.seq, kind: body.kind, objectKey: key, declaredSize: body.size, durationMs: body.durationMs, ptsStartMs: body.ptsStartMs, ptsEndMs: body.ptsEndMs, sha256: body.sha256 });
  const target = await getStorage().objectUploadTarget(key, body.size, body.kind === "init" ? "video/mp4" : "video/iso.segment", { recordingId: id, seq: body.seq });
  if (rec.status === "created") markRecordingStarted(id);
  return json({ segment: toSegmentDto(seg), upload: { url: target.url, method: target.method, headers: target.headers, expiresAt: target.expiresAt.toISOString() } }, { status: 201 });
});

/** GET /api/v1/recordings/:id/segments — segment table (owner or admin). */
export const GET = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getRecording(id);
  if (!rec || !canAccessRecording(user, rec)) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  return json({ segments: listSegments(id).map(toSegmentDto) });
});
