import { cookies } from "next/headers";
import { clientIp, handle, HttpError, json, requireUser } from "@/lib/server/api";
import { getDevice, toDeviceDto } from "@/lib/server/devices-repo";
import { getStorage } from "@/lib/server/storage";
import { getEnv } from "@/lib/server/env";
import { QUALITY_MODES } from "@/lib/shared/constants";
import { quotaInfo } from "@/lib/server/quota";
import { deleteAccount, LastAdminError } from "@/lib/server/account";
import { audit } from "@/lib/server/audit";
import { backupPermissions, SESSION_COOKIE } from "@/lib/server/auth";

/** GET /api/v1/me — who am I, which device, storage used/quota, server settings the app needs. */
export const GET = handle(async (req) => {
  const user = await requireUser(req);
  const dev = user.deviceId ? getDevice(user.deviceId) : null;
  const env = getEnv();
  return json({
    user: { id: user.id, username: user.username, role: user.role },
    device: dev ? toDeviceDto(dev) : null,
    storage: quotaInfo(user.id),
    /** Admin switches for this account (Admin › Tài khoản). */
    backup: backupPermissions(user.id),
    settings: {
      segmentIntervalSec: env.SEGMENT_INTERVAL_SEC,
      qualityModes: QUALITY_MODES,
      storageBackend: getStorage().kind,
    },
  });
});

/**
 * DELETE /api/v1/me — delete my account and all my videos, photos and thumbnails (Apple
 * Guideline 5.1.1(v)). Works with the app's bearer token or a web session (same-origin checked
 * by requireUser). Irreversible; the client confirms twice before calling it.
 */
export const DELETE = handle(async (req) => {
  const user = await requireUser(req);
  let result: { recordings: number; bytes: number };
  try {
    result = await deleteAccount(user.id);
  } catch (e) {
    if (e instanceof LastAdminError) {
      throw new HttpError(409, "LAST_ADMIN", "Đây là tài khoản quản trị cuối cùng nên không thể tự xoá. Hãy cấp quyền admin cho người khác trước.");
    }
    throw e;
  }
  // Username is not kept: the audit entry only records that an account was erased and how much.
  audit({ actorId: null, action: "account.delete", targetType: "user", targetId: user.id, metadata: result, ip: await clientIp() });
  if (user.via !== "bearer") (await cookies()).delete(SESSION_COOKIE);
  return json({ deleted: true });
});
