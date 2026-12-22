import "server-only";
import type Database from "better-sqlite3";
import { getDb } from "./db";
import { getEnv } from "./env";
import { HttpError } from "./api";

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;
/** A recording already in progress may run this far past the quota so it is not cut mid-way. */
export const QUOTA_GRACE_BYTES = 512 * 1024 * 1024;

export interface QuotaInfo {
  usedBytes: number;
  /** null = unlimited */
  quotaBytes: number | null;
}

/**
 * Bytes a user occupies on the server: finished files plus everything uploaded (or announced and
 * pending) for unfinished recordings. Purged segments are excluded (already counted in file_size).
 */
export function usedBytes(userId: string, db: Database.Database = getDb()): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(
         CASE WHEN r.file_size IS NOT NULL THEN r.file_size
         WHEN r.mode = 'file' THEN COALESCE(r.declared_size, 0)
         ELSE COALESCE((SELECT SUM(COALESCE(s.size, s.declared_size)) FROM recording_segments s
                        WHERE s.recording_id = r.id AND s.status != 'purged'), 0)
            + COALESCE((SELECT SUM(p.size) FROM recording_parts p WHERE p.recording_id = r.id), 0)
         END), 0) AS used
       FROM recordings r WHERE r.user_id = ?`,
    )
    .get(userId) as { used: number };
  return row.used;
}

export function quotaBytesFor(userId: string, db: Database.Database = getDb()): number | null {
  const u = db.prepare("SELECT role, self_registered, quota_mb FROM users WHERE id = ?").get(userId) as
    | { role: string; self_registered: number; quota_mb: number | null }
    | undefined;
  if (!u || u.role === "admin") return null; // admins are never limited
  // Per-account override set by an admin wins: 0 = unlimited, >0 = that many MB.
  if (u.quota_mb !== null && u.quota_mb !== undefined) return u.quota_mb > 0 ? u.quota_mb * MB : null;
  const env = getEnv();
  const gb = u.self_registered ? env.SELF_SIGNUP_QUOTA_GB : env.USER_QUOTA_GB;
  return gb > 0 ? Math.round(gb * GB) : null;
}

export function quotaInfo(userId: string, db: Database.Database = getDb()): QuotaInfo {
  return { usedBytes: usedBytes(userId, db), quotaBytes: quotaBytesFor(userId, db) };
}

function fmt(bytes: number): string {
  return bytes >= GB ? `${(bytes / GB).toFixed(2)} GB` : `${Math.max(0, Math.round(bytes / (1024 * 1024)))} MB`;
}

/**
 * Throws 413 QUOTA_EXCEEDED when storing `addBytes` more would exceed the user's quota.
 * `grace` lets a recording that is already running finish its current stretch.
 * The message is shown as-is by the iOS app and the web UI.
 */
export function assertQuota(userId: string, addBytes: number, opts: { grace?: boolean } = {}, db: Database.Database = getDb()): void {
  const quota = quotaBytesFor(userId, db);
  if (quota === null) return;
  const used = usedBytes(userId, db);
  const limit = quota + (opts.grace ? QUOTA_GRACE_BYTES : 0);
  if (used + addBytes > limit || (addBytes === 0 && used >= quota)) {
    throw new HttpError(
      413,
      "QUOTA_EXCEEDED",
      `Đã dùng hết dung lượng lưu trữ (${fmt(used)} / ${fmt(quota)}). Xoá bớt video trong Thư viện để quay hoặc tải lên tiếp. / Storage quota reached.`,
      { usedBytes: used, quotaBytes: quota },
    );
  }
}
