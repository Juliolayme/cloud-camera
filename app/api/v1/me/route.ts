import { handle, json, requireUser } from "@/lib/server/api";
import { getDevice, toDeviceDto } from "@/lib/server/devices-repo";
import { getStorage } from "@/lib/server/storage";
import { getEnv } from "@/lib/server/env";
import { QUALITY_MODES } from "@/lib/shared/constants";

/** GET /api/v1/me — who am I, which device, server settings the app needs. */
export const GET = handle(async (req) => {
  const user = await requireUser(req);
  const dev = user.deviceId ? getDevice(user.deviceId) : null;
  const env = getEnv();
  return json({
    user: { id: user.id, username: user.username, role: user.role },
    device: dev ? toDeviceDto(dev) : null,
    settings: {
      segmentIntervalSec: env.SEGMENT_INTERVAL_SEC,
      qualityModes: QUALITY_MODES,
      storageBackend: getStorage().kind,
    },
  });
});
