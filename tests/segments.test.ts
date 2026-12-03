import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.APP_ORIGIN = "https://example.test";
  process.env.DATABASE_PATH = ":memory:";
});

describe("segment bookkeeping", () => {
  it("tracks contiguous verified prefix and missing segments", async () => {
    const { openMemoryDb } = await import("../lib/server/db");
    const { createUser } = await import("../lib/server/auth");
    const { upsertDevice } = await import("../lib/server/devices-repo");
    const { insertSegmentRecording, toSummary } = await import("../lib/server/recordings-repo");
    const { upsertSegment, markSegmentVerified, segmentProgress } = await import("../lib/server/segments-repo");
    const db = openMemoryDb();
    const u = createUser("bob", "password-123", "user", db);
    upsertDevice(u.id, { id: "11111111-1111-4111-8111-111111111111" }, db);
    const rec = insertSegmentRecording({ id: "22222222-2222-4222-8222-222222222222", userId: u.id, deviceId: "11111111-1111-4111-8111-111111111111", objectKey: "recordings/x/final.mp4", segmentIntervalSec: 20 }, db);
    expect(rec.mode).toBe("segments");
    const key = (n: number) => (n === 0 ? "recordings/x/init.mp4" : `recordings/x/seg-${String(n).padStart(5, "0")}.m4s`);
    upsertSegment({ recordingId: rec.id, seq: 0, kind: "init", objectKey: key(0), declaredSize: 900 }, db);
    for (const n of [1, 2, 4]) upsertSegment({ recordingId: rec.id, seq: n, kind: "media", objectKey: key(n), declaredSize: 1000, durationMs: 20_000 }, db);
    markSegmentVerified(rec.id, 0, 900, '"a"', db);
    markSegmentVerified(rec.id, 1, 1000, '"b"', db);
    markSegmentVerified(rec.id, 2, 1000, '"c"', db);
    markSegmentVerified(rec.id, 4, 1000, '"d"', db);
    const p = segmentProgress(rec.id, 4, db);
    expect(p.initVerified).toBe(true);
    expect(p.contiguous).toBe(2);
    expect(p.missing).toEqual([3]);
    expect(p.verified).toBe(3);
    expect(p.durationMs).toBe(60_000);
    // re-registering a verified segment keeps it verified
    upsertSegment({ recordingId: rec.id, seq: 1, kind: "media", objectKey: key(1), declaredSize: 1000 }, db);
    expect(segmentProgress(rec.id, 4, db).contiguous).toBe(2);
    const s = toSummary(rec, db);
    expect(s.segmentsVerified).toBe(3);
    expect(s.uploadedBytes).toBe(3900);
  });
});
