import "server-only";
import crypto from "node:crypto";
import { cookies, headers } from "next/headers";
import type Database from "better-sqlite3";
import { getDb, nowIso } from "./db";
import { getEnv, isProduction } from "./env";
import type { AccountRole } from "../shared/password-policy";

/**
 * Real authentication without external providers:
 * - users table with scrypt password hashes (node:crypto, no extra dependency)
 * - opaque random session tokens stored hashed (SHA-256) in auth_sessions
 * - HttpOnly, Secure, SameSite=Strict cookie
 * Users are created by an operator (CLI / admin dashboard) or by public sign-up (POST /api/v1/auth/register).
 */

export const SESSION_COOKIE = "cc_session";
/** How often a web session's expiry is pushed forward (see userForToken). */
export const SESSION_SLIDE_EVERY_MS = 24 * 3600 * 1000;

export interface AuthUser {
  id: string;
  username: string;
  role: "user" | "admin";
  /** How this request authenticated. Bearer requests carry no cookie, so no CSRF/Origin check applies. */
  via?: "cookie" | "bearer";
  /** Device the bearer token belongs to (native app), null for cookie sessions. */
  deviceId?: string | null;
}

/* ---------- password hashing (scrypt) ---------- */

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4], "base64");
  const expected = Buffer.from(parts[5], "base64");
  const actual = crypto.scryptSync(password, salt, expected.length, { N, r, p });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/* ---------- session tokens ---------- */

function hashToken(token: string): string {
  const env = getEnv();
  return crypto.createHmac("sha256", env.SESSION_SECRET).update(token).digest("hex");
}

export function createUser(
  username: string,
  password: string,
  role: AccountRole = "user",
  database: Database.Database = getDb(),
  opts: { selfRegistered?: boolean } = {},
): { id: string; username: string; role: AccountRole } {
  const id = crypto.randomUUID();
  database
    .prepare("INSERT INTO users (id, username, password_hash, role, self_registered) VALUES (?, ?, ?, ?, ?)")
    .run(id, username, hashPassword(password), role, opts.selfRegistered ? 1 : 0);
  return { id, username, role };
}

export function setUserDisabled(userId: string, disabled: boolean, database: Database.Database = getDb()): void {
  database.prepare("UPDATE users SET disabled_at = ? WHERE id = ?").run(disabled ? new Date().toISOString() : null, userId);
  if (disabled) database.prepare("DELETE FROM auth_sessions WHERE user_id = ?").run(userId);
}

export function setUserRole(userId: string, role: AccountRole, database: Database.Database = getDb()): void {
  database.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, userId);
}

export function setUserPassword(username: string, password: string, database: Database.Database = getDb()): void {
  database.prepare("UPDATE users SET password_hash = ? WHERE username = ?").run(hashPassword(password), username);
}

/** End every web session and app refresh token of a user (after an admin password reset). */
export function revokeUserSessions(userId: string, database: Database.Database = getDb()): void {
  database.prepare("DELETE FROM auth_sessions WHERE user_id = ?").run(userId);
  database.prepare("DELETE FROM refresh_tokens WHERE user_id = ?").run(userId);
}

export function listUsers(database: Database.Database = getDb()): {
  id: string; username: string; role: string; disabled: boolean; createdAt: string; selfRegistered: boolean; manualBackup: boolean; autoBackup: boolean; quotaMb: number | null;
}[] {
  const rows = database.prepare("SELECT id, username, role, disabled_at, created_at, self_registered, manual_backup, auto_backup, quota_mb FROM users ORDER BY created_at").all() as {
    id: string; username: string; role: string; disabled_at: string | null; created_at: string; self_registered: number; manual_backup: number; auto_backup: number; quota_mb: number | null;
  }[];
  return rows.map((r) => ({
    id: r.id, username: r.username, role: r.role, disabled: r.disabled_at !== null, createdAt: r.created_at, selfRegistered: r.self_registered === 1,
    manualBackup: r.manual_backup !== 0, autoBackup: r.auto_backup !== 0, quotaMb: r.quota_mb,
  }));
}

/** Admin override of an account's storage quota: null = role default, 0 = unlimited, N = N megabytes. */
export function setUserQuotaMb(userId: string, quotaMb: number | null, database: Database.Database = getDb()): void {
  database.prepare("UPDATE users SET quota_mb = ? WHERE id = ?").run(quotaMb, userId);
}

/** What the admin allows this account to back up: picked files ("manual") and the app's Auto backup ("auto"). */
export function backupPermissions(userId: string, database: Database.Database = getDb()): { manual: boolean; auto: boolean } {
  const r = database.prepare("SELECT manual_backup, auto_backup FROM users WHERE id = ?").get(userId) as { manual_backup: number; auto_backup: number } | undefined;
  return { manual: r ? r.manual_backup !== 0 : false, auto: r ? r.auto_backup !== 0 : false };
}

