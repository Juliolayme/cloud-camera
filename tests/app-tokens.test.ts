import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.APP_ORIGIN = "https://example.test";
  process.env.DATABASE_PATH = ":memory:";
  process.env.ACCESS_TOKEN_TTL_MINUTES = "60";
  process.env.REFRESH_TOKEN_TTL_DAYS = "30";
});

describe("native app tokens (ADR-0003)", () => {
  it("issues device-bound tokens, rotates refresh, detects reuse, honours device revoke", async () => {
    const { openMemoryDb } = await import("../lib/server/db");
    const { createUser, issueAppTokens, rotateRefreshToken, userForToken, revokeDeviceTokens } = await import("../lib/server/auth");
    const { upsertDevice, revokeDevice } = await import("../lib/server/devices-repo");
    const db = openMemoryDb();
    const u = createUser("bob", "password-123", "user", db);
    const dev = upsertDevice(u.id, { id: "11111111-1111-4111-8111-111111111111", model: "iPhone12,1" }, db)!;
    expect(dev.user_id).toBe(u.id);

    const t1 = issueAppTokens(u.id, dev.id, "ua", db);
    expect(userForToken(t1.accessToken, db)?.deviceId).toBe(dev.id);

    const r1 = rotateRefreshToken(t1.refreshToken, "ua", db);
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(userForToken(r1.tokens.accessToken, db)?.id).toBe(u.id);

    // old refresh token reused → whole family revoked, including the new one
    const reuse = rotateRefreshToken(t1.refreshToken, "ua", db);
    expect(reuse).toEqual({ ok: false, reason: "reused" });
    const r2 = rotateRefreshToken(r1.tokens.refreshToken, "ua", db);
    expect(r2.ok).toBe(false);
    // access tokens of the device were dropped too
    expect(userForToken(r1.tokens.accessToken, db)).toBeNull();

    const t2 = issueAppTokens(u.id, dev.id, "ua", db);
    revokeDevice(dev.id, db);
    revokeDeviceTokens(dev.id, db);
    expect(userForToken(t2.accessToken, db)).toBeNull();
    expect(rotateRefreshToken(t2.refreshToken, "ua", db).ok).toBe(false);
    // a device revoked by an admin cannot be taken over by signing in with another account
    const other = createUser("eve", "password-123", "user", db);
    expect(upsertDevice(other.id, { id: dev.id }, db)).toBeNull();
  });

  it("moves a phone to the account that signs in on it and ends the previous account's tokens there", async () => {
    const { openMemoryDb } = await import("../lib/server/db");
    const { createUser, issueAppTokens, userForToken, rotateRefreshToken } = await import("../lib/server/auth");
    const { upsertDevice } = await import("../lib/server/devices-repo");
    const db = openMemoryDb();
    const a = createUser("demo", "pass", "user", db);
    const b = createUser("newbie", "pass", "user", db);
    const id = "22222222-2222-4222-8222-222222222222";
    upsertDevice(a.id, { id, model: "iPhone16,2" }, db);
    const ta = issueAppTokens(a.id, id, "ua", db);
    const moved = upsertDevice(b.id, { id }, db);
    expect(moved?.user_id).toBe(b.id);
    expect(moved?.model).toBe("iPhone16,2");
    expect(userForToken(ta.accessToken, db)).toBeNull();
    expect(rotateRefreshToken(ta.refreshToken, "ua", db).ok).toBe(false);
    const tb = issueAppTokens(b.id, id, "ua", db);
    expect(userForToken(tb.accessToken, db)?.id).toBe(b.id);
  });
});
