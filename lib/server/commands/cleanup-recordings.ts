import { getDb } from "../db";
import { getStorage } from "../storage";
import { listSegments } from "../segments-repo";
import { enqueueAssembly } from "../assembly/queue";

/**
 * cleanup:recordings [--stale-hours 6] [--dry-run]
 * Segment recordings whose device stopped sending heartbeats:
 *  - status recording/created, no heartbeat for N hours → `failed` (segments kept for 24 h so the app
 *    can still finish; objects of recordings failed > 24 h ago are deleted).
 *  - status finishing with init + ≥1 contiguous segment and no change for N hours → assemble partial.
 */
export async function cleanupRecordingsCommand(args: string[]): Promise<void> {
  const idx = args.indexOf("--stale-hours");
  const hours = idx >= 0 ? Number(args[idx + 1]) : 6;
  if (!Number.isFinite(hours) || hours < 0) throw new Error("--stale-hours must be a number");
  const dryRun = args.includes("--dry-run");
  const cutoff = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  const db = getDb();
  const storage = getStorage();

  const stale = db
    .prepare("SELECT id, status, heartbeat_at, updated_at FROM recordings WHERE mode = 'segments' AND status IN ('created','recording') AND COALESCE(heartbeat_at, updated_at) < ?")
    .all(cutoff) as { id: string; status: string; heartbeat_at: string | null; updated_at: string }[];
  for (const r of stale) {
    console.log(`${dryRun ? "[dry-run] " : ""}fail ${r.id} (${r.status}, last heartbeat ${r.heartbeat_at ?? r.updated_at})`);
    if (!dryRun) db.prepare("UPDATE recordings SET status='failed', error_message='no heartbeat; marked failed by cleanup', updated_at=? WHERE id=?").run(new Date().toISOString(), r.id);
  }

  // Library-file uploads send no heartbeat: stale = no chunk registered/verified (and no row update) since the cutoff.
  const staleFiles = db
    .prepare(
      `SELECT r.id FROM recordings r WHERE r.mode = 'file' AND r.status IN ('created','recording','finishing')
         AND MAX(r.updated_at, COALESCE((SELECT MAX(COALESCE(s.verified_at, s.created_at)) FROM recording_segments s WHERE s.recording_id = r.id), '')) < ?`,
    )
    .all(cutoff) as { id: string }[];
  for (const r of staleFiles) {
    console.log(`${dryRun ? "[dry-run] " : ""}fail file upload ${r.id} (no chunk activity)`);
    if (!dryRun) db.prepare("UPDATE recordings SET status='failed', error_message='upload abandoned; marked failed by cleanup', updated_at=? WHERE id=?").run(new Date().toISOString(), r.id);
  }

  const stuck = db
    .prepare("SELECT id FROM recordings WHERE mode = 'segments' AND status = 'finishing' AND updated_at < ?")
    .all(cutoff) as { id: string }[];
  for (const r of stuck) {
    console.log(`${dryRun ? "[dry-run] " : ""}assemble partial ${r.id}`);
    if (!dryRun) enqueueAssembly(r.id, true);
  }

  const old = db
    .prepare("SELECT id FROM recordings WHERE mode IN ('segments','file') AND status IN ('failed','aborted') AND updated_at < ?")
    .all(new Date(Date.now() - 24 * 3600 * 1000).toISOString()) as { id: string }[];
  let purged = 0;
  for (const r of old) {
    for (const s of listSegments(r.id)) {
      if (s.status === "purged") continue;
      console.log(`${dryRun ? "[dry-run] " : ""}delete ${s.object_key}`);
      if (dryRun) continue;
      await storage.deleteObject(s.object_key).catch(() => undefined);
      db.prepare("UPDATE recording_segments SET status='purged' WHERE recording_id=? AND seq=?").run(r.id, s.seq);
      purged += 1;
    }
  }
  console.log(`failed ${stale.length + staleFiles.length}, partial-assembled ${stuck.length}, purged objects ${purged}`);
  // Let the in-process assembly queue drain before the CLI exits.
  if (!dryRun && stuck.length > 0) await new Promise((r) => setTimeout(r, 60_000));
}
