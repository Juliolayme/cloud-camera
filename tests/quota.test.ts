import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.APP_ORIGIN = "https://example.test";
  process.env.DATABASE_PATH = ":memory:";
  process.env.SELF_SIGNUP_QUOTA_GB = "1";
  process.env.USER_QUOTA_GB = "0";
});

const MB = 1024 * 1024;

describe("per-user storage quota", () => {
  it("applies the sign-up quota only to self-registered users; admins and admin-created users are unlimited", async () => {
    const { openMemoryDb } = await import("../lib/server/db");
    const { createUser } = await import("../lib/server/auth");
    const { quotaBytesFor } = await import("../lib/server/quota");
    const db = openMemoryDb();
    const self = createUser("self1", "pass", "user", db, { selfRegistered: true });
    const staff = createUser("staff1", "pass", "user", db);
    const admin = createUser("boss", "pass", "admin", db);
    expect(quotaBytesFor(self.id, db)).toBe(1024 * MB);
    expect(quotaBytesFor(staff.id, db)).toBeNull();
    expect(quotaBytesFor(admin.id, db)).toBeNull();
  });

  it("lets an admin override a quota per account (null = default, 0 = unlimited, N MB)", async () => {
    const { openMemoryDb } = await import("../lib/server/db");
    const { createUser, setUserQuotaMb, listUsers } = await import("../lib/server/auth");
    const { quotaBytesFor } = await import("../lib/server/quota");
    const db = openMemoryDb();
    const self = createUser("self2", "pass", "user", db, { selfRegistered: true });
    expect(quotaBytesFor(self.id, db)).toBe(1024 * MB); // default 1 GB
    setUserQuotaMb(self.id, 2048, db);
    expect(quotaBytesFor(self.id, db)).toBe(2048 * MB);
    setUserQuotaMb(self.id, 0, db); // unlimited
    expect(quotaBytesFor(self.id, db)).toBeNull();
    setUserQuotaMb(self.id, null, db); // back to default
    expect(quotaBytesFor(self.id, db)).toBe(1024 * MB);
    expect(listUsers(db).find((u) => u.id === self.id)!.quotaMb).toBeNull();
  });

  it("counts finished files, reserved library uploads and pending segments; refuses beyond the quota", async () => {
    const { openMemoryDb } = await import("../lib/server/db");
    const { createUser } = await import("../lib/server/auth");
    const { insertFileRecording, insertSegmentRecording, markAssembled } = await import("../lib/server/recordings-repo");
    const { upsertSegment } = await import("../lib/server/segments-repo");
    const { usedBytes, assertQuota, QUOTA_GRACE_BYTES } = await import("../lib/server/quota");
    const db = openMemoryDb();
    const u = createUser("self2", "pass", "user", db, { selfRegistered: true });
    const dev = "33333333-3333-4333-8333-333333333333";
    db.prepare("INSERT INTO devices (id, user_id) VALUES (?, ?)").run(dev, u.id);

    const done = insertFileRecording({ id: "44444444-4444-4444-8444-444444444441", userId: u.id, deviceId: dev, objectKey: "files/a/x.mp4", mimeType: "video/mp4", originalName: "x.mp4", size: 300 * MB }, db);
    markAssembled(done.id, { fileSize: 300 * MB, duration: null, partial: false }, db);
    insertFileRecording({ id: "44444444-4444-4444-8444-444444444442", userId: u.id, deviceId: dev, objectKey: "files/a/y.mov", mimeType: "video/quicktime", originalName: "y.mov", size: 200 * MB }, db);
    const seg = insertSegmentRecording({ id: "44444444-4444-4444-8444-444444444443", userId: u.id, deviceId: dev, objectKey: "recordings/a/final.mp4", width: 1920, height: 1080, targetFps: 60, segmentIntervalSec: 20 } as never, db);
    upsertSegment({ recordingId: seg.id, seq: 1, kind: "media", objectKey: "recordings/a/seg-00001.m4s", declaredSize: 100 * MB }, db);
    expect(usedBytes(u.id, db)).toBe(600 * MB);

    expect(() => assertQuota(u.id, 400 * MB, {}, db)).not.toThrow();
    expect(() => assertQuota(u.id, 425 * MB, {}, db)).toThrow(/dung lượng/);
    // a running recording may go up to the grace margin past the quota
    expect(() => assertQuota(u.id, 425 * MB, { grace: true }, db)).not.toThrow();
    expect(() => assertQuota(u.id, 425 * MB + QUOTA_GRACE_BYTES, { grace: true }, db)).toThrow();
    try {
      assertQuota(u.id, 425 * MB, {}, db);
    } catch (e) {
      expect((e as { status: number; code: string }).status).toBe(413);
      expect((e as { code: string }).code).toBe("QUOTA_EXCEEDED");
    }
  });
});
