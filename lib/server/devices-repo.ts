import "server-only";
import type Database from "better-sqlite3";
import { getDb, nowIso } from "./db";

export interface DeviceRecord {
  id: string;
  user_id: string;
  model: string | null;
  os_version: string | null;
  app_version: string | null;
  name: string | null;
  registered_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

export interface DeviceInput {
  id: string;
  model?: string;
  osVersion?: string;
  appVersion?: string;
  name?: string;
}

/**
 * Register or refresh a device for a user. A device id belongs to exactly one user: presenting a
 * known id with another user's credentials is rejected (returns null) rather than silently re-bound.
 */
export function upsertDevice(userId: string, d: DeviceInput, db: Database.Database = getDb()): DeviceRecord | null {
  const existing = db.prepare("SELECT * FROM devices WHERE id = ?").get(d.id) as DeviceRecord | undefined;
  if (existing && existing.user_id !== userId) return null;
  if (existing) {
    db.prepare(
      "UPDATE devices SET model = COALESCE(?, model), os_version = COALESCE(?, os_version), app_version = COALESCE(?, app_version), name = COALESCE(?, name), last_seen_at = ? WHERE id = ?",
    ).run(d.model ?? null, d.osVersion ?? null, d.appVersion ?? null, d.name ?? null, nowIso(), d.id);
  } else {
    db.prepare("INSERT INTO devices (id, user_id, model, os_version, app_version, name, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      d.id, userId, d.model ?? null, d.osVersion ?? null, d.appVersion ?? null, d.name ?? null, nowIso(),
    );
  }
  return getDevice(d.id, db);
}

export function getDevice(id: string, db: Database.Database = getDb()): DeviceRecord | null {
  return (db.prepare("SELECT * FROM devices WHERE id = ?").get(id) as DeviceRecord | undefined) ?? null;
}

export function touchDevice(id: string, db: Database.Database = getDb()) {
  db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").run(nowIso(), id);
}

export function revokeDevice(id: string, db: Database.Database = getDb()) {
  db.prepare("UPDATE devices SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?").run(nowIso(), id);
}

export function unrevokeDevice(id: string, db: Database.Database = getDb()) {
  db.prepare("UPDATE devices SET revoked_at = NULL WHERE id = ?").run(id);
}

export function listDevices(userId?: string, db: Database.Database = getDb()): (DeviceRecord & { username: string })[] {
  const sql = "SELECT d.*, u.username FROM devices d JOIN users u ON u.id = d.user_id" + (userId ? " WHERE d.user_id = ?" : "") + " ORDER BY d.last_seen_at DESC";
  return (userId ? db.prepare(sql).all(userId) : db.prepare(sql).all()) as (DeviceRecord & { username: string })[];
}

export function toDeviceDto(d: DeviceRecord & { username?: string }) {
  return {
    id: d.id,
    userId: d.user_id,
    username: d.username ?? null,
    model: d.model,
    osVersion: d.os_version,
    appVersion: d.app_version,
    name: d.name,
    registeredAt: d.registered_at,
    lastSeenAt: d.last_seen_at,
    revoked: d.revoked_at !== null,
  };
}
