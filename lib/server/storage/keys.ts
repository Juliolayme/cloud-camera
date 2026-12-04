/** Object key helpers shared by both backends (no Node-only imports). */

/** Object key layout: recordings/<userId>/<yyyy>/<mm>/<recordingId>.<ext> */
export function buildObjectKey(userId: string, recordingId: string, mimeType: string): string {
  const d = new Date();
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `recordings/${userId}/${yyyy}/${mm}/${recordingId}.${extensionForMime(mimeType)}`;
}

export function extensionForMime(mimeType: string): string {
  const base = mimeType.split(";")[0].trim().toLowerCase();
  if (base === "video/mp4") return "mp4";
  if (base === "video/webm") return "webm";
  if (base === "video/quicktime") return "mov";
  if (base === "video/x-matroska") return "mkv";
  return "bin";
}

/** Segment recordings: recordings/<userId>/<yyyy>/<mm>/<recordingId>/{init.mp4, seg-00001.m4s, final.mp4} */
export function buildRecordingPrefix(userId: string, recordingId: string): string {
  const d = new Date();
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `recordings/${userId}/${yyyy}/${mm}/${recordingId}`;
}

/** Derive the prefix from a recording's final object key (…/<id>/final.mp4). */
export function prefixFromFinalKey(objectKey: string): string {
  return objectKey.replace(/\/final\.mp4$/, "");
}

export function segmentKey(prefix: string, seq: number): string {
  return seq === 0 ? `${prefix}/init.mp4` : `${prefix}/seg-${String(seq).padStart(5, "0")}.m4s`;
}

/**
 * Library-file uploads: files/<userId>/<yyyy>/<mm>/<recordingId>/<safe name>, chunks next to it as
 * part-00001.bin … (deleted once the file is joined).
 */
export function buildFileKey(userId: string, recordingId: string, originalName: string): string {
  const d = new Date();
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `files/${userId}/${yyyy}/${mm}/${recordingId}/${safeFileName(originalName)}`;
}

/** Keep letters/digits/._- (Unicode letters allowed), no path separators, never empty, ≤ 120 chars. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base.normalize("NFC").replace(/[^\p{L}\p{N}._ -]/gu, "_").replace(/^[.\s]+/, "").trim();
  const clipped = cleaned.length > 120 ? cleaned.slice(cleaned.length - 120) : cleaned;
  return clipped || "file.bin";
}

/**
 * Content-Disposition safe for any file name: ASCII fallback plus RFC 5987 `filename*` (UTF-8), so names
 * like "Ảnh công trình.HEIC" survive (HTTP header values must be Latin-1).
 */
export function contentDisposition(kind: "inline" | "attachment", name: string): string {
  const ascii = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${kind}; filename="${ascii || "file"}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export function fileChunkKey(prefix: string, seq: number): string {
  return `${prefix}/part-${String(seq).padStart(5, "0")}.bin`;
}

/** Folder holding a recording's segments/chunks, for any mode that uses recording_segments. */
export function objectPrefix(rec: { mode: string; object_key: string }): string {
  return rec.mode === "file" ? rec.object_key.slice(0, rec.object_key.lastIndexOf("/")) : prefixFromFinalKey(rec.object_key);
}

/** Object key for segment/chunk `seq` of a recording. */
export function segmentObjectKey(rec: { mode: string; object_key: string }, seq: number): string {
  return rec.mode === "file" ? fileChunkKey(objectPrefix(rec), seq) : segmentKey(objectPrefix(rec), seq);
}

export function segmentContentType(rec: { mode: string }, seq: number): string {
  if (rec.mode === "file") return "application/octet-stream";
  return seq === 0 ? "video/mp4" : "video/iso.segment";
}

export function finalKey(prefix: string): string {
  return `${prefix}/final.mp4`;
}
