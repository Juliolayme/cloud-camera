import { getDb } from "../lib/server/db";

const db = getDb();
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as { name: string }[];
console.log("Schema applied. Tables:", tables.map((t) => t.name).join(", "));
