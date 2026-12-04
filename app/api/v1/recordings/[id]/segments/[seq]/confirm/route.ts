import { z } from "zod";
import { handle, HttpError, json, parseBody, requireDeviceUser, routeId } from "@/lib/server/api";
import { getRecording } from "@/lib/server/recordings-repo";
import { getSegment, markSegmentFailed, markSegmentVerified, readyToAssemble, segmentProgress, toSegmentDto } from "@/lib/server/segments-repo";
import { getStorage } from "@/lib/server/storage";
import { enqueueAssembly } from "@/lib/server/assembly/queue";
import { SEGMENT_MAX_COUNT } from "@/lib/shared/constants";

type Ctx = { params: Promise<{ id: string; seq: string }> };
const Body = z.object({ etag: z.string().max(200).optional() });

/**
 * POST /api/v1/recordings/:id/segments/:seq/confirm — after the PUT succeeded, the server HEADs the
 * object and compares its size with the declared size before marking it verified. Only then may the
 * app delete its local copy. If the recording is `finishing` and this was the last missing segment,
 * assembly is queued.
 */
export const POST = handle<Ctx>(async (req, ctx) => {
  const user = await requireDeviceUser(req);
  const id = await routeId(ctx);
  const seqRaw = Number((await ctx.params).seq);
  if (!Number.isInteger(seqRaw) || seqRaw < 0 || seqRaw > SEGMENT_MAX_COUNT) throw new HttpError(400, "BAD_SEQ", "Invalid segment number");
  const body = await parseBody(req, Body);
  const rec = getRecording(id);
  if (!rec || rec.user_id !== user.id || rec.device_id !== user.deviceId) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  const seg = getSegment(id, seqRaw);
  if (!seg) throw new HttpError(404, "SEGMENT_NOT_REGISTERED", "Register the segment first");
  if (seg.status !== "verified" && seg.status !== "purged") {
    let head: { size: number | null; etag: string | null };
    try {
      head = await getStorage().headObject(seg.object_key);
    } catch {
      markSegmentFailed(id, seqRaw, "object not found after upload");
      throw new HttpError(409, "NOT_UPLOADED", "Object not found in storage; upload it again");
    }
    if (head.size !== seg.declared_size) {
      markSegmentFailed(id, seqRaw, `size ${head.size} != declared ${seg.declared_size}`);
      throw new HttpError(409, "SIZE_MISMATCH", `Stored object is ${head.size} B, declared ${seg.declared_size} B; upload it again`);
    }
    markSegmentVerified(id, seqRaw, head.size, head.etag ?? body.etag ?? null);
  }
  const verified = getSegment(id, seqRaw)!;
  if (rec.status === "finishing" && rec.segment_count !== null) {
    const p = segmentProgress(id, rec.segment_count);
    if (readyToAssemble(rec.mode, p, rec.segment_count)) enqueueAssembly(id);
  }
  return json({ segment: toSegmentDto(verified) });
});
