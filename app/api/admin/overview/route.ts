import { handle, json, requireAdmin } from "@/lib/server/api";
import { listUsers } from "@/lib/server/auth";
import { totals } from "@/lib/server/recordings-repo";
import { getStorage } from "@/lib/server/storage";

/** GET /api/admin/overview — counts for the dashboard header. */
export const GET = handle(async (req) => {
  await requireAdmin(req);
  const users = listUsers();
  const t = totals();
  return json({
    users: users.length,
    disabledUsers: users.filter((u) => u.disabled).length,
    recordings: t.recordings,
    activeRecordings: t.active,
    storedBytes: t.bytes,
    storage: await getStorage().status(),
  });
});
