import { cookies } from "next/headers";
import { revokeSession, SESSION_COOKIE, assertSameOrigin } from "@/lib/server/auth";
import { handle, HttpError, json } from "@/lib/server/api";

export const POST = handle(async () => {
  if (!(await assertSameOrigin())) throw new HttpError(403, "BAD_ORIGIN", "Cross-origin request rejected");
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) revokeSession(token);
  jar.delete(SESSION_COOKIE);
  return json({ ok: true });
});
