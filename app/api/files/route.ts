import { z } from "zod";
import { enforceRateLimit, handle, HttpError, json, parseBody, requireUser } from "@/lib/server/api";
import { RATE_POLICIES } from "@/lib/server/rate-limit";
import { insertFileRecording, newRecordingId, toSummary } from "@/lib/server/recordings-repo";
import { getStorage, StorageFullError } from "@/lib/server/storage";
import { buildFileKey } from "@/lib/server/storage/keys";
import { MAX_FILE_BYTES } from "@/lib/shared/constants";
import { assertQuota } from "@/lib/server/quota";
import { assertBackupAllowed } from "@/lib/server/backup-permissions";

const Body = z.object({
  name: z.string().min(1).max(255),
  contentType: z.string().max(200).regex(/^(video|image)\//i, "Only photos and videos can be uploaded"),
  size: z.number().int().min(1).max(MAX_FILE_BYTES),
  lastModified: z.string().max(40).optional(),
});

/**
 * POST /api/files — the web library uploads a photo/video from the computer.
 * Creates a mode "file" recording; the browser then sends the bytes through the multipart endpoints
 * (…/multipart/create → sign-part → PUT → complete). Complete checks the joined size equals `size`
 * and stores the file as-is (no re-encode, no validation), like the app's library uploads.
 */
export const POST = handle(async (req) => {
  const user = await requireUser(req);
  await enforceRateLimit("file-create", user.id, RATE_POLICIES.createFile);
  const body = await parseBody(req, Body);
  assertBackupAllowed(user.id, "manual");
  assertQuota(user.id, body.size);
  try {
    // Local storage keeps the parts and the joined copy until the parts are deleted.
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
    deviceId: user.deviceId ?? null,
    objectKey: buildFileKey(user.id, id, body.name),
    mimeType,
    originalName: body.name,
    size: body.size,
    clientInfo: { source: "web", mediaType: mimeType.startsWith("image/") ? "photo" : "video", takenAt: body.lastModified ?? null },
  });
  return json({ recording: toSummary(rec) }, { status: 201 });
});
