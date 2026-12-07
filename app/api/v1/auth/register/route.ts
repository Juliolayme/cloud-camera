import { z } from "zod";
import { issueAppTokens } from "@/lib/server/auth";
import { clientIp, handle, HttpError, json, parseBody } from "@/lib/server/api";
import { upsertDevice, toDeviceDto } from "@/lib/server/devices-repo";
import { audit } from "@/lib/server/audit";
import { DeviceInfo, tokensDto } from "@/lib/server/v1";
import { registerAccount, SignupFields } from "@/lib/server/signup";

const Body = z.object({ ...SignupFields, device: DeviceInfo });

/**
 * POST /api/v1/auth/register — public sign-up from the iOS app. Creates a plain user, registers
 * the device and returns tokens exactly like /api/v1/auth/login, so the app is signed in at once.
 */
export const POST = handle(async (req) => {
  const ip = await clientIp();
  const { username, password, device } = await parseBody(req, Body);
  const user = await registerAccount(ip, username, password);
  audit({ actorId: user.id, action: "auth.register", targetType: "user", targetId: user.id, metadata: { via: "app" }, ip });
  const dev = upsertDevice(user.id, { id: device.deviceId, model: device.model, osVersion: device.osVersion, appVersion: device.appVersion, name: device.name });
  if (!dev) throw new HttpError(403, "DEVICE_REVOKED", "This device was revoked by an administrator");
  const tokens = issueAppTokens(user.id, dev.id, req.headers.get("user-agent"));
  return json({ user: { id: user.id, username: user.username, role: user.role }, device: toDeviceDto(dev), tokens: tokensDto(tokens) }, { status: 201 });
});
