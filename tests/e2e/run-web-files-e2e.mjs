/**
 * Web library upload end-to-end test (the "Tải ảnh / video lên" box on /recordings), cookie session like a browser:
 *   login → POST /api/files → multipart/create → (sign-part → PUT) per part → complete
 *   → completed with fileSize === original size, no ffprobe validation → listed as mode "file"
 *   → download is bit-identical → photo thumbnail → size-mismatch refused → abort path → delete.
 *
 *   npm run build && node tests/e2e/run-web-files-e2e.mjs      (E2E_BACKEND=s3 for the mock S3 server)
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const backend = process.env.E2E_BACKEND === "s3" ? "s3" : "local";
const work = fs.mkdtempSync(path.join(process.env.E2E_TMP ?? "/tmp", "cc-webfile-e2e-"));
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

  let cookie = "";
  const api = async (method, p, body) => {
    const r = await fetch(base + p, {
      method,
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), Origin: base },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = r.headers.getSetCookie?.() ?? [];
    if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
    const text = await r.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: r.status, data, headers: r.headers };
  };
  const crypto = await import("node:crypto");
  const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
  const login = await api("POST", "/api/auth/login", { username: "tester", password: "tester-password-123" });
  assert(login.status === 200 && cookie, `cookie login (got ${login.status})`);

  /** Upload like lib/client/file-upload.ts. `stopAfter` leaves it unfinished; `skipLast` completes without the last part. */
  async function upload(name, contentType, buf, { stopAfter, skipLast } = {}) {
    const c = await api("POST", "/api/files", { name, contentType, size: buf.length, lastModified: new Date().toISOString() });
    assert(c.status === 201, `create file (got ${c.status} ${JSON.stringify(c.data)})`);
    assert(c.data.recording.mode === "file" && c.data.recording.originalName === name, "file recording with original name");
    const id = c.data.recording.id;
    const mp = await api("POST", `/api/recordings/${id}/multipart/create`, {});
    assert(mp.status === 201, `multipart create (got ${mp.status} ${JSON.stringify(mp.data)})`);
    const partSize = Math.max(mp.data.partSizeHint, mp.data.minPartSize);
    const count = Math.ceil(buf.length / partSize);
    const parts = [];
    for (let n = 1; n <= count; n++) {
      if (stopAfter !== undefined && n > stopAfter) return { id, count };
      if (skipLast && n === count) break;
      const part = buf.subarray((n - 1) * partSize, Math.min(n * partSize, buf.length));
      const s = await api("POST", `/api/recordings/${id}/multipart/sign-part`, { partNumber: n, size: part.length });
      assert(s.status === 200, `sign part ${n} (got ${s.status} ${JSON.stringify(s.data)})`);
      const target = new URL(s.data.url, base).toString();
      const same = target.startsWith(base);
      const put = await fetch(target, { method: "PUT", headers: same ? { Cookie: cookie, Origin: base } : {}, body: part });
      assert(put.status === 200, `PUT part ${n} (got ${put.status} ${await put.text()})`);
      parts.push({ partNumber: n, etag: put.headers.get("etag"), size: part.length });
    }
    const done = await api("POST", `/api/recordings/${id}/multipart/complete`, { parts });
    return { id, count, done };
  }

  // ---- a 20 MiB + odd-byte "video" → 3 parts of 8/8/4 MiB+777
  const video = crypto.randomBytes(20 * 1024 * 1024 + 777);
  const vname = "Video gia đình 01.MOV";
  const v = await upload(vname, "video/quicktime", video);
  assert(v.count === 3, `3 parts (got ${v.count})`);
  assert(v.done.status === 200, `complete (got ${v.done.status} ${JSON.stringify(v.done.data)})`);
  const vr = v.done.data.recording;
  assert(vr.status === "completed" && vr.fileSize === video.length, `completed with the exact size (${vr.status}, ${vr.fileSize})`);
  await new Promise((r) => setTimeout(r, 1500));
  const vAfter = await api("GET", `/api/recordings/${v.id}`);
  assert(vAfter.data.recording.status === "completed" && vAfter.data.recording.validationStatus == null, "library file is not sent to ffprobe validation");
  const dl = await fetch(`${base}/api/recordings/${v.id}/download?redirect=1`, { headers: { Cookie: cookie } });
  assert(dl.status === 200, `download (got ${dl.status})`);
  assert(sha(Buffer.from(await dl.arrayBuffer())) === sha(video), "download is bit-identical");
  console.log("✓ video uploaded in 3 parts, bit-identical, not validated");

  // ---- a real JPEG made by ffmpeg → thumbnail works
  const { execFileSync } = await import("node:child_process");
  const jpgPath = path.join(work, "photo.jpg");
  execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=1200x900", "-frames:v", "1", "-y", jpgPath]);
  const jpg = fs.readFileSync(jpgPath);
  const p = await upload("Ảnh 1.jpg", "image/jpeg", jpg);
  assert(p.done.status === 200 && p.done.data.recording.fileSize === jpg.length, "photo completed");
  const th = await fetch(`${base}/api/recordings/${p.id}/thumbnail`, { headers: { Cookie: cookie } });
  assert(th.status === 200 && th.headers.get("content-type") === "image/jpeg", `photo thumbnail (got ${th.status})`);
  console.log("✓ photo uploaded with thumbnail");

  // ---- listed in the library
  const list = await api("GET", "/api/recordings");
  const ids = list.data.recordings.filter((r) => r.mode === "file").map((r) => r.id);
  assert(ids.includes(v.id) && ids.includes(p.id), "both files listed");

  // ---- missing last part → refused, still open, can be resumed by sending it
  const big = crypto.randomBytes(9 * 1024 * 1024);
  const m = await upload("thiếu phần.mp4", "video/mp4", big, { skipLast: true });
  assert(m.done.status === 409 && m.done.data.code === "SIZE_MISMATCH", `size mismatch refused (got ${m.done.status} ${JSON.stringify(m.done.data)})`);
  const mState = await api("GET", `/api/recordings/${m.id}`);
  assert(mState.data.recording.status === "uploading", "upload stays open after a refused complete");
  console.log("✓ incomplete upload refused (SIZE_MISMATCH) and kept open");

  // ---- other types refused
  const bad = await api("POST", "/api/files", { name: "x.pdf", contentType: "application/pdf", size: 10 });
  assert(bad.status === 400, `non-media refused (got ${bad.status})`);

  // ---- cross-origin create refused (CSRF)
  const xo = await fetch(`${base}/api/files`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://evil.example" }, body: JSON.stringify({ name: "a.mp4", contentType: "video/mp4", size: 10 }) });
  assert(xo.status === 403, `cross-origin refused (got ${xo.status})`);

  // ---- abort an unfinished upload, then delete the finished ones
  const a = await upload("huỷ.mp4", "video/mp4", big, { stopAfter: 1 });
  const ab = await api("POST", `/api/recordings/${a.id}/multipart/abort`, {});
  assert(ab.status === 200 && ab.data.recording.status === "aborted", "abort");
  for (const id of [v.id, p.id, m.id]) {
    if (id === m.id) await api("POST", `/api/recordings/${id}/multipart/abort`, {});
    const d = await api("DELETE", `/api/recordings/${id}`);
    assert(d.status === 200, `delete ${id} (got ${d.status} ${JSON.stringify(d.data)})`);
  }
  console.log("✓ abort and delete");
  console.log("WEB FILES E2E PASSED");
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  cleanup();
  if (!process.env.E2E_KEEP) fs.rmSync(work, { recursive: true, force: true });
}
