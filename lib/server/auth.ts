import "server-only";
import crypto from "node:crypto";
import { cookies, headers } from "next/headers";
import type Database from "better-sqlite3";
import { getDb, nowIso } from "./db";
import { getEnv, isProduction } from "./env";

/**
 * Real authentication without external providers:
 * - users table with scrypt password hashes (node:crypto, no extra dependency)
 * - opaque random session tokens stored hashed (SHA-256) in auth_sessions
 * - HttpOnly, Secure, SameSite=Strict cookie
 * Users are created by an operator via `npm run user:create` (no self sign-up).
 */

export const SESSION_COOKIE = "cc_session";

export interface AuthUser {
  id: string;
  username: string;
  role: "user" | "admin";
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
  role: "user" | "admin" = "user",
  database: Database.Database = getDb(),
): AuthUser {
  const id = crypto.randomUUID();
  database
    .prepare("INSERT INTO users (id, username, password_hash, role) VALUES (?, ?, ?, ?)")
    .run(id, username, hashPassword(password), role);
  return { id, username, role };
}

export function setUserDisabled(userId: string, disabled: boolean, database: Database.Database = getDb()): void {
  database.prepare("UPDATE users SET disabled_at = ? WHERE id = ?").run(disabled ? new Date().toISOString() : null, userId);
  if (disabled) database.prepare("DELETE FROM auth_sessions WHERE user_id = ?").run(userId);
}

export function setUserRole(userId: string, role: "user" | "admin", database: Database.Database = getDb()): void {
  database.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, userId);
}

export function setUserPassword(username: string, password: string, database: Database.Database = getDb()): void {
  database.prepare("UPDATE users SET password_hash = ? WHERE username = ?").run(hashPassword(password), username);
}

export function listUsers(database: Database.Database = getDb()): { id: string; username: string; role: string; disabled: boolean; createdAt: string }[] {
  const rows = database.prepare("SELECT id, username, role, disabled_at, created_at FROM users ORDER BY created_at").all() as {
    id: string; username: string; role: string; disabled_at: string | null; created_at: string;
  }[];
  return rows.map((r) => ({ id: r.id, username: r.username, role: r.role, disabled: r.disabled_at !== null, createdAt: r.created_at }));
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
): { token: string; expiresAt: Date } {
  const env = getEnv();
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 3600 * 1000);
  database
    .prepare(
      "INSERT INTO auth_sessions (id, user_id, token_hash, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)",
    )
    .run(crypto.randomUUID(), userId, hashToken(token), expiresAt.toISOString(), userAgent?.slice(0, 300) ?? null);
  return { token, expiresAt };
}

export function revokeSession(token: string, database: Database.Database = getDb()): void {
  database.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").run(hashToken(token));
}

export function userForToken(token: string, database: Database.Database = getDb()): AuthUser | null {
  const row = database
    .prepare(
      `SELECT u.id, u.username, u.role, s.expires_at, u.disabled_at
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(hashToken(token)) as
    | { id: string; username: string; role: string; expires_at: string; disabled_at: string | null }
    | undefined;
  if (!row || row.disabled_at) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    database.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").run(hashToken(token));
    return null;
  }
  return { id: row.id, username: row.username, role: row.role === "admin" ? "admin" : "user" };
}

export function purgeExpiredSessions(database: Database.Database = getDb()): number {
  const r = database.prepare("DELETE FROM auth_sessions WHERE expires_at < ?").run(nowIso());
  return r.changes;
}

/* ---------- Next.js helpers ---------- */

export async function getCurrentUser(): Promise<AuthUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return userForToken(token);
}

export function sessionCookieOptions(expiresAt: Date) {
  return {
    name: SESSION_COOKIE,
    httpOnly: true,
    secure: isProduction(),
    sameSite: "strict" as const,
    path: "/",
    expires: expiresAt,
  };
}

/**
 * CSRF defence for state-changing requests: the Origin (or Referer) header must match APP_ORIGIN.
 * Safari always sends Origin on POST. Cookies are SameSite=Strict as a second layer.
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
