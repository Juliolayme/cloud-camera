import { z } from "zod";
import { cookies } from "next/headers";
import { authenticate, createSession, sessionCookieOptions, assertSameOrigin } from "@/lib/server/auth";
import { clientIp, enforceRateLimit, handle, HttpError, json, parseBody } from "@/lib/server/api";
import { RATE_POLICIES } from "@/lib/server/rate-limit";
import { MAX_PASSWORD_LENGTH } from "@/lib/shared/password-policy";

const Body = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
});

export const POST = handle(async (req) => {
  if (!(await assertSameOrigin())) throw new HttpError(403, "BAD_ORIGIN", "Cross-origin request rejected");
  await enforceRateLimit("login", await clientIp(), RATE_POLICIES.login);
  const { username, password } = await parseBody(req, Body);
  const user = authenticate(username, password);
  if (!user) throw new HttpError(401, "BAD_CREDENTIALS", "Invalid username or password");
  const { token, expiresAt } = createSession(user.id, req.headers.get("user-agent"));
  const jar = await cookies();
  jar.set({ ...sessionCookieOptions(expiresAt), value: token });
  return json({ user });
});
