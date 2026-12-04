import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.APP_ORIGIN = "https://example.test";
  process.env.DATABASE_PATH = ":memory:";
});

describe("library file uploads", () => {
  it("names objects safely and keeps the extension", async () => {
    const { safeFileName, buildFileKey, fileChunkKey, objectPrefix, segmentObjectKey, segmentContentType } = await import("../lib/server/storage/keys");
    expect(safeFileName("IMG_0123.MOV")).toBe("IMG_0123.MOV");
    expect(safeFileName("../../etc/passwd")).toBe("passwd");
    expect(safeFileName("Ảnh công trình #1.HEIC")).toBe("Ảnh công trình _1.HEIC");
    expect(safeFileName("...")).toBe("file.bin");
    expect(safeFileName("a".repeat(300) + ".mov").endsWith(".mov")).toBe(true);
    expect(safeFileName("a".repeat(300) + ".mov").length).toBe(120);
    const key = buildFileKey("u1", "r1", "IMG_1.MOV");
    expect(key).toMatch(/^files\/u1\/\d{4}\/\d{2}\/r1\/IMG_1\.MOV$/);
    const rec = { mode: "file", object_key: key };
    expect(objectPrefix(rec)).toBe(key.replace(/\/IMG_1\.MOV$/, ""));
    expect(segmentObjectKey(rec, 3)).toBe(fileChunkKey(objectPrefix(rec), 3));
    expect(segmentObjectKey(rec, 3).endsWith("/part-00003.bin")).toBe(true);
    expect(segmentContentType(rec, 1)).toBe("application/octet-stream");
    // recordings are unchanged
    expect(segmentObjectKey({ mode: "segments", object_key: "recordings/x/final.mp4" }, 0)).toBe("recordings/x/init.mp4");
  });

  it("builds a Latin-1-safe Content-Disposition for Vietnamese names", async () => {
    const { contentDisposition } = await import("../lib/server/storage/keys");
    const h = contentDisposition("attachment", "Ảnh công trình.HEIC");
    expect(h).toBe(`attachment; filename="Anh cong trinh.HEIC"; filename*=UTF-8''${encodeURIComponent("Ảnh công trình.HEIC")}`);
    expect(/^[\x20-\x7e]*$/.test(h)).toBe(true);
    expect(() => new Headers({ "Content-Disposition": h })).not.toThrow();
  });

  it("assembles files without an init segment and does not count them as active recordings", async () => {
    const { openMemoryDb } = await import("../lib/server/db");
    const { createUser } = await import("../lib/server/auth");
    const { upsertDevice } = await import("../lib/server/devices-repo");
    const { insertFileRecording, insertSegmentRecording, countActiveRecordings, markRecordingStarted, toSummary } = await import("../lib/server/recordings-repo");
    const { upsertSegment, markSegmentVerified, segmentProgress, readyToAssemble } = await import("../lib/server/segments-repo");
    const db = openMemoryDb();
    const u = createUser("ann", "password-123", "user", db);
    const dev = "11111111-1111-4111-8111-111111111111";
    upsertDevice(u.id, { id: dev }, db);
    const f = insertFileRecording({ id: "33333333-3333-4333-8333-333333333333", userId: u.id, deviceId: dev, objectKey: "files/u/2026/12/f/IMG.MOV", mimeType: "video/quicktime", originalName: "IMG.MOV", size: 2500 }, db);
    markRecordingStarted(f.id, db);
    expect(f.mode).toBe("file");
    expect(countActiveRecordings(u.id, db)).toBe(0);
    insertSegmentRecording({ id: "44444444-4444-4444-8444-444444444444", userId: u.id, deviceId: dev, objectKey: "recordings/x/final.mp4", segmentIntervalSec: 5 }, db);
    expect(countActiveRecordings(u.id, db)).toBe(1);

    for (const n of [1, 2, 3]) upsertSegment({ recordingId: f.id, seq: n, kind: "media", objectKey: `p/${n}`, declaredSize: n < 3 ? 1000 : 500 }, db);
    markSegmentVerified(f.id, 1, 1000, null, db);
    markSegmentVerified(f.id, 2, 1000, null, db);
    expect(readyToAssemble("file", segmentProgress(f.id, 3, db), 3)).toBe(false);
    markSegmentVerified(f.id, 3, 500, null, db);
    const p = segmentProgress(f.id, 3, db);
    expect(p.initVerified).toBe(false);
    expect(readyToAssemble("file", p, 3)).toBe(true);
    expect(readyToAssemble("segments", p, 3)).toBe(false); // recordings still need init
    const s = toSummary(f, db);
    expect(s.originalName).toBe("IMG.MOV");
    expect(s.uploadedBytes).toBe(2500);
    expect(s.segmentsVerified).toBe(3);
  });
});
