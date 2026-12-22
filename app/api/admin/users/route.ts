import { z } from "zod";
import { clientIp, handle, HttpError, json, parseBody, requireAdmin } from "@/lib/server/api";
import { createUser, listUsers } from "@/lib/server/auth";
import { audit } from "@/lib/server/audit";
import { usageByUser } from "@/lib/server/recordings-repo";
import { quotaBytesFor } from "@/lib/server/quota";
import { MAX_PASSWORD_LENGTH, passwordPolicyError, usernamePolicyError } from "@/lib/shared/password-policy";

/** GET /api/admin/users — users with recording count / stored bytes. */
export const GET = handle(async (req) => {
  await requireAdmin(req);
  const usage = usageByUser();
  const users = listUsers().map((u) => {
    const x = usage.get(u.id);
    return { ...u, recordings: x?.recordings ?? 0, bytes: x?.bytes ?? 0, lastRecordingAt: x?.lastRecordingAt ?? null, quotaBytes: quotaBytesFor(u.id) };
  });
  return json({ users });
});

const CreateBody = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
  role: z.enum(["guest", "user"]).default("guest"),
});

/**
 * POST /api/admin/users — create a login from the dashboard (guest or staff; never admin — promote
 * afterwards if needed). Guest passwords may be 3 characters, staff 4 (lib/shared/password-policy).
 * The password is hashed immediately and never logged or echoed back.
 */
export const POST = handle(async (req) => {
  const admin = await requireAdmin(req);
  const body = await parseBody(req, CreateBody);
  const nameError = usernamePolicyError(body.username);
  if (nameError) throw new HttpError(400, "BAD_USERNAME", nameError);
  const pwError = passwordPolicyError(body.password, body.role);
  if (pwError) throw new HttpError(400, "WEAK_PASSWORD", pwError);
  if (listUsers().some((u) => u.username.toLowerCase() === body.username.toLowerCase())) {
    throw new HttpError(409, "USERNAME_TAKEN", `Tên "${body.username}" đã tồn tại`);
  }
  const user = createUser(body.username, body.password, body.role);
  audit({ actorId: admin.id, action: "user.create", targetType: "user", targetId: user.id, metadata: { username: user.username, role: user.role }, ip: await clientIp() });
  return json({ user: listUsers().find((u) => u.id === user.id) }, { status: 201 });
});
