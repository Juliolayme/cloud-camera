import { getStorage } from "../storage";
import { getDb } from "../db";

/**
 * cleanup:multipart [--older-than-hours 24] [--dry-run]
 * Aborts stale in-progress multipart uploads (local: uploads/<id> dirs; s3: AbortMultipartUpload)
 * and marks matching DB rows aborted. Storage is the source of truth.
 */
export async function cleanupMultipartCommand(args: string[]): Promise<void> {
  const idx = args.indexOf("--older-than-hours");
  const hours = idx >= 0 ? Number(args[idx + 1]) : 24;
  if (!Number.isFinite(hours) || hours < 0) throw new Error("--older-than-hours must be a number");
  const dryRun = args.includes("--dry-run");
  const cutoff = Date.now() - hours * 3600 * 1000;

  const db = getDb();
  const storage = getStorage();
  const uploads = await storage.listMultipartUploads("recordings/");
  console.log(`${uploads.length} in-progress multipart uploads (${storage.kind})`);
  let aborted = 0;
  for (const u of uploads) {
    const age = u.initiated ? u.initiated.getTime() : 0;
    if (age > cutoff) continue;
    const row = db.prepare("SELECT id, status FROM recordings WHERE upload_id = ?").get(u.uploadId) as { id: string; status: string } | undefined;
    console.log(`${dryRun ? "[dry-run] " : ""}abort ${u.key} (initiated ${u.initiated?.toISOString() ?? "?"}, db=${row?.status ?? "none"})`);
    if (dryRun) continue;
    await storage.abortMultipartUpload(u.key, u.uploadId);
    if (row) {
      db.prepare("UPDATE recordings SET status='aborted', error_message='aborted by cleanup', updated_at=? WHERE id=?").run(new Date().toISOString(), row.id);
    }
    aborted += 1;
  }
  console.log(`aborted ${aborted}`);
}
