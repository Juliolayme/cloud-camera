import { handle, HttpError, json, parseBody, requireDeviceUser } from "@/lib/server/api";
import { upsertDevice, toDeviceDto } from "@/lib/server/devices-repo";
import { DeviceInfo } from "@/lib/server/v1";

/** POST /api/v1/devices/register — refresh model/OS/app version (also done at login). */
export const POST = handle(async (req) => {
  const user = await requireDeviceUser(req);
  const d = await parseBody(req, DeviceInfo);
  if (d.deviceId !== user.deviceId) throw new HttpError(403, "DEVICE_MISMATCH", "Token belongs to another device");
  const dev = upsertDevice(user.id, { id: d.deviceId, model: d.model, osVersion: d.osVersion, appVersion: d.appVersion, name: d.name });
  if (!dev) throw new HttpError(409, "DEVICE_OWNED", "This device id is registered to another account");
  return json({ device: toDeviceDto(dev) });
});
