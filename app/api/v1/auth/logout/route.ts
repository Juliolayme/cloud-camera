import { revokeDeviceTokens } from "@/lib/server/auth";
import { handle, json, requireDeviceUser } from "@/lib/server/api";

/** POST /api/v1/auth/logout — revoke every token of this device. */
export const POST = handle(async (req) => {
  const user = await requireDeviceUser(req);
  revokeDeviceTokens(user.deviceId);
  return json({ ok: true });
});
