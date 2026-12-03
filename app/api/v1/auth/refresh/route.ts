import { z } from "zod";
import { rotateRefreshToken } from "@/lib/server/auth";
import { clientIp, enforceRateLimit, handle, HttpError, json, parseBody } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { touchDevice } from "@/lib/server/devices-repo";
import { tokensDto } from "@/lib/server/v1";

const Body = z.object({ refreshToken: z.string().min(16).max(200) });

/** POST /api/v1/auth/refresh — rotate the refresh token; reuse of an old token revokes the family. */
export const POST = handle(async (req) => {
  const ip = await clientIp();
  await enforceRateLimit("refresh", ip, { limit: 60, windowMs: 10 * 60_000 });
  const { refreshToken } = await parseBody(req, Body);
  const r = rotateRefreshToken(refreshToken, req.headers.get("user-agent"));
  if (!r.ok) {
    if (r.reason === "reused") audit({ actorId: null, action: "auth.refresh_reuse", targetType: "token", metadata: {}, ip });
    throw new HttpError(401, `REFRESH_${r.reason.toUpperCase()}`, "Refresh token rejected; log in again");
  }
  touchDevice(r.deviceId);
  return json({ tokens: tokensDto(r.tokens) });
});
