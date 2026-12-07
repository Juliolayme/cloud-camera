import "server-only";
import { z } from "zod";
import { createUser, listUsers } from "./auth";
import { enforceRateLimit, HttpError } from "./api";
import { getEnv } from "./env";
import { MAX_PASSWORD_LENGTH, passwordPolicyError, usernamePolicyError } from "../shared/password-policy";

export const SignupFields = {
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
};

/**
 * Public sign-up shared by the app (/api/v1/auth/register) and the web (/api/auth/register).
 * Always creates a plain "user" (never admin/guest) flagged self_registered, so the
 * SELF_SIGNUP_QUOTA_GB storage quota applies. Rate limited per IP; can be closed with
 * REGISTRATION_ENABLED=false. Case-insensitive duplicate names are refused.
 */
export async function registerAccount(ip: string, username: string, password: string) {
  const env = getEnv();
  if (!env.REGISTRATION_ENABLED) {
    throw new HttpError(403, "REGISTRATION_CLOSED", "Đăng ký tài khoản mới đang tạm đóng. / Sign-up is currently closed.");
  }
  await enforceRateLimit("signup", ip, { limit: env.SIGNUP_PER_IP_PER_HOUR, windowMs: 60 * 60_000 });
  const nameError = usernamePolicyError(username);
  if (nameError) throw new HttpError(400, "BAD_USERNAME", nameError);
  const pwError = passwordPolicyError(password, "user");
  if (pwError) throw new HttpError(400, "WEAK_PASSWORD", pwError);
  const taken = () => new HttpError(409, "USERNAME_TAKEN", `Tên "${username}" đã có người dùng, hãy chọn tên khác. / Username taken.`);
  if (listUsers().some((u) => u.username.toLowerCase() === username.toLowerCase())) throw taken();
  try {
    return createUser(username, password, "user", undefined, { selfRegistered: true });
  } catch (e) {
    if (e instanceof Error && /UNIQUE/i.test(e.message)) throw taken();
    throw e;
  }
}
