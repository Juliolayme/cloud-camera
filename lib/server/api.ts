import "server-only";
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { getCurrentUser, assertSameOrigin, type AuthUser } from "./auth";
import { rateLimit } from "./rate-limit";
import { StorageFullError } from "./storage/types";
import type { ApiError } from "../shared/types";

/** Error with HTTP status, thrown inside handlers and converted by `handle`. */
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function jsonError(status: number, code: string, error: string, details?: unknown) {
  const body: ApiError = { error, code, ...(details !== undefined ? { details } : {}) };
  return NextResponse.json(body, { status });
}

export function json<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, { ...init, headers: { "Cache-Control": "no-store", ...(init?.headers ?? {}) } });
}

/**
 * Wrap a route handler: converts HttpError / zod errors / unexpected errors to JSON.
 * Never echoes secrets; unexpected errors are logged without request bodies.
 */
export function handle<Ctx>(
  fn: (req: Request, ctx: Ctx) => Promise<Response>,
): (req: Request, ctx: Ctx) => Promise<Response> {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      if (err instanceof HttpError) return jsonError(err.status, err.code, err.message, err.details);
      if (err instanceof StorageFullError) {
        return jsonError(507, "STORAGE_FULL", "Server disk is full; recording stopped safely", {
          freeBytes: err.freeBytes,
          neededBytes: err.neededBytes,
        });
      }
      if (err instanceof z.ZodError) {
        return jsonError(400, "VALIDATION", "Invalid request", err.issues.map((i) => ({ path: i.path, message: i.message })));
      }
      const msg = err instanceof Error ? err.message : String(err);
      // Log a safe, short message only (no URLs, no bodies).
      console.error(`[api] ${req.method} ${new URL(req.url).pathname} failed: ${msg.slice(0, 300)}`);
      return jsonError(500, "INTERNAL", "Internal server error");
    }
  };
}

export async function clientIp(): Promise<string> {
  const h = await headers();
  const xff = h.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return h.get("x-real-ip") ?? "unknown";
}

/** Requires a logged-in user; for mutating methods also requires same-origin. */
export async function requireUser(req: Request): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Login required");
  // CSRF only matters for cookie sessions: a bearer token is never attached by the browser automatically.
  if (user.via !== "bearer" && req.method !== "GET" && req.method !== "HEAD") {
    if (!(await assertSameOrigin())) throw new HttpError(403, "BAD_ORIGIN", "Cross-origin request rejected");
  }
  return user;
}

/** Native-app only endpoints (segments, heartbeat): the request must carry a device-bound bearer token. */
export async function requireDeviceUser(req: Request): Promise<AuthUser & { deviceId: string }> {
  const user = await requireUser(req);
  if (user.via !== "bearer" || !user.deviceId) throw new HttpError(403, "DEVICE_REQUIRED", "This endpoint is for the native app (device token)");
  return { ...user, deviceId: user.deviceId };
}

export async function requireAdmin(req: Request): Promise<AuthUser> {
  const user = await requireUser(req);
  if (user.role !== "admin") throw new HttpError(403, "FORBIDDEN", "Admin only");
  return user;
}

/** Owners see their own recordings; admins see everyone's. */
export function canAccessRecording(user: AuthUser, rec: { user_id: string }): boolean {
  return rec.user_id === user.id || user.role === "admin";
}

export async function enforceRateLimit(scope: string, key: string, policy: { limit: number; windowMs: number }) {
  const r = rateLimit(`${scope}:${key}`, policy.limit, policy.windowMs);
  if (!r.allowed) {
    throw new HttpError(429, "RATE_LIMITED", `Too many requests; retry in ${r.retryAfterSeconds}s`, {
      retryAfterSeconds: r.retryAfterSeconds,
    });
  }
}

export async function parseBody<T>(req: Request, schema: z.ZodType<T>, maxBytes = 256 * 1024): Promise<T> {
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > maxBytes) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Request body too large");
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Request body too large");
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, "BAD_JSON", "Body must be JSON");
  }
  return schema.parse(raw);
}

export const IdParam = z.string().uuid();

export async function routeId(ctx: { params: Promise<{ id: string }> }): Promise<string> {
  const { id } = await ctx.params;
  const parsed = IdParam.safeParse(id);
  if (!parsed.success) throw new HttpError(400, "BAD_ID", "Invalid recording id");
  return parsed.data;
}
