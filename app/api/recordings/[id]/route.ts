import { canAccessRecording, clientIp, handle, HttpError, json, requireUser, routeId } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { deleteRecordingRow, getRecording, toSummary } from "@/lib/server/recordings-repo";
import { getStorage } from "@/lib/server/storage";
import { listSegments } from "@/lib/server/segments-repo";
import { removeThumbnail } from "@/lib/server/thumbnails";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/recordings/:id — one recording (owner or admin). */
export const GET = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getRecording(id);
  if (!rec || !canAccessRecording(user, rec)) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  return json({ recording: toSummary(rec) });
});

/**
 * DELETE /api/recordings/:id — owner or admin. Aborts an unfinished multipart upload, deletes the
 * finished object, then the row (parts cascade). Logged to audit_logs.
 */
export const DELETE = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getRecording(id);
  if (!rec || !canAccessRecording(user, rec)) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  const storage = getStorage();
  if (rec.upload_id && ["created", "uploading", "completing"].includes(rec.status)) {
    await storage.abortMultipartUpload(rec.object_key, rec.upload_id).catch(() => undefined);
  }
  if (rec.mode === "segments" || rec.mode === "file") {
    for (const s of listSegments(rec.id)) await storage.deleteObject(s.object_key).catch(() => undefined);
  }
  await storage.deleteObject(rec.object_key);
  deleteRecordingRow(rec.id);
  removeThumbnail(rec.id);
  audit({
    actorId: user.id,
    action: "recording.delete",
    targetType: "recording",
    targetId: rec.id,
    metadata: { ownerId: rec.user_id, status: rec.status, fileSize: rec.file_size, byOwner: rec.user_id === user.id },
    ip: await clientIp(),
  });
  return json({ deleted: true, id: rec.id });
});
