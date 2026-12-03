import { clientIp, handle, HttpError, json, requireDeviceUser, routeId } from "@/lib/server/api";
import { getRecording, setStatus, toSummary } from "@/lib/server/recordings-repo";
import { listSegments } from "@/lib/server/segments-repo";
import { getStorage } from "@/lib/server/storage";
import { audit } from "@/lib/server/audit";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/v1/recordings/:id/abort — discard an unfinished segment recording and its objects. */
export const POST = handle<Ctx>(async (req, ctx) => {
  const user = await requireDeviceUser(req);
  const id = await routeId(ctx);
  const rec = getRecording(id);
  if (!rec || rec.user_id !== user.id || rec.device_id !== user.deviceId) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (!["created", "recording", "finishing"].includes(rec.status)) throw new HttpError(409, "BAD_STATE", `Recording is ${rec.status}`);
  const storage = getStorage();
  for (const s of listSegments(id)) await storage.deleteObject(s.object_key).catch(() => undefined);
  setStatus(id, "aborted", { errorMessage: "aborted by user" });
  audit({ actorId: user.id, action: "recording.abort", targetType: "recording", targetId: id, metadata: { byOwner: true }, ip: await clientIp() });
  return json({ recording: toSummary(getRecording(id)!) });
});
