import { applyColumnMigrations, getDb } from "../db";

/** migrate — apply the SQLite schema and list tables. */
export async function migrateCommand(): Promise<void> {
  const db = getDb();
  const applied = applyColumnMigrations(db);
  if (applied.length) console.log("Added columns:", applied.join(", "));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as { name: string }[];
  console.log("Schema applied. Tables:", tables.map((t) => t.name).join(", "));
}
