import "server-only";
import fs from "node:fs";
import path from "node:path";
import { getDb } from "./db";
import { getStorage } from "./storage";
import { deleteRecordingRow, getRecording, type RecordingRecord } from "./recordings-repo";
import { listSegments } from "./segments-repo";
import { removeThumbnail } from "./thumbnails";

/**
 * Remove one recording everywhere: abort an unfinished multipart upload, delete segment/chunk
 * objects and the final object, the cached thumbnail, then the row (parts/segments cascade).
 */
export async function purgeRecording(rec: RecordingRecord): Promise<void> {
  const storage = getStorage();
  if (rec.upload_id && ["created", "uploading", "completing"].includes(rec.status)) {
    await storage.abortMultipartUpload(rec.object_key, rec.upload_id).catch(() => undefined);
  }
  if (rec.mode === "segments" || rec.mode === "file") {
    for (const s of listSegments(rec.id)) await storage.deleteObject(s.object_key).catch(() => undefined);
  }
  await storage.deleteObject(rec.object_key).catch(() => undefined);
  removeThumbnail(rec.id);
  // Local backend: drop the now-empty per-recording directory (segments live next to final.mp4).
  const local = storage.localPath(rec.object_key);
  if (local && (rec.mode === "segments" || rec.mode === "file")) {
    const dir = path.dirname(local);
    if (path.basename(dir) === rec.id) fs.rmSync(/* turbopackIgnore: true */ dir, { recursive: true, force: true });
  }
  deleteRecordingRow(rec.id);
}

export class LastAdminError extends Error {}

/**
 * Delete an account and everything it owns (Apple Guideline 5.1.1(v)): every recording and file
 * (objects, segments, thumbnails, rows), then the user row — devices, refresh tokens and web
 * sessions cascade. The last enabled admin cannot delete itself (the server would be unmanageable).
 */
export async function deleteAccount(userId: string): Promise<{ recordings: number; bytes: number }> {
  const db = getDb();
  const user = db.prepare("SELECT id, role FROM users WHERE id = ?").get(userId) as { id: string; role: string } | undefined;
  if (!user) return { recordings: 0, bytes: 0 };
  if (user.role === "admin") {
    const admins = (db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled_at IS NULL").get() as { n: number }).n;
    if (admins <= 1) throw new LastAdminError("Last admin");
  }
  // Lock the account first so nothing new arrives while files are being removed.
  db.prepare("UPDATE users SET disabled_at = COALESCE(disabled_at, ?) WHERE id = ?").run(new Date().toISOString(), userId);
  db.prepare("DELETE FROM refresh_tokens WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM auth_sessions WHERE user_id = ?").run(userId);
  const ids = (db.prepare("SELECT id FROM recordings WHERE user_id = ?").all(userId) as { id: string }[]).map((r) => r.id);
  let bytes = 0;
  for (const id of ids) {
    const r = getRecording(id);
    if (!r) continue;
    bytes += r.file_size ?? 0;
    await purgeRecording(r);
  }
  db.prepare("DELETE FROM users WHERE id = ?").run(userId);
  return { recordings: ids.length, bytes };
}
