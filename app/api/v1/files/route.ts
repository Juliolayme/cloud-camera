import { z } from "zod";
import { enforceRateLimit, handle, HttpError, json, parseBody, requireDeviceUser } from "@/lib/server/api";
import { RATE_POLICIES } from "@/lib/server/rate-limit";
import { insertFileRecording, newRecordingId, toSummary } from "@/lib/server/recordings-repo";
import { getStorage, StorageFullError } from "@/lib/server/storage";
import { buildFileKey } from "@/lib/server/storage/keys";
import { FILE_CHUNK_BYTES, MAX_FILE_BYTES, SEGMENT_MAX_COUNT } from "@/lib/shared/constants";
import { assertQuota } from "@/lib/server/quota";
import { assertBackupAllowed } from "@/lib/server/backup-permissions";

const Body = z.object({
  name: z.string().min(1).max(255),
  contentType: z.string().min(1).max(200),
  size: z.number().int().min(1).max(MAX_FILE_BYTES),
  mediaType: z.enum(["video", "photo"]),
  takenAt: z.string().max(40).optional(),
  /** "auto" = sent by the app's Auto backup; "manual" (default) = picked by the user. Shown as a filter. */
  source: z.enum(["manual", "auto"]).optional(),
  clientInfo: z.record(z.string(), z.unknown()).optional(),
});

/**
 * POST /api/v1/files — the app uploads an existing photo/video from the phone's library.
 * The file travels as byte chunks of `chunkSize` through the segment endpoints
 * (POST …/recordings/:id/segments {seq ≥ 1, kind "media"} → PUT → confirm), then
 * POST …/recordings/:id/finish {segmentCount}. The server joins the chunks byte-for-byte (no re-encode),
 * checks the joined size equals `size`, marks the recording `completed` and deletes the chunks.
 * File uploads do not count toward MAX_ACTIVE_RECORDINGS_PER_USER.
 */
export const POST = handle(async (req) => {
  const user = await requireDeviceUser(req);
  await enforceRateLimit("file-create", user.id, RATE_POLICIES.createFile);
  const body = await parseBody(req, Body);
  assertBackupAllowed(user.id, body.source ?? "manual");
  if (Math.ceil(body.size / FILE_CHUNK_BYTES) > SEGMENT_MAX_COUNT) throw new HttpError(413, "FILE_TOO_LARGE", "File has too many chunks");
  assertQuota(user.id, body.size);
  try {
    // Chunks + the joined copy coexist until the chunks are deleted.
    await getStorage().ensureCapacity(body.size * 2);
  } catch (e) {
    if (e instanceof StorageFullError) throw new HttpError(507, "STORAGE_FULL", "Server storage is full");
    throw e;
  }
  const id = newRecordingId();
  const mimeType = body.contentType.split(";")[0].trim().toLowerCase();
  const rec = insertFileRecording({
    id,
    userId: user.id,
    deviceId: user.deviceId,
    objectKey: buildFileKey(user.id, id, body.name),
    mimeType,
    originalName: body.name,
    size: body.size,
    clientInfo: {
      ...(body.clientInfo ?? {}), mediaType: body.mediaType, takenAt: body.takenAt ?? null, device: user.deviceId,
      source: body.source ?? "manual",
    },
  });
  return json({ recording: toSummary(rec), chunkSize: FILE_CHUNK_BYTES }, { status: 201 });
});
