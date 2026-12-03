import { z } from "zod";
import { clientIp, handle, HttpError, json, parseBody, requireUser } from "@/lib/server/api";
import { getDevice, revokeDevice, toDeviceDto } from "@/lib/server/devices-repo";
import { revokeDeviceTokens } from "@/lib/server/auth";
import { audit } from "@/lib/server/audit";

const Body = z.object({ deviceId: z.string().uuid() });

/** POST /api/v1/devices/revoke — a user revokes one of their own devices (admins: any). */
export const POST = handle(async (req) => {
  const user = await requireUser(req);
  const { deviceId } = await parseBody(req, Body);
  const dev = getDevice(deviceId);
  if (!dev || (dev.user_id !== user.id && user.role !== "admin")) throw new HttpError(404, "NOT_FOUND", "Device not found");
  revokeDevice(deviceId);
  revokeDeviceTokens(deviceId);
  audit({ actorId: user.id, action: "device.revoke", targetType: "device", targetId: deviceId, metadata: { ownerId: dev.user_id }, ip: await clientIp() });
  return json({ device: toDeviceDto(getDevice(deviceId)!) });
});
