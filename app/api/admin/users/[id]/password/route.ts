import { z } from "zod";
import { clientIp, handle, HttpError, json, parseBody, requireAdmin, routeId } from "@/lib/server/api";
import { listUsers, revokeUserSessions, setUserPassword } from "@/lib/server/auth";
import { audit } from "@/lib/server/audit";
import { MAX_PASSWORD_LENGTH, passwordPolicyError } from "@/lib/shared/password-policy";

type Ctx = { params: Promise<{ id: string }> };
const Body = z.object({ password: z.string().min(1).max(MAX_PASSWORD_LENGTH) });

/**
 * POST /api/admin/users/:id/password — admin sets a new password for another account (guest
 * minimum 3, others 4). Signs that account out everywhere (web sessions + app refresh tokens).
 * The password is never logged or echoed back.
 */
export const POST = handle<Ctx>(async (req, ctx) => {
  const admin = await requireAdmin(req);
  const id = await routeId(ctx);
  const { password } = await parseBody(req, Body);
  if (id === admin.id) throw new HttpError(400, "SELF", "Đổi mật khẩu của chính bạn bằng CLI user:password");
  const target = listUsers().find((u) => u.id === id);
  if (!target) throw new HttpError(404, "NOT_FOUND", "User not found");
  const err = passwordPolicyError(password, target.role === "guest" ? "guest" : "user");
  if (err) throw new HttpError(400, "WEAK_PASSWORD", err);
  setUserPassword(target.username, password);
  revokeUserSessions(id);
  audit({ actorId: admin.id, action: "user.password", targetType: "user", targetId: id, metadata: { username: target.username }, ip: await clientIp() });
  return json({ ok: true });
});
