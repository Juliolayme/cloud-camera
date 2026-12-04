import fs from "node:fs";
import { Readable } from "node:stream";
import { canAccessRecording, handle, HttpError, json, requireUser, routeId } from "@/lib/server/api";
import { getRecording } from "@/lib/server/recordings-repo";
import { getStorage } from "@/lib/server/storage";
import { contentDisposition, extensionForMime, safeFileName } from "@/lib/server/storage/keys";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/recordings/:id/download
 * s3 backend: short-lived presigned GET (JSON, or 302 with ?redirect=1). Bucket stays private.
 * local backend: streams the file from disk with HTTP Range support (so Safari can play/scrub it).
 */
export const GET = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getRecording(id);
  if (!rec || !canAccessRecording(user, rec)) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (!["completed", "validating", "validated"].includes(rec.status)) {
    throw new HttpError(409, "BAD_STATE", `Recording is ${rec.status}; no finished object to download`);
  }
  const filename = rec.mode === "file" && rec.original_name ? safeFileName(rec.original_name) : `recording-${rec.id}.${extensionForMime(rec.mime_type ?? "")}`;
  const storage = getStorage();
  const redirect = new URL(req.url).searchParams.get("redirect") === "1";

  const localPath = storage.localPath(rec.object_key);
  if (localPath) {
    const st = await fs.promises.stat(localPath).catch(() => null);
    if (!st) throw new HttpError(404, "NOT_FOUND", "File missing on disk");
    const contentType = (rec.mime_type ?? "application/octet-stream").split(";")[0];
    const headers: Record<string, string> = {
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
      "Content-Disposition": contentDisposition(redirect ? "inline" : "attachment", filename),
      "Cache-Control": "private, no-store",
    };
    const range = req.headers.get("range");
    const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
    if (m && (m[1] || m[2])) {
      const start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2]));
      const end = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
      if (start > end || start >= st.size) {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${st.size}` } });
      }
      headers["Content-Range"] = `bytes ${start}-${end}/${st.size}`;
      headers["Content-Length"] = String(end - start + 1);
      const stream = Readable.toWeb(fs.createReadStream(localPath, { start, end })) as ReadableStream;
      return new Response(stream, { status: 206, headers });
    }
    headers["Content-Length"] = String(st.size);
    const stream = Readable.toWeb(fs.createReadStream(localPath)) as ReadableStream;
    return new Response(stream, { status: 200, headers });
  }

  const dl = await storage.downloadUrl(rec.object_key, filename);
  if (!dl) throw new HttpError(500, "NO_DOWNLOAD", "Backend cannot provide a download URL");
  if (redirect) return Response.redirect(dl.url, 302);
  return json({ url: dl.url, expiresAt: dl.expiresAt.toISOString() });
});
