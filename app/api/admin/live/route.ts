import { handle, json, requireAdmin } from "@/lib/server/api";
import { listLiveRecordings, toSummary } from "@/lib/server/recordings-repo";
import { listDevices, toDeviceDto } from "@/lib/server/devices-repo";

/** GET /api/admin/live — in-progress segment recordings with their last heartbeat, plus devices. */
export const GET = handle(async (req) => {
  await requireAdmin(req);
  const recs = listLiveRecordings();
  const users = new Map<string, string>();
  const devices = listDevices();
  for (const d of devices) users.set(d.user_id, d.username);
  const now = Date.now();
  return json({
    recordings: recs.map((r) => ({
      ...toSummary(r),
      username: users.get(r.user_id) ?? null,
      staleSec: r.heartbeat_at ? Math.round((now - new Date(r.heartbeat_at).getTime()) / 1000) : null,
    })),
    devices: devices.map(toDeviceDto),
  });
});
