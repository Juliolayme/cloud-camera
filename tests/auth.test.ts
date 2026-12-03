import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  process.env.R2_ACCOUNT_ID = "x";
  process.env.R2_ACCESS_KEY_ID = "x";
  process.env.R2_SECRET_ACCESS_KEY = "x";
  process.env.R2_BUCKET = "x";
  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.APP_ORIGIN = "https://example.test";
  process.env.DATABASE_PATH = ":memory:";
});

describe("auth", () => {
  it("hashes and verifies passwords with scrypt", async () => {
    const { hashPassword, verifyPassword } = await import("../lib/server/auth");
    const h = hashPassword("correct horse battery");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(verifyPassword("correct horse battery", h)).toBe(true);
    expect(verifyPassword("wrong", h)).toBe(false);
    expect(verifyPassword("x", "garbage")).toBe(false);
  });

  it("creates users and opaque sessions in an isolated DB", async () => {
    const { openMemoryDb } = await import("../lib/server/db");
    const { createUser, authenticate, createSession, userForToken, revokeSession } = await import("../lib/server/auth");
    const db = openMemoryDb();
    createUser("alice", "password-123", "user", db);
    expect(authenticate("alice", "nope", db)).toBeNull();
    const u = authenticate("alice", "password-123", db)!;
    expect(u.username).toBe("alice");
    const { token } = createSession(u.id, "test-ua", db);
    expect(userForToken(token, db)?.id).toBe(u.id);
    expect(userForToken("not-a-token", db)).toBeNull();
    revokeSession(token, db);
    expect(userForToken(token, db)).toBeNull();
  });
});

describe("recordings repo", () => {
  it("tracks parts and ownership", async () => {
    const { openMemoryDb } = await import("../lib/server/db");
    const { createUser } = await import("../lib/server/auth");
    const repo = await import("../lib/server/recordings-repo");
    const db = openMemoryDb();
    const a = createUser("a", "password-123", "user", db);
    const b = createUser("b", "password-123", "user", db);
    const id = repo.newRecordingId();
    repo.insertRecording({ id, userId: a.id, objectKey: `recordings/${a.id}/${id}.mp4`, mimeType: "video/mp4" }, db);
    expect(repo.getOwnedRecording(id, b.id, db)).toBeNull();
    expect(repo.getOwnedRecording(id, a.id, db)?.status).toBe("created");
    repo.setUploadId(id, "upl", db);
    repo.upsertPart(id, { partNumber: 1, etag: "e1", size: 10 }, db);
    repo.upsertPart(id, { partNumber: 1, etag: "e1b", size: 12 }, db);
    repo.upsertPart(id, { partNumber: 2, etag: "e2", size: 5 }, db);
    expect(repo.getParts(id, db)).toEqual([
      { partNumber: 1, etag: "e1b", size: 12 },
      { partNumber: 2, etag: "e2", size: 5 },
    ]);
    expect(repo.sumPartBytes(id, db)).toEqual({ parts: 2, bytes: 17 });
    expect(repo.countActiveRecordings(a.id, db)).toBe(1);
    const summary = repo.toSummary(repo.getRecording(id, db)!, db);
    expect(summary.uploadedBytes).toBe(17);
  });
});
