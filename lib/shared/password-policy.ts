/**
 * Password + username policy for logins (single source of truth for CLI, admin API and docs).
 * Decisions (project owner): staff/admin accounts need at least 4 characters (2026-12-04); guest
 * accounts created from the admin dashboard may use 3 characters (2026-12-07). No complexity rules.
 * Brute force is mitigated by the login rate limit and scrypt hashing, not by complexity.
 * Max length guards scrypt cost.
 */
export type AccountRole = "user" | "admin" | "guest";

export const MIN_PASSWORD_LENGTH = 4;
export const MIN_GUEST_PASSWORD_LENGTH = 3;
export const MAX_PASSWORD_LENGTH = 256;

/** 3–64 chars, letters/digits/._-, must start with a letter or digit. */
export const USERNAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,63}$/;

export function minPasswordLength(role: AccountRole = "user"): number {
  return role === "guest" ? MIN_GUEST_PASSWORD_LENGTH : MIN_PASSWORD_LENGTH;
}

/** Returns null when the password is acceptable for `role`, otherwise a bilingual error message. */
export function passwordPolicyError(password: string, role: AccountRole = "user"): string | null {
  const min = minPasswordLength(role);
  if (password.length < min) {
    return `Password must be at least ${min} characters (mật khẩu tối thiểu ${min} ký tự)`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password must be at most ${MAX_PASSWORD_LENGTH} characters (mật khẩu tối đa ${MAX_PASSWORD_LENGTH} ký tự)`;
  }
  return null;
}

export function usernamePolicyError(username: string): string | null {
  return USERNAME_RE.test(username)
    ? null
    : "Tên đăng nhập 3–64 ký tự, chỉ chữ/số/._-, bắt đầu bằng chữ hoặc số (no accents or spaces)";
}
