import "server-only";
import type Database from "better-sqlite3";
import { getDb } from "./db";

export interface AuditEntry {
  id: number;
  actorId: string | null;
  actorName: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
}

/** Append-only log of admin / destructive actions. Never stores secrets or URLs. */
export function audit(
  entry: { actorId: string | null; action: string; targetType: string; targetId?: string | null; metadata?: Record<string, unknown>; ip?: string | null },
  db: Database.Database = getDb(),
) {
  db.prepare("INSERT INTO audit_logs (actor_id, action, target_type, target_id, metadata, ip) VALUES (?, ?, ?, ?, ?, ?)").run(
    entry.actorId,
    entry.action,
    entry.targetType,
    entry.targetId ?? null,
    entry.metadata ? JSON.stringify(entry.metadata) : null,
    entry.ip ?? null,
  );
}

export function listAudit(limit = 100, db: Database.Database = getDb()): AuditEntry[] {
  const rows = db
    .prepare(
      "SELECT a.id, a.actor_id, u.username AS actor_name, a.action, a.target_type, a.target_id, a.metadata, a.ip, a.created_at FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT ?",
    )
    .all(Math.min(limit, 500)) as {
    id: number; actor_id: string | null; actor_name: string | null; action: string; target_type: string; target_id: string | null; metadata: string | null; ip: string | null; created_at: string;
  }[];
  return rows.map((r) => ({
    id: r.id,
    actorId: r.actor_id,
    actorName: r.actor_name,
    action: r.action,
    targetType: r.target_type,
    targetId: r.target_id,
    metadata: r.metadata ? (JSON.parse(r.metadata) as Record<string, unknown>) : null,
    ip: r.ip,
    createdAt: r.created_at,
  }));
}
