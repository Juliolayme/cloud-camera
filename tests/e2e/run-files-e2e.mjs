/**
 * Library-file upload end-to-end test with a simulated iOS client (the "Tải lên" tab):
 *   login → POST /api/v1/files → register/PUT/confirm each 16 MiB chunk (exactly like UploadService)
 *   → finish → server joins chunks byte-for-byte → completed with fileSize === original size
 *   → download is bit-identical (sha256) with a UTF-8 file name → chunks purged → abort/delete paths.
 *
 *   npm run build && node tests/e2e/run-files-e2e.mjs      (E2E_BACKEND=s3 for the mock S3 server)
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const backend = process.env.E2E_BACKEND === "s3" ? "s3" : "local";
const work = fs.mkdtempSync(path.join(process.env.E2E_TMP ?? "/tmp", "cc-file-e2e-"));
const S3_PORT = 9000;
const APP_PORT = 3000;
const env = {
  ...process.env,
  NODE_ENV: "production",
  STORAGE_BACKEND: backend,
  VIDEO_STORAGE_DIR: path.join(work, "videos"),
  DISK_RESERVE_BYTES: "0",
  R2_ACCOUNT_ID: "local",
  R2_ACCESS_KEY_ID: "local",
  R2_SECRET_ACCESS_KEY: "local",
  R2_BUCKET: "cloud-camera",
  R2_ENDPOINT: `http://127.0.0.1:${S3_PORT}`,
  R2_FORCE_PATH_STYLE: "true",
  SESSION_SECRET: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  APP_ORIGIN: `http://localhost:${APP_PORT}`,
  DATABASE_PATH: path.join(work, "e2e.db"),
  VALIDATION_TMP_DIR: path.join(work, "validate"),
  ASSEMBLY_TMP_DIR: path.join(work, "assemble"),
  VALIDATION_AUTO: "true",
};
const children = [];
function run(cmd, args, opts = {}) {
  const c = spawn(cmd, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true, ...opts });
  c.stdout.on("data", (d) => process.stdout.write(`[${args[0] ?? cmd}] ${d}`));
  c.stderr.on("data", (d) => process.stderr.write(`[${args[0] ?? cmd}] ${d}`));
  children.push(c);
  return c;
}
function waitFor(url, ms = 30000) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try { const r = await fetch(url); if (r.status < 500) return resolve(); } catch {}
      if (Date.now() - t0 > ms) return reject(new Error(`timeout waiting for ${url}`));
      setTimeout(tick, 500);
    };
    tick();
  });
}
function cleanup() { for (const c of children) { try { process.kill(-c.pid, "SIGTERM"); } catch {} try { c.kill("SIGTERM"); } catch {} } }
process.on("exit", cleanup);
const base = `http://localhost:${APP_PORT}`;
const assert = (cond, msg) => { if (!cond) throw new Error(`ASSERT: ${msg}`); };

try {
  if (backend === "s3") {
    run("node", ["tests/mock-s3/server.mjs", path.join(work, "s3"), String(S3_PORT)]);
    await waitFor(`http://127.0.0.1:${S3_PORT}/cloud-camera?uploads`);
  }
  console.log(`backend: ${backend}`);
  await new Promise((resolve, reject) => {
    const c = spawn("npx", ["tsx", "--conditions=react-server", "scripts/create-user.ts", "tester", "--admin"], { cwd: root, env: { ...env, CC_USER_PASSWORD: "tester-password-123" }, stdio: "inherit" });
    c.on("exit", (code) => (code === 0 ? resolve() : reject(new Error("create-user failed"))));
  });
  run("npx", ["next", "start", "-p", String(APP_PORT)]);
  await waitFor(`${base}/login`, 60000);

  // ---- native client
  const device = { deviceId: "3f1b4d3a-2c6e-4a1b-9f0e-1234567890ab", model: "iPhone12,1", osVersion: "17.5", appVersion: "0.1.0 (e2e)" };
  const api = async (method, p, body, token, extraHeaders = {}) => {
    const r = await fetch(base + p, {
      method,
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extraHeaders },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: r.status, data, headers: r.headers };
  };


  const crypto = await import("node:crypto");
  const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
  const login = await api("POST", "/api/v1/auth/login", { username: "tester", password: "tester-password-123", device });
  assert(login.status === 200, `login 200 (got ${login.status})`);
  const token = login.data.tokens.accessToken;

  /** Upload `buf` the way the iOS app does; returns the recording id. `stopAfter` leaves it unfinished. */
  async function upload(name, contentType, mediaType, buf, { stopAfter } = {}) {
    const c = await api("POST", "/api/v1/files", { name, contentType, size: buf.length, mediaType, takenAt: new Date().toISOString() }, token);
    assert(c.status === 201, `create file (got ${c.status} ${JSON.stringify(c.data)})`);
    assert(c.data.recording.mode === "file" && c.data.recording.originalName === name, "file recording with original name");
    const id = c.data.recording.id, C = c.data.chunkSize;
    const count = Math.ceil(buf.length / C);
    for (let seq = 1; seq <= count; seq++) {
      if (stopAfter !== undefined && seq > stopAfter) break;
      const part = buf.subarray((seq - 1) * C, Math.min(seq * C, buf.length));
      const reg = await api("POST", `/api/v1/recordings/${id}/segments`, { seq, kind: "media", size: part.length }, token);
      assert(reg.status === 201, `register chunk ${seq} (got ${reg.status} ${JSON.stringify(reg.data)})`);
      const u = reg.data.upload;
      const target = new URL(u.url, base).toString();
      const sameOrigin = target.startsWith(base);
      const put = await fetch(target, { method: u.method, headers: { ...u.headers, ...(sameOrigin ? { Authorization: `Bearer ${token}` } : {}) }, body: part });
      assert(put.status === 200, `PUT chunk ${seq} (got ${put.status} ${await put.text()})`);
      const conf = await api("POST", `/api/v1/recordings/${id}/segments/${seq}/confirm`, { etag: put.headers.get("etag") }, token);
      assert(conf.status === 200 && conf.data.segment.status === "verified", `confirm chunk ${seq}`);
    }
    return { id, count, chunkSize: C };
  }
  async function waitStatus(id, want, ms = 60000) {
    const t0 = Date.now();
    for (;;) {
      const r = await api("GET", `/api/v1/recordings/${id}`, undefined, token);
      if (want.includes(r.data.recording.status)) return r.data;
      if (Date.now() - t0 > ms) throw new Error(`timeout: ${id} is ${r.data.recording.status} (${r.data.recording.errorMessage})`);
      await new Promise((res) => setTimeout(res, 300));
    }
  }

  // ---- a 40 MiB + odd-byte "video": 3 chunks of 16/16/8 MiB+1234
  const video = crypto.randomBytes(40 * 1024 * 1024 + 1234);
  const vname = "Ảnh công trình 01.MOV";
  const v = await upload(vname, "video/quicktime", "video", video);
  assert(v.chunkSize === 16 * 1024 * 1024 && v.count === 3, "16 MiB chunks, 3 of them");

  // contract checks the app relies on
  const again = await api("POST", `/api/v1/recordings/${v.id}/segments`, { seq: 1, kind: "media", size: v.chunkSize }, token);
  assert(again.status === 200 && again.data.alreadyVerified === true, "re-register verified chunk → alreadyVerified (duplicate-upload recovery)");
  const badSize = await api("POST", `/api/v1/recordings/${v.id}/segments`, { seq: 3, kind: "media", size: 10 }, token);
  assert(badSize.status === 400 && badSize.data.code === "BAD_CHUNK_SIZE", "wrong chunk size rejected");
  const badSeq = await api("POST", `/api/v1/recordings/${v.id}/segments`, { seq: 4, kind: "media", size: 10 }, token);
  assert(badSeq.status === 400 && badSeq.data.code === "BAD_SEQ", "chunk past the end rejected");
  const badCount = await api("POST", `/api/v1/recordings/${v.id}/finish`, { segmentCount: 2 }, token);
  assert(badCount.status === 400 && badCount.data.code === "BAD_COUNT", "finish with wrong count rejected");

  const fin = await api("POST", `/api/v1/recordings/${v.id}/finish`, { segmentCount: 3, durationMs: 0 }, token);
  assert(fin.status === 200 && fin.data.assembling === true, `finish → assembling (got ${JSON.stringify(fin.data)})`);
  const done = await waitStatus(v.id, ["completed"]);
  assert(done.recording.fileSize === video.length, `server size ${done.recording.fileSize} === original ${video.length}`);
  assert(done.segments.every((s) => s.status === "purged"), "chunks purged after join");
  console.log(`✓ ${vname}: ${video.length} B joined, chunks purged`);

  let dl = await fetch(`${base}/api/recordings/${v.id}/download`, { headers: { Authorization: `Bearer ${token}` } });
  assert(dl.status === 200, `download 200 (got ${dl.status})`);
  if ((dl.headers.get("content-type") ?? "").includes("application/json")) {
    // s3 backend: short-lived presigned GET; the disposition travels as response-content-disposition
    const { url } = await dl.json();
    assert(new URL(url).searchParams.get("response-content-disposition")?.includes(`filename*=UTF-8''${encodeURIComponent(vname)}`), "presigned URL carries the UTF-8 file name");
    dl = await fetch(url);
    assert(dl.status === 200, `presigned download 200 (got ${dl.status})`);
  }
  const cd = dl.headers.get("content-disposition") ?? "";
  if (backend === "local") assert(cd.includes(`filename*=UTF-8''${encodeURIComponent(vname)}`), `UTF-8 file name in Content-Disposition (${cd})`);
  const got = Buffer.from(await dl.arrayBuffer());
  assert(sha(got) === sha(video), "downloaded file is bit-identical (sha256)");
  console.log("✓ download bit-identical, Vietnamese file name preserved");
  const pb = await api("GET", `/api/v1/recordings/${v.id}/playback`, undefined, token);
  assert(pb.data.type === "mp4", "video file is playable");

  // ---- a small photo: single short chunk; not playable as video
  const photo = crypto.randomBytes(1_234_567);
  const p = await upload("IMG_0001.HEIC", "image/heic", "photo", photo);
  await api("POST", `/api/v1/recordings/${p.id}/finish`, { segmentCount: 1 }, token);
  const pdone = await waitStatus(p.id, ["completed"]);
  assert(pdone.recording.fileSize === photo.length && pdone.recording.mimeType === "image/heic", "photo joined with its own type");
  const ppb = await api("GET", `/api/v1/recordings/${p.id}/playback`, undefined, token);
  assert(ppb.data.type === "file", "photo → playback type file");
  console.log("✓ photo upload");

  // ---- file uploads never trip TOO_MANY_ACTIVE (people pick 50 photos at once)
  const open = [];
  for (let i = 0; i < 5; i++) open.push((await upload(`open-${i}.jpg`, "image/jpeg", "photo", crypto.randomBytes(1000), { stopAfter: 0 })).id);
  const rec = await api("POST", "/api/v1/recordings", { width: 1920, height: 1080, targetFps: 60, videoBitrate: 6_000_000, audio: false }, token);
  assert(rec.status === 201, `recording still allowed with 5 unfinished file uploads (got ${rec.status} ${JSON.stringify(rec.data)})`);
  console.log("✓ unfinished file uploads do not block recording");

  // ---- abort an unfinished upload (app: swipe › Huỷ)
  const a = await upload("abort-me.MOV", "video/quicktime", "video", crypto.randomBytes(17 * 1024 * 1024), { stopAfter: 1 });
  const ab = await api("POST", `/api/v1/recordings/${a.id}/abort`, {}, token);
  assert(ab.status === 200 && ab.data.recording.status === "aborted", "abort unfinished file upload");
  console.log("✓ abort");

  // ---- delete the finished video: object gone from storage
  const del = await fetch(`${base}/api/recordings/${v.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  assert(del.status === 200, `delete 200 (got ${del.status} ${await del.text()})`);
  if (backend === "local") {
    const left = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else left.push(f); } };
    walk(path.join(work, "videos"));
    assert(!left.some((f) => f.includes(v.id)), "no files of the deleted upload left on disk");
    assert(!left.some((f) => /part-\d{5}\.bin$/.test(f) && f.includes(p.id)), "no chunks left for the photo");
  }
  console.log("✓ delete");
  console.log("\nFILES E2E PASSED");
} catch (e) {
  console.error(`\nFILES E2E FAILED: ${e.message}`);
  process.exitCode = 1;
} finally {
  cleanup();
  if (!process.env.E2E_KEEP) fs.rmSync(work, { recursive: true, force: true });
}
