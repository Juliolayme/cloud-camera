import { handle, json, requireAdmin } from "@/lib/server/api";
import { listUsers } from "@/lib/server/auth";
import { usageByUser } from "@/lib/server/recordings-repo";

/** GET /api/admin/users — users with recording count / stored bytes. */
export const GET = handle(async (req) => {
  await requireAdmin(req);
  const usage = usageByUser();
  const users = listUsers().map((u) => {
    const x = usage.get(u.id);
    return { ...u, recordings: x?.recordings ?? 0, bytes: x?.bytes ?? 0, lastRecordingAt: x?.lastRecordingAt ?? null };
  });
  return json({ users });
});
