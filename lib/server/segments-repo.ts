import "server-only";
import type Database from "better-sqlite3";
import { getDb, nowIso } from "./db";

export type SegmentStatus = "expected" | "uploaded" | "verified" | "failed" | "purged";

export interface SegmentRecord {
  recording_id: string;
  seq: number;
  kind: "init" | "media";
  object_key: string;
  status: SegmentStatus;
  declared_size: number;
  size: number | null;
  duration_ms: number | null;
  pts_start_ms: number | null;
  pts_end_ms: number | null;
  sha256: string | null;
  etag: string | null;
  created_at: string;
  uploaded_at: string | null;
  verified_at: string | null;
  error: string | null;
}

export function getSegment(recordingId: string, seq: number, db: Database.Database = getDb()): SegmentRecord | null {
  return (db.prepare("SELECT * FROM recording_segments WHERE recording_id = ? AND seq = ?").get(recordingId, seq) as SegmentRecord | undefined) ?? null;
}

export function listSegments(recordingId: string, db: Database.Database = getDb()): SegmentRecord[] {
  return db.prepare("SELECT * FROM recording_segments WHERE recording_id = ? ORDER BY seq").all(recordingId) as SegmentRecord[];
}

/** Insert or re-declare (a retried registration keeps the row but refreshes declared size/duration). */
export function upsertSegment(
  s: { recordingId: string; seq: number; kind: "init" | "media"; objectKey: string; declaredSize: number; durationMs?: number; ptsStartMs?: number; ptsEndMs?: number; sha256?: string },
  db: Database.Database = getDb(),
): SegmentRecord {
  db.prepare(
    `INSERT INTO recording_segments (recording_id, seq, kind, object_key, status, declared_size, duration_ms, pts_start_ms, pts_end_ms, sha256)
     VALUES (?, ?, ?, ?, 'expected', ?, ?, ?, ?, ?)
     ON CONFLICT(recording_id, seq) DO UPDATE SET
       declared_size = excluded.declared_size,
       duration_ms = COALESCE(excluded.duration_ms, duration_ms),
       pts_start_ms = COALESCE(excluded.pts_start_ms, pts_start_ms),
       pts_end_ms = COALESCE(excluded.pts_end_ms, pts_end_ms),
       sha256 = COALESCE(excluded.sha256, sha256),
       status = CASE WHEN status = 'verified' THEN 'verified' ELSE 'expected' END,
       error = NULL`,
  ).run(s.recordingId, s.seq, s.kind, s.objectKey, s.declaredSize, s.durationMs ?? null, s.ptsStartMs ?? null, s.ptsEndMs ?? null, s.sha256 ?? null);
  return getSegment(s.recordingId, s.seq, db)!;
}

export function markSegmentVerified(recordingId: string, seq: number, size: number, etag: string | null, db: Database.Database = getDb()) {
  db.prepare(
    "UPDATE recording_segments SET status = 'verified', size = ?, etag = ?, uploaded_at = COALESCE(uploaded_at, ?), verified_at = ?, error = NULL WHERE recording_id = ? AND seq = ?",
  ).run(size, etag, nowIso(), nowIso(), recordingId, seq);
}

/** Object deleted after the assembled MP4 was validated; the row stays for history. */
export function markSegmentPurged(recordingId: string, seq: number, db: Database.Database = getDb()) {
  db.prepare("UPDATE recording_segments SET status = 'purged' WHERE recording_id = ? AND seq = ?").run(recordingId, seq);
}

export function markSegmentFailed(recordingId: string, seq: number, error: string, db: Database.Database = getDb()) {
  db.prepare("UPDATE recording_segments SET status = 'failed', error = ? WHERE recording_id = ? AND seq = ?").run(error.slice(0, 300), recordingId, seq);
}

export interface SegmentProgress {
  verified: number; // media segments verified
  initVerified: boolean;
  bytes: number;
  durationMs: number;
  /** Highest seq N such that 1..N are all verified. */
  contiguous: number;
  maxSeq: number;
  missing: number[];
}

export function segmentProgress(recordingId: string, declaredCount: number | null, db: Database.Database = getDb()): SegmentProgress {
  const rows = listSegments(recordingId, db);
  const init = rows.find((r) => r.seq === 0);
  const media = rows.filter((r) => r.seq > 0);
  const isOk = (r: SegmentRecord) => r.status === "verified" || r.status === "purged";
  const verified = new Set(media.filter(isOk).map((r) => r.seq));
  let contiguous = 0;
  while (verified.has(contiguous + 1)) contiguous++;
  const maxSeq = media.reduce((m, r) => Math.max(m, r.seq), 0);
  const upto = declaredCount ?? maxSeq;
  const missing: number[] = [];
  for (let i = 1; i <= upto; i++) if (!verified.has(i)) missing.push(i);
  return {
    verified: verified.size,
    initVerified: init ? isOk(init) : false,
    bytes: rows.filter(isOk).reduce((n, r) => n + (r.size ?? 0), 0),
    durationMs: media.filter(isOk).reduce((n, r) => n + (r.duration_ms ?? 0), 0),
    contiguous,
    maxSeq,
    missing,
  };
}

/**
 * Every declared piece is verified, so the server can build the final object.
 * Recordings need the init segment too; library files ("file" mode) are plain byte chunks 1…n.
 */
export function readyToAssemble(mode: string, p: SegmentProgress, declaredCount: number): boolean {
  return (mode === "file" || p.initVerified) && p.contiguous >= declaredCount;
}

export function toSegmentDto(s: SegmentRecord) {
  return {
    seq: s.seq,
    kind: s.kind,
    status: s.status,
    declaredSize: s.declared_size,
    size: s.size,
    durationMs: s.duration_ms,
    ptsStartMs: s.pts_start_ms,
    ptsEndMs: s.pts_end_ms,
    etag: s.etag,
    uploadedAt: s.uploaded_at,
    verifiedAt: s.verified_at,
    error: s.error,
  };
}
