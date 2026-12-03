import { handle, json, requireAdmin } from "@/lib/server/api";
import { listAudit } from "@/lib/server/audit";

/** GET /api/admin/audit — latest admin / destructive actions. */
export const GET = handle(async (req) => {
  await requireAdmin(req);
  return json({ entries: listAudit(200) });
});
