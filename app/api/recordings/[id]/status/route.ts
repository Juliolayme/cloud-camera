import { handle, HttpError, json, requireUser, routeId } from "@/lib/server/api";
import { getOwnedRecording, toSummary } from "@/lib/server/recordings-repo";
import { getStorage } from "@/lib/server/storage";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/recordings/:id/status */
export const GET = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getOwnedRecording(id, user.id);
  if (!rec) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  return json({ recording: toSummary(rec), storage: await getStorage().status() });
});
