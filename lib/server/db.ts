import "server-only";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { getEnv } from "./env";

/**
 * SQLite via better-sqlite3. Single-process deployments (Docker/VPS).
 * For multi-instance deployments swap this module for Postgres; the repositories
 * only use plain SQL so the port is mechanical.
 */

export const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'user',
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  disabled_at   TEXT
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at  TEXT NOT NULL,
  user_agent  TEXT
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);

CREATE TABLE IF NOT EXISTS recordings (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id),
  object_key         TEXT NOT NULL UNIQUE,
  upload_id          TEXT,
  status             TEXT NOT NULL,
  mime_type          TEXT,
  width              INTEGER,
  height             INTEGER,
  target_fps         REAL,
  actual_track_fps   REAL,
  verified_avg_fps   REAL,
  bitrate            INTEGER,
  duration           REAL,
  file_size          INTEGER,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at       TEXT,
  validation_status  TEXT,
  validation_report  TEXT,
  client_info        TEXT,
  error_message      TEXT,
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_recordings_user ON recordings(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_recordings_status ON recordings(status);

CREATE TABLE IF NOT EXISTS recording_parts (
  recording_id TEXT NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  part_number  INTEGER NOT NULL,
  etag         TEXT NOT NULL,
  size         INTEGER NOT NULL,
  uploaded_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (recording_id, part_number)
);

CREATE TABLE IF NOT EXISTS devices (
  id            TEXT PRIMARY KEY,              -- app-generated opaque UUID (Keychain), never a hardware id
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  model         TEXT,
  os_version    TEXT,
  app_version   TEXT,
  name          TEXT,
  registered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at  TEXT,
  revoked_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_id);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id   TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  family      TEXT NOT NULL,                   -- rotation chain; reuse of a revoked token revokes the family
  token_hash  TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT,
  replaced_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_refresh_family ON refresh_tokens(family);

CREATE TABLE IF NOT EXISTS recording_segments (
  recording_id  TEXT NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  seq           INTEGER NOT NULL,              -- 0 = init segment, 1..n = media
  kind          TEXT NOT NULL,                 -- init | media
  object_key    TEXT NOT NULL,
  status        TEXT NOT NULL,                 -- expected | uploaded | verified | failed
  declared_size INTEGER NOT NULL,
  size          INTEGER,
  duration_ms   INTEGER,
  pts_start_ms  INTEGER,
  pts_end_ms    INTEGER,
  sha256        TEXT,
  etag          TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  uploaded_at   TEXT,
  verified_at   TEXT,
  error         TEXT,
  PRIMARY KEY (recording_id, seq)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id     TEXT,
  action       TEXT NOT NULL,
  target_type  TEXT NOT NULL,
  target_id    TEXT,
  metadata     TEXT,
  ip           TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
`;

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (db) return db;
  const env = getEnv();
  const file = path.resolve(env.DATABASE_PATH);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new Database(file);
  db.exec(SCHEMA_SQL);
  applyColumnMigrations(db);
  return db;
}

/** For tests: open an isolated in-memory DB with the schema applied. */
export function openMemoryDb(): Database.Database {
  const mem = new Database(":memory:");
  mem.exec(SCHEMA_SQL);
  applyColumnMigrations(mem);
  return mem;
}

/**
 * Additive column migrations for databases created by earlier versions.
 * Each entry is applied only when the column is missing (SQLite has no ADD COLUMN IF NOT EXISTS).
 */
const COLUMN_MIGRATIONS: { table: string; column: string; ddl: string }[] = [
  { table: "auth_sessions", column: "device_id", ddl: "TEXT" },
  { table: "recordings", column: "mode", ddl: "TEXT NOT NULL DEFAULT 'multipart'" }, // multipart (web) | segments (iOS)
  { table: "recordings", column: "device_id", ddl: "TEXT" },
  { table: "recordings", column: "segment_interval_sec", ddl: "INTEGER" },
  { table: "recordings", column: "segment_count", ddl: "INTEGER" }, // declared by the app at finish
  { table: "recordings", column: "started_at", ddl: "TEXT" },
  { table: "recordings", column: "ended_at", ddl: "TEXT" },
  { table: "recordings", column: "heartbeat_at", ddl: "TEXT" },
  { table: "recordings", column: "live_stats", ddl: "TEXT" },
  { table: "recordings", column: "partial", ddl: "INTEGER NOT NULL DEFAULT 0" },
  { table: "recordings", column: "original_name", ddl: "TEXT" }, // mode 'file'
  { table: "recordings", column: "declared_size", ddl: "INTEGER" }, // mode 'file': size the app announced
  { table: "users", column: "self_registered", ddl: "INTEGER NOT NULL DEFAULT 0" }, // 1 = public sign-up (quota SELF_SIGNUP_QUOTA_GB)
  { table: "users", column: "manual_backup", ddl: "INTEGER NOT NULL DEFAULT 1" }, // admin switch: may upload picked files
  { table: "users", column: "auto_backup", ddl: "INTEGER NOT NULL DEFAULT 1" }, // admin switch: may use the app's Auto backup
  { table: "users", column: "quota_mb", ddl: "INTEGER" }, // admin override: NULL = role default, 0 = unlimited, N = N MB
];

export function applyColumnMigrations(database: Database.Database): string[] {
  const applied: string[] = [];
  for (const m of COLUMN_MIGRATIONS) {
    const cols = database.prepare(`PRAGMA table_info(${m.table})`).all() as { name: string }[];
    if (cols.some((c) => c.name === m.column)) continue;
    database.exec(`ALTER TABLE ${m.table} ADD COLUMN ${m.column} ${m.ddl}`);
    applied.push(`${m.table}.${m.column}`);
  }
  return applied;
}

export function nowIso(): string {
  return new Date().toISOString();
}
