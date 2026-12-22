import { z } from "zod";
import { clientIp, handle, HttpError, json, parseBody, requireAdmin, routeId } from "@/lib/server/api";
import { listUsers, setBackupPermissions, setUserDisabled, setUserQuotaMb, setUserRole } from "@/lib/server/auth";
import { audit } from "@/lib/server/audit";

type Ctx = { params: Promise<{ id: string }> };
const Body = z.object({
  disabled: z.boolean().optional(),
  role: z.enum(["user", "admin", "guest"]).optional(),
  manualBackup: z.boolean().optional(),
  autoBackup: z.boolean().optional(),
  // Storage quota in MB: null = role default, 0 = unlimited, N = N MB.
  quotaMb: z.number().int().min(0).max(1024 * 1024).nullable().optional(),
});

/**
 * PATCH /api/admin/users/:id — enable/disable a login, change its role (not on yourself), or switch the account's
 * manual upload / auto backup on or off (allowed on yourself too).
 */
export const PATCH = handle<Ctx>(async (req, ctx) => {
  const admin = await requireAdmin(req);
  const id = await routeId(ctx);
  const body = await parseBody(req, Body);
  if (id === admin.id && (body.disabled !== undefined || body.role !== undefined)) throw new HttpError(400, "SELF", "Cannot change your own account here");
  const target = listUsers().find((u) => u.id === id);
  if (!target) throw new HttpError(404, "NOT_FOUND", "User not found");
  const ip = await clientIp();
  if (body.disabled !== undefined) {
    setUserDisabled(id, body.disabled);
    audit({ actorId: admin.id, action: body.disabled ? "user.disable" : "user.enable", targetType: "user", targetId: id, metadata: { username: target.username }, ip });
  }
  if (body.role !== undefined) {
    setUserRole(id, body.role);
    audit({ actorId: admin.id, action: "user.role", targetType: "user", targetId: id, metadata: { username: target.username, role: body.role }, ip });
  }
  if (body.quotaMb !== undefined) {
    setUserQuotaMb(id, body.quotaMb);
    audit({ actorId: admin.id, action: "user.quota", targetType: "user", targetId: id, metadata: { username: target.username, quotaMb: body.quotaMb }, ip });
  }
  if (body.manualBackup !== undefined || body.autoBackup !== undefined) {
    setBackupPermissions(id, { manual: body.manualBackup, auto: body.autoBackup });
    audit({
      actorId: admin.id, action: "user.backup", targetType: "user", targetId: id,
      metadata: { username: target.username, manualBackup: body.manualBackup, autoBackup: body.autoBackup }, ip,
    });
  }
  const user = listUsers().find((u) => u.id === id);
  return json({ user });
});
