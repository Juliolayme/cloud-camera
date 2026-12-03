import { canAccessRecording, handle, HttpError, json, requireUser, routeId } from "@/lib/server/api";
import { getRecording, toSummary } from "@/lib/server/recordings-repo";
import { enqueueValidation, validationQueueLength } from "@/lib/server/validation/queue";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/recordings/:id/validate — (re)queue ffprobe validation for a completed recording. */
export const POST = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getRecording(id);
  if (!rec || !canAccessRecording(user, rec)) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (!["completed", "validated"].includes(rec.status)) {
    throw new HttpError(409, "BAD_STATE", `Recording is ${rec.status}; only completed recordings can be validated`);
  }
  enqueueValidation(rec.id);
  return json({ queued: true, queueLength: validationQueueLength(), recording: toSummary(rec) }, { status: 202 });
});