export function setBackupPermissions(userId: string, p: { manual?: boolean; auto?: boolean }, database: Database.Database = getDb()): void {
  if (p.manual !== undefined) database.prepare("UPDATE users SET manual_backup = ? WHERE id = ?").run(p.manual ? 1 : 0, userId);
  if (p.auto !== undefined) database.prepare("UPDATE users SET auto_backup = ? WHERE id = ?").run(p.auto ? 1 : 0, userId);
}


export function authenticate(
  username: string,
  password: string,
  database: Database.Database = getDb(),
): AuthUser | null {
  const row = database
    .prepare("SELECT id, username, password_hash, role, disabled_at FROM users WHERE username = ?")
    .get(username) as
    | { id: string; username: string; password_hash: string; role: string; disabled_at: string | null }
    | undefined;
  // Always run a hash comparison to keep timing roughly constant for unknown users.
  const dummy =
    "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  const ok = verifyPassword(password, row?.password_hash ?? dummy);
  if (!row || !ok || row.disabled_at) return null;
  return { id: row.id, username: row.username, role: row.role === "admin" ? "admin" : "user" };
}

export function createSession(
  userId: string,
  userAgent: string | null,
  database: Database.Database = getDb(),
  opts: { ttlMs?: number; deviceId?: string | null } = {},
): { token: string; expiresAt: Date } {
  const env = getEnv();
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + (opts.ttlMs ?? env.SESSION_TTL_HOURS * 3600 * 1000));
  database
    .prepare(
      "INSERT INTO auth_sessions (id, user_id, token_hash, expires_at, user_agent, device_id) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run(crypto.randomUUID(), userId, hashToken(token), expiresAt.toISOString(), userAgent?.slice(0, 300) ?? null, opts.deviceId ?? null);
  return { token, expiresAt };
}

/* ---------- native app: access + refresh tokens (ADR-0003) ---------- */

export interface AppTokens {
  accessToken: string;
  accessExpiresAt: Date;
  refreshToken: string;
  refreshExpiresAt: Date;
}

function newRefreshToken(
  userId: string,
  deviceId: string,
  family: string,
  database: Database.Database,
): { token: string; id: string; expiresAt: Date } {
  const env = getEnv();
  const token = crypto.randomBytes(32).toString("base64url");
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86400 * 1000);
  database
    .prepare("INSERT INTO refresh_tokens (id, user_id, device_id, family, token_hash, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, userId, deviceId, family, hashToken(token), expiresAt.toISOString());
  return { token, id, expiresAt };
}

/** Login from the app: short access token + long refresh token, both bound to the device. */
export function issueAppTokens(userId: string, deviceId: string, userAgent: string | null, database: Database.Database = getDb()): AppTokens {
  const env = getEnv();
  const access = createSession(userId, userAgent, database, { ttlMs: env.ACCESS_TOKEN_TTL_MINUTES * 60_000, deviceId });
  const refresh = newRefreshToken(userId, deviceId, crypto.randomUUID(), database);
  return { accessToken: access.token, accessExpiresAt: access.expiresAt, refreshToken: refresh.token, refreshExpiresAt: refresh.expiresAt };
}

export type RefreshResult = { ok: true; tokens: AppTokens; userId: string; deviceId: string } | { ok: false; reason: "invalid" | "expired" | "reused" | "device_revoked" | "user_disabled" };

/**
 * Rotate a refresh token. A token that was already rotated (revoked_at set) being presented again
 * means it leaked: the whole family is revoked and the caller gets `reused`.
 */
export function rotateRefreshToken(refreshToken: string, userAgent: string | null, database: Database.Database = getDb()): RefreshResult {
  const row = database
    .prepare(
      `SELECT r.id, r.user_id, r.device_id, r.family, r.expires_at, r.revoked_at, d.revoked_at AS device_revoked, u.disabled_at
       FROM refresh_tokens r JOIN devices d ON d.id = r.device_id JOIN users u ON u.id = r.user_id
       WHERE r.token_hash = ?`,
    )
    .get(hashToken(refreshToken)) as
    | { id: string; user_id: string; device_id: string; family: string; expires_at: string; revoked_at: string | null; device_revoked: string | null; disabled_at: string | null }
    | undefined;
  if (!row) return { ok: false, reason: "invalid" };
  if (row.revoked_at) {
    database.prepare("UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE family = ?").run(nowIso(), row.family);
    database.prepare("DELETE FROM auth_sessions WHERE device_id = ?").run(row.device_id);
    return { ok: false, reason: "reused" };
  }
  if (row.device_revoked) return { ok: false, reason: "device_revoked" };
  if (row.disabled_at) return { ok: false, reason: "user_disabled" };
  if (new Date(row.expires_at).getTime() < Date.now()) return { ok: false, reason: "expired" };
  const env = getEnv();
  const tx = database.transaction(() => {
    const next = newRefreshToken(row.user_id, row.device_id, row.family, database);
    database.prepare("UPDATE refresh_tokens SET revoked_at = ?, replaced_by = ? WHERE id = ?").run(nowIso(), next.id, row.id);
    const access = createSession(row.user_id, userAgent, database, { ttlMs: env.ACCESS_TOKEN_TTL_MINUTES * 60_000, deviceId: row.device_id });
    return { accessToken: access.token, accessExpiresAt: access.expiresAt, refreshToken: next.token, refreshExpiresAt: next.expiresAt };
  });
  return { ok: true, tokens: tx(), userId: row.user_id, deviceId: row.device_id };
}

