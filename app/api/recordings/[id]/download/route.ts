import { handle, HttpError, json, requireUser, routeId } from "@/lib/server/api";
import { getOwnedRecording } from "@/lib/server/recordings-repo";
import { extensionForMime, presignDownload } from "@/lib/server/r2";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/recordings/:id/download
 * Returns a short-lived presigned GET URL (JSON). The bucket stays private.
 * Add ?redirect=1 to be redirected directly (handy on the phone).
 */
export const GET = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getOwnedRecording(id, user.id);
  if (!rec) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (!["completed", "validating", "validated"].includes(rec.status)) {
    throw new HttpError(409, "BAD_STATE", `Recording is ${rec.status}; no finished object to download`);
  }
  const filename = `recording-${rec.id}.${extensionForMime(rec.mime_type ?? "")}`;
  const { url, expiresAt } = await presignDownload(rec.object_key, filename);
  if (new URL(req.url).searchParams.get("redirect") === "1") {
    return Response.redirect(url, 302);
  }
  return json({ url, expiresAt: expiresAt.toISOString() });
});
