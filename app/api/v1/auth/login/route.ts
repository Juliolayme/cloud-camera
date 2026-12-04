import { z } from "zod";
import { authenticate, issueAppTokens } from "@/lib/server/auth";
import { clientIp, enforceRateLimit, handle, HttpError, json, parseBody } from "@/lib/server/api";
import { RATE_POLICIES } from "@/lib/server/rate-limit";
import { upsertDevice, toDeviceDto } from "@/lib/server/devices-repo";
import { audit } from "@/lib/server/audit";
import { DeviceInfo, tokensDto } from "@/lib/server/v1";
import { MAX_PASSWORD_LENGTH } from "@/lib/shared/password-policy";

const Body = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
  device: DeviceInfo,
});

/**
 * POST /api/v1/auth/login — native app. Registers/refreshes the device and returns
 * access (1 h) + refresh (30 d) tokens bound to it. Rate limited per IP and per username.
 */
export const POST = handle(async (req) => {
  const ip = await clientIp();
  await enforceRateLimit("login", ip, RATE_POLICIES.login);
  const { username, password, device } = await parseBody(req, Body);
  await enforceRateLimit("login-user", username.toLowerCase(), RATE_POLICIES.login);
  const user = authenticate(username, password);
  if (!user) throw new HttpError(401, "BAD_CREDENTIALS", "Invalid username or password");
  const dev = upsertDevice(user.id, { id: device.deviceId, model: device.model, osVersion: device.osVersion, appVersion: device.appVersion, name: device.name });
  if (!dev) throw new HttpError(409, "DEVICE_OWNED", "This device id is registered to another account");
  if (dev.revoked_at) throw new HttpError(403, "DEVICE_REVOKED", "This device was revoked by an administrator");
  const tokens = issueAppTokens(user.id, dev.id, req.headers.get("user-agent"));
  audit({ actorId: user.id, action: "auth.app_login", targetType: "device", targetId: dev.id, metadata: { model: dev.model }, ip });
  return json({ user: { id: user.id, username: user.username, role: user.role }, device: toDeviceDto(dev), tokens: tokensDto(tokens) });
});
