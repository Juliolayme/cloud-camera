import fs from "node:fs";
import { Readable } from "node:stream";
import { canAccessRecording, enforceRateLimit, handle, HttpError, requireDeviceUser, requireUser, routeId } from "@/lib/server/api";
import { RATE_POLICIES } from "@/lib/server/rate-limit";
import { getRecording } from "@/lib/server/recordings-repo";
import { getSegment, markSegmentVerified } from "@/lib/server/segments-repo";
import { getLocalStorage, getStorage } from "@/lib/server/storage";
import { segmentContentType } from "@/lib/server/storage/keys";
import { SEGMENT_MAX_BYTES, SEGMENT_MAX_COUNT } from "@/lib/shared/constants";

type Ctx = { params: Promise<{ id: string; seq: string }> };

function parseSeq(raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > SEGMENT_MAX_COUNT) throw new HttpError(400, "BAD_SEQ", "Invalid segment number");
  return n;
}

/**
 * PUT /api/v1/recordings/:id/segments/:seq/blob — local backend only. Raw segment body streamed to
 * disk (never buffered); size must match the registered declared size. Marks the segment verified
 * directly (the server wrote and measured it), so the app's confirm call is a no-op for local.
 */
export const PUT = handle<Ctx>(async (req, ctx) => {
  const local = getLocalStorage();
  if (!local) throw new HttpError(404, "NOT_LOCAL", "Direct segment upload is only available with STORAGE_BACKEND=local");
  const user = await requireDeviceUser(req);
  const id = await routeId(ctx);
  const seq = parseSeq((await ctx.params).seq);
  await enforceRateLimit("segment-put", user.id, RATE_POLICIES.signPart);
  const rec = getRecording(id);
  if (!rec || rec.user_id !== user.id || rec.device_id !== user.deviceId) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (!["recording", "finishing"].includes(rec.status)) throw new HttpError(409, "BAD_STATE", `Recording is ${rec.status}`);
  const seg = getSegment(id, seq);
  if (!seg) throw new HttpError(404, "SEGMENT_NOT_REGISTERED", "Register the segment first");
  if (seg.status === "verified" || seg.status === "purged") return new Response(null, { status: 200, headers: { ETag: seg.etag ?? "", "Cache-Control": "no-store" } });
  const size = Number(req.headers.get("content-length") ?? "");
  if (!Number.isInteger(size) || size <= 0 || size > SEGMENT_MAX_BYTES) throw new HttpError(411, "LENGTH_REQUIRED", "Content-Length header with the segment size is required");
  if (size !== seg.declared_size) throw new HttpError(409, "SIZE_MISMATCH", `Registered ${seg.declared_size} B, body is ${size} B; re-register the segment`);
  if (!req.body) throw new HttpError(400, "NO_BODY", "Empty body");
  const body = Readable.fromWeb(req.body as import("node:stream/web").ReadableStream);
  const written = await local.writeObject(seg.object_key, body, size, segmentContentType(rec, seq));
  markSegmentVerified(id, seq, written.size, written.etag);
  return new Response(null, { status: 200, headers: { ETag: written.etag, "Cache-Control": "no-store" } });
});

/**
 * GET /api/v1/recordings/:id/segments/:seq/blob — stream a stored segment (HLS playback for the
 * admin/live monitor; owner or admin; local backend serves the file with Range, s3 redirects to a
 * short-lived presigned GET).
 */
export const GET = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const seq = parseSeq((await ctx.params).seq);
  const rec = getRecording(id);
  if (!rec || !canAccessRecording(user, rec)) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  const seg = getSegment(id, seq);
  if (!seg || seg.status !== "verified") throw new HttpError(404, "NOT_FOUND", "Segment not available");
  const storage = getStorage();
  const localPath = storage.localPath(seg.object_key);
  if (!localPath) {
    const u = await storage.objectGetUrl(seg.object_key);
    if (!u) throw new HttpError(500, "NO_URL", "Backend cannot provide a URL");
    return Response.redirect(u.url, 302);
  }
  const st = await fs.promises.stat(localPath).catch(() => null);
  if (!st) throw new HttpError(404, "NOT_FOUND", "Segment file missing");
  const headers: Record<string, string> = {
    "Content-Type": seq === 0 ? "video/mp4" : "video/iso.segment",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
  };
  const range = req.headers.get("range");
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
    if (start > end || start >= st.size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${st.size}` } });
    headers["Content-Range"] = `bytes ${start}-${end}/${st.size}`;
    headers["Content-Length"] = String(end - start + 1);
    return new Response(Readable.toWeb(fs.createReadStream(localPath, { start, end })) as ReadableStream, { status: 206, headers });
  }
  headers["Content-Length"] = String(st.size);
  return new Response(Readable.toWeb(fs.createReadStream(localPath)) as ReadableStream, { status: 200, headers });
});
