import { handle, json, requireAdmin } from "@/lib/server/api";
import { listDevices, toDeviceDto } from "@/lib/server/devices-repo";

/** GET /api/admin/devices — every registered app device with its owner. */
export const GET = handle(async (req) => {
  await requireAdmin(req);
  return json({ devices: listDevices().map(toDeviceDto) });
});
