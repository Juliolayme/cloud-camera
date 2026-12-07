import fs from "node:fs";
import { canAccessRecording, handle, HttpError, requireUser, routeId } from "@/lib/server/api";
import { getRecording } from "@/lib/server/recordings-repo";
import { getThumbnail } from "@/lib/server/thumbnails";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/recordings/:id/thumbnail — JPEG preview of a finished recording/file (owner or admin).
 * 404 while unfinished or when no frame can be extracted (the UI then shows a placeholder).
 */
export const GET = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getRecording(id);
  if (!rec || !canAccessRecording(user, rec)) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (!["completed", "validating", "validated"].includes(rec.status)) throw new HttpError(404, "NOT_READY", "No thumbnail yet");
  const file = await getThumbnail(rec);
  if (!file) throw new HttpError(404, "NO_THUMBNAIL", "No frame could be extracted");
  const data = await fs.promises.readFile(/* turbopackIgnore: true */ file);
  return new Response(new Uint8Array(data), {
    status: 200,
    headers: { "Content-Type": "image/jpeg", "Content-Length": String(data.length), "Cache-Control": "private, max-age=86400" },
  });
});
