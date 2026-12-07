import { canAccessRecording, clientIp, handle, HttpError, json, requireUser, routeId } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { getRecording, toSummary } from "@/lib/server/recordings-repo";
import { purgeRecording } from "@/lib/server/account";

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
  await purgeRecording(rec);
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