/** Logout / admin revoke: drop every access and refresh token of a device. */
export function revokeDeviceTokens(deviceId: string, database: Database.Database = getDb()): void {
  database.prepare("DELETE FROM auth_sessions WHERE device_id = ?").run(deviceId);
  database.prepare("UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE device_id = ?").run(nowIso(), deviceId);
}

export function revokeSession(token: string, database: Database.Database = getDb()): void {
  database.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").run(hashToken(token));
}

export function userForToken(token: string, database: Database.Database = getDb()): AuthUser | null {
  const row = database
    .prepare(
      `SELECT u.id, u.username, u.role, s.expires_at, u.disabled_at, s.device_id, d.revoked_at AS device_revoked
       FROM auth_sessions s JOIN users u ON u.id = s.user_id LEFT JOIN devices d ON d.id = s.device_id
       WHERE s.token_hash = ?`,
    )
    .get(hashToken(token)) as
    | { id: string; username: string; role: string; expires_at: string; disabled_at: string | null; device_id: string | null; device_revoked: string | null }
    | undefined;
  if (!row || row.disabled_at) return null;
  if (row.device_id && row.device_revoked) {
    database.prepare("DELETE FROM auth_sessions WHERE device_id = ?").run(row.device_id);
    return null;
  }
  const expiresMs = new Date(row.expires_at).getTime();
  if (expiresMs < Date.now()) {
    database.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").run(hashToken(token));
    return null;
  }
  // Web sessions slide: each use pushes the expiry to a full SESSION_TTL_HOURS again (at most once a day,
  // to keep writes rare), so only a browser left unused that long has to sign in again.
  // App access tokens (device-bound) keep their short fixed lifetime and use refresh tokens instead.
  if (!row.device_id) {
    const ttlMs = getEnv().SESSION_TTL_HOURS * 3600 * 1000;
    if (expiresMs < Date.now() + ttlMs - SESSION_SLIDE_EVERY_MS) {
      database.prepare("UPDATE auth_sessions SET expires_at = ? WHERE token_hash = ?").run(new Date(Date.now() + ttlMs).toISOString(), hashToken(token));
    }
  }
  return { id: row.id, username: row.username, role: row.role === "admin" ? "admin" : "user", deviceId: row.device_id };
}

export function purgeExpiredSessions(database: Database.Database = getDb()): number {
  const r = database.prepare("DELETE FROM auth_sessions WHERE expires_at < ?").run(nowIso());
  return r.changes;
}

/* ---------- Next.js helpers ---------- */

/** Cookie session (web) or `Authorization: Bearer <accessToken>` (native app). */
export async function getCurrentUser(): Promise<AuthUser | null> {
  const h = await headers();
  const authz = h.get("authorization");
  if (authz && /^Bearer\s+/i.test(authz)) {
    const token = authz.replace(/^Bearer\s+/i, "").trim();
    if (!token || token.length > 200) return null;
    const u = userForToken(token);
    return u ? { ...u, via: "bearer" } : null;
  }
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const u = userForToken(token);
  return u ? { ...u, via: "cookie", deviceId: null } : null;
}

export function sessionCookieOptions(expiresAt: Date) {
  return {
    name: SESSION_COOKIE,
    httpOnly: true,
    secure: isProduction(),
    // Lax, not Strict: with Strict, opening the site from a link in another app (Zalo, Messages…) — and
    // reloading such a page — arrives without the cookie and shows the login screen. CSRF is still blocked:
    // every state-changing request must pass assertSameOrigin, and Lax never sends the cookie on cross-site POSTs.
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  };
}

/**
 * CSRF defence for state-changing requests: the Origin (or Referer) header must match APP_ORIGIN.
 * Safari always sends Origin on POST. Cookies are SameSite=Lax as a second layer (never sent on cross-site POST).
 */
export async function assertSameOrigin(): Promise<boolean> {
  const env = getEnv();
  const h = await headers();
  const origin = h.get("origin");
  const referer = h.get("referer");
  const expected = new URL(env.APP_ORIGIN).origin;
  if (origin) return origin === expected;
  // Safari may omit Origin on same-origin PUT/POST from XHR; Sec-Fetch-Site (Safari 16.4+) is browser-controlled.
  if (h.get("sec-fetch-site") === "same-origin") return true;
  if (referer) {
    try {
      return new URL(referer).origin === expected;
    } catch {
      return false;
    }
  }
  return false;
}
