import { z } from "zod";
import { clientIp, handle, HttpError, json, parseBody, requireAdmin, routeId } from "@/lib/server/api";
import { getDevice, revokeDevice, toDeviceDto, unrevokeDevice } from "@/lib/server/devices-repo";
import { revokeDeviceTokens } from "@/lib/server/auth";
import { audit } from "@/lib/server/audit";

type Ctx = { params: Promise<{ id: string }> };
const Body = z.object({ revoked: z.boolean() });

/**
 * PATCH /api/admin/devices/:id — revoke (kills every access/refresh token of that device; the app
 * drops to the login screen on its next request) or re-enable a device.
 */
export const PATCH = handle<Ctx>(async (req, ctx) => {
  const admin = await requireAdmin(req);
  const id = await routeId(ctx);
  const { revoked } = await parseBody(req, Body);
  const dev = getDevice(id);
  if (!dev) throw new HttpError(404, "NOT_FOUND", "Device not found");
  if (revoked) {
    revokeDevice(id);
    revokeDeviceTokens(id);
  } else {
    unrevokeDevice(id);
  }
  audit({ actorId: admin.id, action: revoked ? "device.revoke" : "device.unrevoke", targetType: "device", targetId: id, metadata: { ownerId: dev.user_id, model: dev.model }, ip: await clientIp() });
  return json({ device: toDeviceDto(getDevice(id)!) });
});
