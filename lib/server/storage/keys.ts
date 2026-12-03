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

export function finalKey(prefix: string): string {
  return `${prefix}/final.mp4`;
}
