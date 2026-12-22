import "server-only";
import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { getDb, nowIso } from "./db";
import type {
  LiveStats,
  RecordingStatus,
  RecordingSummary,
  UploadedPart,
  ValidationReport,
  ValidationStatus,
} from "../shared/types";
import { segmentProgress } from "./segments-repo";

interface RecordingRow {
  id: string;
  user_id: string;
  object_key: string;
  upload_id: string | null;
  status: RecordingStatus;
  mime_type: string | null;
  width: number | null;
  height: number | null;
  target_fps: number | null;
  actual_track_fps: number | null;
  verified_avg_fps: number | null;
  bitrate: number | null;
  duration: number | null;
  file_size: number | null;
  created_at: string;
  completed_at: string | null;
  validation_status: ValidationStatus | null;
  validation_report: string | null;
  client_info: string | null;
  error_message: string | null;
  updated_at: string;
  mode: "multipart" | "segments" | "file";
  device_id: string | null;
  segment_interval_sec: number | null;
  segment_count: number | null;
  started_at: string | null;
  ended_at: string | null;
  heartbeat_at: string | null;
  live_stats: string | null;
  partial: number;
  original_name: string | null;
  declared_size: number | null;
}

export interface RecordingRecord extends Omit<RecordingRow, "validation_report" | "client_info" | "live_stats"> {
  validation_report: ValidationReport | null;
  client_info: Record<string, unknown> | null;
  live_stats: LiveStats | null;
}

function parseRow(row: RecordingRow): RecordingRecord {
  return {
    ...row,
    validation_report: row.validation_report ? (JSON.parse(row.validation_report) as ValidationReport) : null,
    client_info: row.client_info ? (JSON.parse(row.client_info) as Record<string, unknown>) : null,
    live_stats: row.live_stats ? (JSON.parse(row.live_stats) as LiveStats) : null,
  };
}

/** (segments mode) Create the row for a native-app recording. object_key points at the future final.mp4. */
export function insertSegmentRecording(
  input: {
    id: string;
    userId: string;
    deviceId: string;
    objectKey: string;
    width?: number;
    height?: number;
    targetFps?: number;
    bitrate?: number;
    segmentIntervalSec: number;
    clientInfo?: Record<string, unknown>;
  },
  db: Database.Database = getDb(),
): RecordingRecord {
  db.prepare(
    `INSERT INTO recordings (id, user_id, object_key, status, mime_type, width, height, target_fps, bitrate, client_info, mode, device_id, segment_interval_sec)
     VALUES (?, ?, ?, 'created', 'video/mp4', ?, ?, ?, ?, ?, 'segments', ?, ?)`,
  ).run(
    input.id, input.userId, input.objectKey, input.width ?? null, input.height ?? null, input.targetFps ?? null, input.bitrate ?? null,
    input.clientInfo ? JSON.stringify(input.clientInfo) : null, input.deviceId, input.segmentIntervalSec,
  );
  return getRecording(input.id, db)!;
}

/** (file mode) A photo/video from the phone's library, uploaded as byte chunks and joined as-is. */
export function insertFileRecording(
  input: { id: string; userId: string; deviceId: string | null; objectKey: string; mimeType: string; originalName: string; size: number; clientInfo?: Record<string, unknown> },
  db: Database.Database = getDb(),
): RecordingRecord {
  db.prepare(
    `INSERT INTO recordings (id, user_id, object_key, status, mime_type, client_info, mode, device_id, segment_interval_sec, original_name, declared_size)
     VALUES (?, ?, ?, 'created', ?, ?, 'file', ?, 0, ?, ?)`,
  ).run(
    input.id, input.userId, input.objectKey, input.mimeType, input.clientInfo ? JSON.stringify(input.clientInfo) : null,
    input.deviceId, input.originalName, input.size,
  );
  return getRecording(input.id, db)!;
}

export function markRecordingStarted(id: string, db: Database.Database = getDb()) {
  db.prepare("UPDATE recordings SET status = 'recording', started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ? AND status = 'created'").run(nowIso(), nowIso(), id);
}

