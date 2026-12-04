import { canAccessRecording, handle, HttpError, json, requireUser, routeId } from "@/lib/server/api";
import { getRecording, toSummary } from "@/lib/server/recordings-repo";
import { listSegments, segmentProgress, toSegmentDto } from "@/lib/server/segments-repo";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/v1/recordings/:id — recording + segment table (owner or admin). */
export const GET = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getRecording(id);
  if (!rec || !canAccessRecording(user, rec)) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  const progress = rec.mode !== "multipart" ? segmentProgress(id, rec.segment_count) : null;
  return json({ recording: toSummary(rec), segments: listSegments(id).map(toSegmentDto), progress });
});
