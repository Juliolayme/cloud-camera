import { canAccessRecording, handle, HttpError, json, requireUser, routeId } from "@/lib/server/api";
import { getRecording } from "@/lib/server/recordings-repo";
import { segmentProgress } from "@/lib/server/segments-repo";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/v1/recordings/:id/playback — how to play this recording right now.
 *  - mp4: final file exists (completed/validating/validated) → /api/recordings/:id/download?redirect=1
 *  - hls:  segment recording still in progress or not assembled yet → playlist of verified segments
 *  - none: nothing playable yet
 */
export const GET = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getRecording(id);
  if (!rec || !canAccessRecording(user, rec)) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (["completed", "validating", "validated"].includes(rec.status)) {
    // Library files keep their own format (HEIC, MOV, JPG…); "file" tells the client to download, not play.
    const type = rec.mode === "file" && !(rec.mime_type ?? "").startsWith("video/") ? "file" : "mp4";
    return json({ type, url: `/api/recordings/${id}/download?redirect=1`, live: false });
  }
  if (rec.mode === "segments") {
    const p = segmentProgress(id, rec.segment_count);
    if (p.initVerified && p.contiguous >= 1) {
      return json({ type: "hls", url: `/api/v1/recordings/${id}/playlist.m3u8`, live: ["created", "recording"].includes(rec.status), segments: p.contiguous, durationMs: p.durationMs });
    }
  }
  return json({ type: "none", live: ["created", "recording"].includes(rec.status) });
});
