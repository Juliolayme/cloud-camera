import "server-only";
import { HttpError } from "./api";
import { backupPermissions } from "./auth";

/** Throws 403 when the admin switched this kind of backup off for the account (Admin › Tài khoản). */
export function assertBackupAllowed(userId: string, source: "manual" | "auto"): void {
  const p = backupPermissions(userId);
  if (source === "manual" && !p.manual) throw new HttpError(403, "BACKUP_DISABLED", "Quản trị viên đã tắt tải lên thủ công cho tài khoản này.");
  if (source === "auto" && !p.auto) throw new HttpError(403, "AUTO_BACKUP_DISABLED", "Quản trị viên đã tắt sao lưu tự động cho tài khoản này.");
}
