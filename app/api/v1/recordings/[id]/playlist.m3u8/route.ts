import { canAccessRecording, handle, HttpError, requireUser, routeId } from "@/lib/server/api";
import { getRecording } from "@/lib/server/recordings-repo";
import { listSegments, segmentProgress } from "@/lib/server/segments-repo";
import { getStorage } from "@/lib/server/storage";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/v1/recordings/:id/playlist.m3u8 — HLS (fMP4/CMAF) playlist of the verified contiguous
 * segments. While the recording is live the playlist has no ENDLIST and players poll it. Segment
 * URIs are same-origin streams (local) or short-lived presigned URLs (s3). Safari/AVPlayer play it
 * natively; other browsers use hls.js.
 */
export const GET = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getRecording(id);
  if (!rec || !canAccessRecording(user, rec) || rec.mode !== "segments") throw new HttpError(404, "NOT_FOUND", "Recording not found");
  const p = segmentProgress(id, rec.segment_count);
  if (!p.initVerified || p.contiguous < 1) throw new HttpError(404, "NO_SEGMENTS", "No playable segments yet");
  const segs = listSegments(id).filter((s) => s.seq <= p.contiguous && s.status === "verified");
  const storage = getStorage();
  const uri = async (key: string, seq: number) => {
    if (storage.localPath(key)) return `/api/v1/recordings/${id}/segments/${seq}/blob`;
    const u = await storage.objectGetUrl(key);
    return u?.url ?? `/api/v1/recordings/${id}/segments/${seq}/blob`;
  };
  const target = Math.max(1, rec.segment_interval_sec ?? 20);
  const lines = ["#EXTM3U", "#EXT-X-VERSION:7", `#EXT-X-TARGETDURATION:${target}`, "#EXT-X-MEDIA-SEQUENCE:1", "#EXT-X-PLAYLIST-TYPE:EVENT"];
  const init = segs.find((s) => s.seq === 0)!;
  lines.push(`#EXT-X-MAP:URI="${await uri(init.object_key, 0)}"`);
  for (const s of segs.filter((x) => x.seq > 0)) {
    const dur = Math.max(0.1, (s.duration_ms ?? target * 1000) / 1000);
    lines.push(`#EXTINF:${dur.toFixed(3)},`, await uri(s.object_key, s.seq));
  }
  const live = ["created", "recording"].includes(rec.status);
  if (!live) lines.push("#EXT-X-ENDLIST");
  return new Response(lines.join("\n") + "\n", {
    status: 200,
    headers: { "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "no-store" },
  });
});
