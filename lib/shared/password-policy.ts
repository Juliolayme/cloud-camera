/**
 * Password policy for staff logins (single source of truth for CLI, API and docs).
 * Decision (project owner, 2026-12-04): minimum 4 characters, no complexity requirement
 * (no upper/lower/digit/symbol rules). Brute force is mitigated by the login rate limit
 * and scrypt hashing, not by password complexity. Max length guards scrypt cost.
 */
export const MIN_PASSWORD_LENGTH = 4;
export const MAX_PASSWORD_LENGTH = 256;

/** Returns null when the password is acceptable, otherwise a bilingual error message. */
export function passwordPolicyError(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters (mật khẩu tối thiểu ${MIN_PASSWORD_LENGTH} ký tự)`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password must be at most ${MAX_PASSWORD_LENGTH} characters (mật khẩu tối đa ${MAX_PASSWORD_LENGTH} ký tự)`;
  }
  return null;
}