export function setHeartbeat(id: string, stats: LiveStats, extra: { actualTrackFps?: number | null } = {}, db: Database.Database = getDb()) {
  db.prepare("UPDATE recordings SET heartbeat_at = ?, live_stats = ?, actual_track_fps = COALESCE(?, actual_track_fps), updated_at = ? WHERE id = ?").run(
    nowIso(), JSON.stringify(stats), extra.actualTrackFps ?? null, nowIso(), id,
  );
}

export function markFinishing(id: string, segmentCount: number, durationMs: number | null, db: Database.Database = getDb()) {
  db.prepare(
    "UPDATE recordings SET status = 'finishing', segment_count = ?, duration = COALESCE(?, duration), ended_at = COALESCE(ended_at, ?), updated_at = ? WHERE id = ?",
  ).run(segmentCount, durationMs != null ? durationMs / 1000 : null, nowIso(), nowIso(), id);
}

export function markAssembled(id: string, input: { fileSize: number; duration: number | null; partial: boolean }, db: Database.Database = getDb()) {
  db.prepare(
    "UPDATE recordings SET status = 'completed', file_size = ?, duration = COALESCE(?, duration), partial = ?, completed_at = ?, updated_at = ? WHERE id = ?",
  ).run(input.fileSize, input.duration, input.partial ? 1 : 0, nowIso(), nowIso(), id);
}

/** Recordings whose device stopped sending heartbeats (admin "stale" detection; cleanup may fail them). */
export function listLiveRecordings(db: Database.Database = getDb()): RecordingRecord[] {
  const rows = db.prepare("SELECT * FROM recordings WHERE mode = 'segments' AND status IN ('created','recording','finishing','assembling') ORDER BY heartbeat_at DESC").all() as RecordingRow[];
  return rows.map(parseRow);
}

export function newRecordingId(): string {
  return crypto.randomUUID();
}

