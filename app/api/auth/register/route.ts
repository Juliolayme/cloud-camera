import { z } from "zod";
import { cookies } from "next/headers";
import { createSession, sessionCookieOptions, assertSameOrigin } from "@/lib/server/auth";
import { clientIp, handle, HttpError, json, parseBody } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { registerAccount, SignupFields } from "@/lib/server/signup";

const Body = z.object(SignupFields);

/** POST /api/auth/register — public sign-up from the web; signs the new user in (cookie session). */
export const POST = handle(async (req) => {
  if (!(await assertSameOrigin())) throw new HttpError(403, "BAD_ORIGIN", "Cross-origin request rejected");
  const ip = await clientIp();
  const { username, password } = await parseBody(req, Body);
  const user = await registerAccount(ip, username, password);
  audit({ actorId: user.id, action: "auth.register", targetType: "user", targetId: user.id, metadata: { via: "web" }, ip });
  const { token, expiresAt } = createSession(user.id, req.headers.get("user-agent"));
  const jar = await cookies();
  jar.set({ ...sessionCookieOptions(expiresAt), value: token });
  return json({ user: { id: user.id, username: user.username, role: user.role } }, { status: 201 });
});
