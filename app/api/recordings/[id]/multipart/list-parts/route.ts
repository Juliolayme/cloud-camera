import { handle, HttpError, json, requireUser, routeId } from "@/lib/server/api";
import { getOwnedRecording, getParts, replaceParts } from "@/lib/server/recordings-repo";
import { getStorage } from "@/lib/server/storage";
import type { ListPartsResponse } from "@/lib/shared/types";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/recordings/:id/multipart/list-parts
 * Source of truth for recovery: what R2 actually holds for this uploadId.
 * Also syncs the DB part table to R2 so status/progress stay honest.
 */
export const GET = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getOwnedRecording(id, user.id);
  if (!rec) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (!rec.upload_id) throw new HttpError(409, "BAD_STATE", "No multipart upload for this recording");

  const dbParts = getParts(rec.id);
  const parts = await getStorage().listParts(rec.object_key, rec.upload_id);
  replaceParts(rec.id, parts);
  const res: ListPartsResponse = { uploadId: rec.upload_id, parts, dbParts };
  return json(res);
});
