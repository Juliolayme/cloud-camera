import { handle, HttpError, json, requireUser, routeId } from "@/lib/server/api";
import { getOwnedRecording, setStatus, toSummary } from "@/lib/server/recordings-repo";
import { getStorage } from "@/lib/server/storage";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/recordings/:id/multipart/abort — discards uploaded parts (R2 stops billing them). */
export const POST = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getOwnedRecording(id, user.id);
  if (!rec) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (rec.status === "aborted") return json({ recording: toSummary(rec) });
  if (!["created", "uploading", "failed"].includes(rec.status)) {
    throw new HttpError(409, "BAD_STATE", `Recording is ${rec.status}; cannot abort`);
  }
  if (rec.upload_id) {
    try {
      await getStorage().abortMultipartUpload(rec.object_key, rec.upload_id);
    } catch (e) {
      // NoSuchUpload means it is already gone; anything else is reported.
      const name = (e as { name?: string }).name ?? "";
      if (name !== "NoSuchUpload") throw e;
    }
  }
  setStatus(rec.id, "aborted");
  return json({ recording: toSummary(getOwnedRecording(rec.id, user.id)!) });
});