export function insertRecording(
  input: {
    id: string;
    userId: string;
    objectKey: string;
    mimeType: string;
    width?: number;
    height?: number;
    targetFps?: number;
    actualTrackFps?: number;
    bitrate?: number;
    clientInfo?: Record<string, unknown>;
  },
  db: Database.Database = getDb(),
): RecordingRecord {
  db.prepare(
    `INSERT INTO recordings (id, user_id, object_key, status, mime_type, width, height, target_fps, actual_track_fps, bitrate, client_info)
     VALUES (?, ?, ?, 'created', ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.id,
    input.userId,
    input.objectKey,
    input.mimeType,
    input.width ?? null,
    input.height ?? null,
    input.targetFps ?? null,
    input.actualTrackFps ?? null,
    input.bitrate ?? null,
    input.clientInfo ? JSON.stringify(input.clientInfo) : null,
  );
  return getRecording(input.id, db)!;
}

export function getRecording(id: string, db: Database.Database = getDb()): RecordingRecord | null {
  const row = db.prepare("SELECT * FROM recordings WHERE id = ?").get(id) as RecordingRow | undefined;
  return row ? parseRow(row) : null;
}

/** Ownership-checked lookup: returns null if the recording does not belong to the user. */
export function getOwnedRecording(id: string, userId: string, db: Database.Database = getDb()): RecordingRecord | null {
  const row = db.prepare("SELECT * FROM recordings WHERE id = ? AND user_id = ?").get(id, userId) as
    | RecordingRow
    | undefined;
  return row ? parseRow(row) : null;
}

export function listRecordingsForUser(userId: string, limit = 50, db: Database.Database = getDb()): RecordingRecord[] {
  const rows = db
    .prepare("SELECT * FROM recordings WHERE user_id = ? ORDER BY created_at DESC LIMIT ?")
    .all(userId, limit) as RecordingRow[];
  return rows.map(parseRow);
}

export interface AdminRecordingFilter {
  userId?: string;
  status?: RecordingStatus;
  limit?: number;
  offset?: number;
}

/** All recordings (admin), newest first, with the owner's username. */
export function listAllRecordings(
  f: AdminRecordingFilter = {},
  db: Database.Database = getDb(),
): (RecordingRecord & { username: string })[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (f.userId) {
    where.push("r.user_id = ?");
    args.push(f.userId);
  }
  if (f.status) {
    where.push("r.status = ?");
    args.push(f.status);
  }
  const sql =
    "SELECT r.*, u.username FROM recordings r JOIN users u ON u.id = r.user_id" +
    (where.length ? ` WHERE ${where.join(" AND ")}` : "") +
    " ORDER BY r.created_at DESC LIMIT ? OFFSET ?";
  args.push(Math.min(Math.max(f.limit ?? 100, 1), 500), Math.max(f.offset ?? 0, 0));
  const rows = db.prepare(sql).all(...args) as (RecordingRow & { username: string })[];
  return rows.map((r) => ({ ...parseRow(r), username: r.username }));
}

export interface UserUsage {
  userId: string;
  recordings: number;
  bytes: number;
  lastRecordingAt: string | null;
}

/** Per-user recording count / stored bytes (finished files only), for the admin overview. */
export function usageByUser(db: Database.Database = getDb()): Map<string, UserUsage> {
  const rows = db
    .prepare(
      "SELECT user_id, COUNT(*) AS n, COALESCE(SUM(file_size), 0) AS bytes, MAX(created_at) AS last FROM recordings GROUP BY user_id",
    )
    .all() as { user_id: string; n: number; bytes: number; last: string | null }[];
  return new Map(rows.map((r) => [r.user_id, { userId: r.user_id, recordings: r.n, bytes: r.bytes, lastRecordingAt: r.last }]));
}

export function totals(db: Database.Database = getDb()): { recordings: number; bytes: number; active: number } {
  const r = db
    .prepare(
      "SELECT COUNT(*) AS n, COALESCE(SUM(file_size), 0) AS bytes, SUM(CASE WHEN status IN ('created','uploading','completing','recording','finishing','assembling') THEN 1 ELSE 0 END) AS active FROM recordings",
    )
    .get() as { n: number; bytes: number; active: number | null };
  return { recordings: r.n, bytes: r.bytes, active: r.active ?? 0 };
}

/** Remove the DB row (parts cascade). The caller deletes the object / aborts the upload first. */
export function deleteRecordingRow(id: string, db: Database.Database = getDb()) {
  db.prepare("DELETE FROM recordings WHERE id = ?").run(id);
}

export function countActiveRecordings(userId: string, db: Database.Database = getDb()): number {
  const r = db
    .prepare(
      "SELECT COUNT(*) AS n FROM recordings WHERE user_id = ? AND mode != 'file' AND status IN ('created','uploading','completing','recording','finishing','assembling')",
    )
    .get(userId) as { n: number };
  return r.n;
}

export function listRecordingsByStatus(status: RecordingStatus, db: Database.Database = getDb()): RecordingRecord[] {
  const rows = db.prepare("SELECT * FROM recordings WHERE status = ?").all(status) as RecordingRow[];
  return rows.map(parseRow);
}

export function setUploadId(id: string, uploadId: string, db: Database.Database = getDb()) {
  db.prepare("UPDATE recordings SET upload_id = ?, status = 'uploading', updated_at = ? WHERE id = ?").run(
    uploadId,
    nowIso(),
    id,
  );
}

export function setStatus(
  id: string,
  status: RecordingStatus,
  extra: { errorMessage?: string | null } = {},
  db: Database.Database = getDb(),
) {
  db.prepare("UPDATE recordings SET status = ?, error_message = COALESCE(?, error_message), updated_at = ? WHERE id = ?").run(
    status,
    extra.errorMessage ?? null,
    nowIso(),
    id,
  );
}

export function markCompleted(
  id: string,
  input: { fileSize: number | null; duration: number | null; clientInfo?: Record<string, unknown> },
  db: Database.Database = getDb(),
) {
  const existing = getRecording(id, db);
  const mergedInfo = { ...(existing?.client_info ?? {}), ...(input.clientInfo ?? {}) };
  db.prepare(
    `UPDATE recordings SET status = 'completed', file_size = ?, duration = COALESCE(?, duration),
       completed_at = ?, client_info = ?, updated_at = ? WHERE id = ?`,
  ).run(input.fileSize, input.duration, nowIso(), JSON.stringify(mergedInfo), nowIso(), id);
}

export function saveValidation(
  id: string,
  report: ValidationReport,
  db: Database.Database = getDb(),
) {
  db.prepare(
    `UPDATE recordings SET status = 'validated', validation_status = ?, validation_report = ?,
       verified_avg_fps = ?, width = COALESCE(?, width), height = COALESCE(?, height),
       bitrate = COALESCE(?, bitrate), duration = COALESCE(?, duration), file_size = COALESCE(?, file_size),
       updated_at = ? WHERE id = ?`,
  ).run(
    report.verdict,
    JSON.stringify(report),
    report.video?.measuredFps ?? report.video?.avgFrameRate ?? null,
    report.video?.width ?? null,
    report.video?.height ?? null,
    report.video?.bitrate ?? report.overallBitrate ?? null,
    report.durationSeconds ?? null,
    report.fileSizeBytes ?? null,
    nowIso(),
    id,
  );
}

/* ---------- parts ---------- */

export function upsertPart(recordingId: string, part: UploadedPart, db: Database.Database = getDb()) {
  db.prepare(
    `INSERT INTO recording_parts (recording_id, part_number, etag, size) VALUES (?, ?, ?, ?)
     ON CONFLICT(recording_id, part_number) DO UPDATE SET etag = excluded.etag, size = excluded.size, uploaded_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run(recordingId, part.partNumber, part.etag, part.size);
}

export function getParts(recordingId: string, db: Database.Database = getDb()): UploadedPart[] {
  const rows = db
    .prepare("SELECT part_number, etag, size FROM recording_parts WHERE recording_id = ? ORDER BY part_number")
    .all(recordingId) as { part_number: number; etag: string; size: number }[];
  return rows.map((r) => ({ partNumber: r.part_number, etag: r.etag, size: r.size }));
}

export function sumPartBytes(recordingId: string, db: Database.Database = getDb()): { parts: number; bytes: number } {
  const r = db
    .prepare("SELECT COUNT(*) AS parts, COALESCE(SUM(size),0) AS bytes FROM recording_parts WHERE recording_id = ?")
    .get(recordingId) as { parts: number; bytes: number };
  return r;
}

export function replaceParts(recordingId: string, parts: UploadedPart[], db: Database.Database = getDb()) {
  const tx = db.transaction(() => {
    db.prepare("DELETE FROM recording_parts WHERE recording_id = ?").run(recordingId);
    for (const p of parts) upsertPart(recordingId, p, db);
  });
  tx();
}

/* ---------- API shape ---------- */

export function toSummary(rec: RecordingRecord, db: Database.Database = getDb()): RecordingSummary {
  const usesSegments = rec.mode === "segments" || rec.mode === "file";
  const agg = usesSegments ? { parts: 0, bytes: 0 } : sumPartBytes(rec.id, db);
  const seg = usesSegments ? segmentProgress(rec.id, rec.segment_count, db) : { verified: 0, bytes: 0 };
  return {
    id: rec.id,
    status: rec.status,
    objectKey: rec.object_key,
    uploadId: rec.upload_id,
    mimeType: rec.mime_type,
    width: rec.width,
    height: rec.height,
    targetFps: rec.target_fps,
    actualTrackFps: rec.actual_track_fps,
    verifiedAvgFps: rec.verified_avg_fps,
    bitrate: rec.bitrate,
    duration: rec.duration,
    fileSize: rec.file_size,
    createdAt: rec.created_at,
    completedAt: rec.completed_at,
    validationStatus: rec.validation_status,
    validationReport: rec.validation_report,
    uploadedParts: usesSegments ? seg.verified : agg.parts,
    uploadedBytes: usesSegments ? seg.bytes : agg.bytes,
    errorMessage: rec.error_message,
    mode: rec.mode,
    deviceId: rec.device_id,
    segmentIntervalSec: rec.segment_interval_sec,
    segmentCount: rec.segment_count,
    segmentsVerified: seg.verified,
    heartbeatAt: rec.heartbeat_at,
    liveStats: rec.live_stats,
    startedAt: rec.started_at,
    endedAt: rec.ended_at,
    partial: rec.partial === 1,
    originalName: rec.original_name ?? null,
    backupSource: rec.mode === "file" ? (rec.client_info?.source === "auto" ? "auto" : "manual") : null,
  };
}
