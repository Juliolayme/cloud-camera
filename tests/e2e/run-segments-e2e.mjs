/**
 * Segment-pipeline end-to-end test with a simulated native client (no iPhone needed):
 *   ffmpeg makes real fMP4/CMAF segments (init.mp4 + seg-*.m4s, 1080p60) →
 *   /api/v1 login (device tokens) → create recording → register/PUT/confirm each segment →
 *   heartbeat → HLS playlist while "live" → finish → server assembles (concat + ffmpeg remux) →
 *   ffprobe validation → PASS_1080P_60 → segments purged → delete.
 *
 * This proves the server side of the native design (ADR-0001/0002/0003/0004) and the exact HTTP
 * contract the iOS app implements. It proves nothing about AVFoundation on a real iPhone.
 *
 *   node tests/e2e/run-segments-e2e.mjs [seconds]      (E2E_BACKEND=s3 for the mock S3 server)
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const seconds = Number(process.argv[2] ?? 12);
const backend = process.env.E2E_BACKEND === "s3" ? "s3" : "local";
const work = fs.mkdtempSync(path.join(process.env.E2E_TMP ?? "/tmp", "cc-seg-e2e-"));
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
  SEGMENT_INTERVAL_SEC: "4",
  // public sign-up: tiny quota (~20 MiB) so the e2e can hit it; 6 sign-ups per IP per hour
  SELF_SIGNUP_QUOTA_GB: "0.01953125",
  SIGNUP_PER_IP_PER_HOUR: "6",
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
const sh = (cmd, args) => new Promise((res, rej) => { const c = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] }); let e = ""; c.stderr.on("data", (d) => (e += d)); c.on("close", (code) => (code === 0 ? res() : rej(new Error(`${cmd} ${code}: ${e.slice(-800)}`)))); });
const base = `http://localhost:${APP_PORT}`;
const assert = (cond, msg) => { if (!cond) throw new Error(`ASSERT: ${msg}`); };

try {
  if (backend === "s3") {
    run("node", ["tests/mock-s3/server.mjs", path.join(work, "s3"), String(S3_PORT)]);
    await waitFor(`http://127.0.0.1:${S3_PORT}/cloud-camera?uploads`);
  }
  console.log(`backend: ${backend}`);

  // ---- synthetic fMP4 segments exactly as the iOS writer produces them (init + N media, keyframe at each boundary)
  const segDir = path.join(work, "segments");
  fs.mkdirSync(segDir, { recursive: true });
  await sh("ffmpeg", [
    "-v", "error", "-y",
    "-f", "lavfi", "-i", `testsrc2=size=1920x1080:rate=60`,
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
    "-t", String(seconds),
    "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "6M", "-g", "240", "-keyint_min", "240", "-sc_threshold", "0", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k",
    "-f", "hls", "-hls_time", "4", "-hls_segment_type", "fmp4", "-hls_playlist_type", "vod", "-hls_flags", "independent_segments",
    "-hls_fmp4_init_filename", "init.mp4", "-hls_segment_filename", path.join(segDir, "seg-%05d.m4s"),
    path.join(segDir, "out.m3u8"),
  ]);
  const media = fs.readdirSync(segDir).filter((f) => /^seg-\d{5}\.m4s$/.test(f)).sort();
  assert(media.length >= 2, "ffmpeg produced at least two media segments");
  console.log(`segments: init.mp4 + ${media.length} media`);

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

  const bad = await api("POST", "/api/v1/auth/login", { username: "tester", password: "wrong", device });
  assert(bad.status === 401, "wrong password → 401");
  const login = await api("POST", "/api/v1/auth/login", { username: "tester", password: "tester-password-123", device });
  assert(login.status === 200, `login 200 (got ${login.status} ${JSON.stringify(login.data)})`);
  let { accessToken, refreshToken } = login.data.tokens;
  assert(login.data.device.id === device.deviceId, "device registered");

  // refresh rotation + reuse detection
  const rf = await api("POST", "/api/v1/auth/refresh", { refreshToken });
  assert(rf.status === 200, "refresh ok");
  const reuse = await api("POST", "/api/v1/auth/refresh", { refreshToken });
  assert(reuse.status === 401 && reuse.data.code === "REFRESH_REUSED", "reused refresh token rejected");
  // family revoked → log in again
  const me0 = await api("GET", "/api/v1/me", undefined, rf.data.tokens.accessToken);
  assert(me0.status === 401, "access token of revoked family rejected");
  const login2 = await api("POST", "/api/v1/auth/login", { username: "tester", password: "tester-password-123", device });
  ({ accessToken, refreshToken } = login2.data.tokens);
  const me = await api("GET", "/api/v1/me", undefined, accessToken);
  assert(me.status === 200 && me.data.device.id === device.deviceId, "me with bearer");
  // bearer POST without Origin must pass (no CSRF for tokens); cookie-less POST without token must fail
  const noAuth = await api("POST", "/api/v1/recordings", {});
  assert(noAuth.status === 401, "no token → 401");

  const created = await api("POST", "/api/v1/recordings", {
    width: 1920, height: 1080, targetFps: 60, videoBitrate: 6_000_000, audio: true,
    clientInfo: { model: device.model, osVersion: device.osVersion, appVersion: device.appVersion, qualityMode: "1080p60", codec: "avc1" },
  }, accessToken);
  assert(created.status === 201, `create recording (got ${created.status} ${JSON.stringify(created.data)})`);
  const rec = created.data.recording;
  assert(rec.mode === "segments" && created.data.segmentIntervalSec === 4, "segment mode + interval from server");
  console.log("recording", rec.id);

  const files = [{ seq: 0, kind: "init", file: path.join(segDir, "init.mp4") }, ...media.map((f, i) => ({ seq: i + 1, kind: "media", file: path.join(segDir, f) }))];
  let uploadedBytes = 0;
  const uploadSegment = async (f) => {
    const size = fs.statSync(f.file).size;
    const reg = await api("POST", `/api/v1/recordings/${rec.id}/segments`, { seq: f.seq, kind: f.kind, size, durationMs: f.kind === "media" ? 4000 : 0 }, accessToken);
    assert(reg.status === 201, `register seg ${f.seq} (got ${reg.status} ${JSON.stringify(reg.data)})`);
    const up = reg.data.upload;
    const url = up.url.startsWith("http") ? up.url : base + up.url;
    const put = await fetch(url, {
      method: up.method,
      headers: { ...up.headers, "Content-Length": String(size), ...(url.startsWith(base) ? { Authorization: `Bearer ${accessToken}` } : {}) },
      body: fs.createReadStream(f.file),
      duplex: "half",
    });
    assert(put.status === 200, `PUT seg ${f.seq} → ${put.status} ${await put.text()}`);
    const conf = await api("POST", `/api/v1/recordings/${rec.id}/segments/${f.seq}/confirm`, { etag: put.headers.get("etag") ?? undefined }, accessToken);
    assert(conf.status === 200 && conf.data.segment.status === "verified", `confirm seg ${f.seq} (${conf.status} ${JSON.stringify(conf.data)})`);
    uploadedBytes += size;
  };

  // wrong size must be refused at confirm/PUT
  {
    const size = fs.statSync(files[1].file).size;
    const reg = await api("POST", `/api/v1/recordings/${rec.id}/segments`, { seq: 1, kind: "media", size: size + 7 }, accessToken);
    assert(reg.status === 201, "register with wrong size");
    const url = reg.data.upload.url.startsWith("http") ? reg.data.upload.url : base + reg.data.upload.url;
    const put = await fetch(url, { method: "PUT", headers: { ...reg.data.upload.headers, "Content-Length": String(size), Authorization: `Bearer ${accessToken}` }, body: fs.createReadStream(files[1].file), duplex: "half" });
    if (backend === "local") {
      assert(put.status !== 200, `size mismatch PUT refused (${put.status})`);
    } else {
      // A real S3 rejects the PUT (Content-Length is in the signature); the mock does not verify
      // signatures, so the server-side HEAD check at confirm must catch the mismatch instead.
      const conf = await api("POST", `/api/v1/recordings/${rec.id}/segments/1/confirm`, {}, accessToken);
      assert(conf.status === 409 && conf.data.code === "SIZE_MISMATCH", `confirm refuses wrong size (${conf.status} ${JSON.stringify(conf.data)})`);
    }
  }

  await uploadSegment(files[0]);
  await uploadSegment(files[1]);
  const hb = await api("POST", `/api/v1/recordings/${rec.id}/heartbeat`, { elapsedMs: 4000, measuredFps: 59.9, pendingBytes: 0, pendingSegments: 0, uploadedBytes, uploadMbps: 40, thermalState: "nominal", network: "wifi", batteryLevel: 0.8, lastSegmentSeq: 1 }, accessToken);
  assert(hb.status === 200, "heartbeat ok");

  // live playlist after the first segment
  const pb = await api("GET", `/api/v1/recordings/${rec.id}/playback`, undefined, accessToken);
  assert(pb.status === 200 && pb.data.type === "hls" && pb.data.live === true, `live playback is hls (${JSON.stringify(pb.data)})`);
  const pl = await api("GET", `/api/v1/recordings/${rec.id}/playlist.m3u8`, undefined, accessToken);
  assert(pl.status === 200 && /#EXT-X-MAP:URI=/.test(pl.data) && (pl.data.match(/#EXTINF/g) ?? []).length === 1 && !/ENDLIST/.test(pl.data), "live playlist has init + 1 segment, no ENDLIST");
  console.log("live playlist:\n" + pl.data);

  // the admin sees it as live (cookie session on the web)
  const loginWeb = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ username: "tester", password: "tester-password-123" }) });
  const cookie = loginWeb.headers.get("set-cookie").split(";")[0];
  const adminLive = await fetch(`${base}/api/admin/live`, { headers: { Cookie: cookie } }).then((r) => r.json());
  assert(adminLive.recordings.some((r) => r.id === rec.id && r.liveStats?.measuredFps === 59.9), "admin live monitor shows heartbeat");
  assert(adminLive.devices.some((d) => d.id === device.deviceId && d.model === "iPhone12,1" && d.revoked === false), "admin live lists the device");
  // web (cookie) session can fetch the live playlist + a segment for the admin HLS player
  const plWeb = await fetch(`${base}/api/v1/recordings/${rec.id}/playlist.m3u8`, { headers: { Cookie: cookie } });
  assert(plWeb.status === 200, "playlist via cookie session");
  const segWeb = await fetch(`${base}/api/v1/recordings/${rec.id}/segments/0/blob`, { headers: { Cookie: cookie }, redirect: "manual" });
  assert(segWeb.status === 200 || segWeb.status === 302, `init segment via cookie session (${segWeb.status})`);
  const pbWeb = await fetch(`${base}/api/v1/recordings/${rec.id}/playback`, { headers: { Cookie: cookie } }).then((r) => r.json());
  assert(pbWeb.type === "hls" && pbWeb.live === true, "playback = live hls for the web player");
  const devList = await fetch(`${base}/api/admin/devices`, { headers: { Cookie: cookie } }).then((r) => r.json());
  assert(devList.devices.some((d) => d.id === device.deviceId), "admin devices list");

  for (const f of files.slice(2)) await uploadSegment(f);
  // re-registering a verified segment reports alreadyVerified
  const again = await api("POST", `/api/v1/recordings/${rec.id}/segments`, { seq: 1, kind: "media", size: 1 }, accessToken);
  assert(again.status === 200 && again.data.alreadyVerified === true, "idempotent register");

  const fin = await api("POST", `/api/v1/recordings/${rec.id}/finish`, { segmentCount: media.length, durationMs: seconds * 1000 }, accessToken);
  assert(fin.status === 200 && fin.data.assembling === true, `finish → assembling (${JSON.stringify(fin.data)})`);

  let detail;
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    detail = (await api("GET", `/api/v1/recordings/${rec.id}`, undefined, accessToken)).data;
    if (["validated", "failed"].includes(detail.recording.status)) break;
  }
  const r = detail.recording;
  console.log("final:", JSON.stringify({ status: r.status, validation: r.validationStatus, fileSize: r.fileSize, duration: r.duration, partial: r.partial, fps: r.validationReport?.video?.measuredFps, reasons: r.validationReport?.reasons, err: r.errorMessage }));
  assert(r.status === "validated", `assembled + validated (status ${r.status}, ${r.errorMessage})`);
  assert(r.validationStatus === "PASS_1080P_60", `verdict PASS_1080P_60 (got ${r.validationStatus})`);
  assert(r.partial === false, "not partial");
  assert(Math.abs(r.validationReport.video.measuredFps - 60) < 1, "measured ~60 fps");
  assert(detail.segments.every((s) => s.status === "purged"), "segments purged after validation");

  const pb2 = await api("GET", `/api/v1/recordings/${rec.id}/playback`, undefined, accessToken);
  assert(pb2.data.type === "mp4", "playback now mp4");
  const dl = await fetch(`${base}${pb2.data.url}`, { headers: { Authorization: `Bearer ${accessToken}`, Range: "bytes=0-99" } });
  assert(dl.status === 206, `download range (${dl.status})`);

  // admin dashboard: thumbnail (ffmpeg, cached), guest account with a 3-char password, filter by account
  const th = await fetch(`${base}/api/recordings/${rec.id}/thumbnail`, { headers: { Cookie: cookie } });
  const thBytes = new Uint8Array(await th.arrayBuffer());
  assert(th.status === 200 && th.headers.get("content-type") === "image/jpeg" && thBytes[0] === 0xff && thBytes[1] === 0xd8, `thumbnail is a JPEG (${th.status})`);
  const th2 = await fetch(`${base}/api/recordings/${rec.id}/thumbnail`, { headers: { Cookie: cookie } });
  assert(th2.status === 200, "cached thumbnail served again");
  assert((await fetch(`${base}/api/recordings/${rec.id}/thumbnail`)).status === 401, "thumbnail needs a login");
  const adminPost = (body) => fetch(`${base}/api/admin/users`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: base }, body: JSON.stringify(body) });
  assert((await adminPost({ username: "khach1", password: "ab", role: "guest" })).status === 400, "guest password < 3 refused");
  assert((await adminPost({ username: "staff9", password: "abc", role: "user" })).status === 400, "staff password < 4 refused");
  const g = await adminPost({ username: "khach1", password: "abc", role: "guest" });
  const gData = await g.json();
  assert(g.status === 201 && gData.user.role === "guest", `guest created (${g.status} ${JSON.stringify(gData)})`);
  assert((await adminPost({ username: "KHACH1", password: "abc", role: "guest" })).status === 409, "duplicate username refused");
  const gLogin = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ username: "khach1", password: "abc" }) });
  assert(gLogin.status === 200, `guest logs in with 3-char password (${gLogin.status})`);
  const gCookie = gLogin.headers.get("set-cookie").split(";")[0];
  assert((await fetch(`${base}/api/recordings/${rec.id}/thumbnail`, { headers: { Cookie: gCookie } })).status === 404, "guest cannot see others' thumbnails");
  assert((await fetch(`${base}/api/admin/users`, { headers: { Cookie: gCookie } })).status === 403, "guest is not admin");
  const mine = await fetch(`${base}/api/admin/recordings?user=${login.data.user.id}`, { headers: { Cookie: cookie } }).then((r) => r.json());
  const guestRecs = await fetch(`${base}/api/admin/recordings?user=${gData.user.id}`, { headers: { Cookie: cookie } }).then((r) => r.json());
  assert(mine.recordings.some((x) => x.id === rec.id) && guestRecs.recordings.length === 0, "admin filter by account");

  // admin revokes the device: bearer + refresh die, re-login on that device is refused until re-enabled
  const rv = await fetch(`${base}/api/admin/devices/${device.deviceId}`, { method: "PATCH", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: base }, body: JSON.stringify({ revoked: true }) }).then((r) => r.json());
  assert(rv.device?.revoked === true, "admin revoke device");
  assert((await api("GET", "/api/v1/me", undefined, accessToken)).status === 401, "revoked device: access token rejected");
  assert((await api("POST", "/api/v1/auth/refresh", { refreshToken })).status === 401, "revoked device: refresh rejected");
  const loginRevoked = await api("POST", "/api/v1/auth/login", { username: "tester", password: "tester-password-123", device });
  assert(loginRevoked.status === 403 || loginRevoked.status === 401, `revoked device cannot log in (${loginRevoked.status})`);
  const un = await fetch(`${base}/api/admin/devices/${device.deviceId}`, { method: "PATCH", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: base }, body: JSON.stringify({ revoked: false }) }).then((r) => r.json());
  assert(un.device?.revoked === false, "admin re-enables device");
  const login3 = await api("POST", "/api/v1/auth/login", { username: "tester", password: "tester-password-123", device });
  assert(login3.status === 200, "re-enabled device logs in again");
  accessToken = login3.data.tokens.accessToken;

  // logout revokes the device tokens
  const lo = await api("POST", "/api/v1/auth/logout", {}, accessToken);
  assert(lo.status === 200 && (await api("GET", "/api/v1/me", undefined, accessToken)).status === 401, "logout revokes access token");

  // admin delete removes final + rows
  const del = await fetch(`${base}/api/recordings/${rec.id}`, { method: "DELETE", headers: { Cookie: cookie, Origin: base } });
  assert(del.status === 200, "admin delete");
  if (backend === "local") {
    const left = fs.existsSync(path.join(work, "videos", "objects")) ? fs.readdirSync(path.join(work, "videos", "objects"), { recursive: true }).filter((f) => /\.(mp4|m4s)$/.test(String(f))) : [];
    assert(left.length === 0, `no objects left on disk (${left})`);
  }
  // ---------- public App Store release: sign-up, quota, device hand-over, account deletion ----------
  const MB = 1024 * 1024;
  // own client IP so this section has its own login/sign-up rate-limit buckets
  const X = { "X-Forwarded-For": "10.0.0.2" };
  const apiX = (m, p, b, t) => api(m, p, b, t, X);
  const dev2 = { deviceId: crypto.randomUUID(), model: "iPhone16,2", osVersion: "18.1", appVersion: "0.1.0 (6)" };
  // sign-up attempts below: 1 weak pw, 2 ok, 3 duplicate, 4 bad name (+ web sign-up 5, extra 6, 7th is rate limited)
  assert((await apiX("POST", "/api/v1/auth/register", { username: "an.nguyen", password: "abc", device: dev2 })).status === 400, "sign-up: password < 4 refused");
  const reg = await apiX("POST", "/api/v1/auth/register", { username: "an.nguyen", password: "abcd", device: dev2 });
  assert(reg.status === 201 && reg.data.user.role === "user" && reg.data.tokens?.accessToken, `sign-up returns tokens (${reg.status} ${JSON.stringify(reg.data)})`);
  assert((await apiX("POST", "/api/v1/auth/register", { username: "AN.NGUYEN", password: "abcd", device: dev2 })).status === 409, "sign-up: duplicate name (case-insensitive) refused");
  assert((await apiX("POST", "/api/v1/auth/register", { username: "x", password: "abcd", device: dev2 })).status === 400, "sign-up: bad username refused");
  let tA = reg.data.tokens.accessToken;
  const anId = reg.data.user.id;
  const meA = await apiX("GET", "/api/v1/me", undefined, tA);
  assert(meA.data.storage?.quotaBytes === 20 * MB && meA.data.storage.usedBytes === 0, `quota reported (${JSON.stringify(meA.data.storage)})`);
  const big = await apiX("POST", "/api/v1/files", { name: "big.mov", contentType: "video/quicktime", size: 30 * MB, mediaType: "video" }, tA);
  assert(big.status === 413 && big.data.code === "QUOTA_EXCEEDED" && /dung lượng/.test(big.data.error), `over-quota upload refused with a clear message (${big.status} ${JSON.stringify(big.data)})`);
  // a small library upload goes through and is counted
  const smallPath = path.join(work, "small.mp4");
  await sh("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=30", "-t", "2", "-c:v", "mpeg4", "-y", smallPath]);
  const smallSize = fs.statSync(smallPath).size;
  const cf = await apiX("POST", "/api/v1/files", { name: "small.mp4", contentType: "video/mp4", size: smallSize, mediaType: "video" }, tA);
  assert(cf.status === 201, `small file accepted (${cf.status} ${JSON.stringify(cf.data)})`);
  const fid = cf.data.recording.id;
  const fr = await apiX("POST", `/api/v1/recordings/${fid}/segments`, { seq: 1, kind: "media", size: smallSize }, tA);
  const furl = fr.data.upload.url.startsWith("http") ? fr.data.upload.url : base + fr.data.upload.url;
  const fput = await fetch(furl, { method: "PUT", headers: { ...fr.data.upload.headers, "Content-Length": String(smallSize), Authorization: `Bearer ${tA}` }, body: fs.readFileSync(smallPath) });
  assert(fput.status === 200, `PUT small file (${fput.status})`);
  assert((await apiX("POST", `/api/v1/recordings/${fid}/segments/1/confirm`, {}, tA)).status === 200, "confirm small file");
  assert((await apiX("POST", `/api/v1/recordings/${fid}/finish`, { segmentCount: 1 }, tA)).status === 200, "finish small file");
  let fdone = null;
  for (let i = 0; i < 60 && !fdone; i++) {
    const d = await apiX("GET", `/api/v1/recordings/${fid}`, undefined, tA);
    if (d.data?.recording?.status === "completed") fdone = d.data.recording; else await new Promise((res) => setTimeout(res, 500));
  }
  assert(fdone, "small file assembled");
  assert((await apiX("GET", "/api/v1/me", undefined, tA)).data.storage.usedBytes === smallSize, "usage counts the file");
  const anThumb = await fetch(`${base}/api/recordings/${fid}/thumbnail`, { headers: { Authorization: `Bearer ${tA}` } });
  assert(anThumb.status === 200, `owner gets the thumbnail (${anThumb.status})`);
  const anDir = path.join(work, "videos", "objects", "files", anId);
  if (backend === "local") assert(fs.existsSync(anDir), "user files on disk");

  // another account signing in on the same phone takes the device over (no DEVICE_OWNED dead end)
  const takeover = await apiX("POST", "/api/v1/auth/login", { username: "tester", password: "tester-password-123", device: dev2 });
  assert(takeover.status === 200, `other account can sign in on the same phone (${takeover.status} ${JSON.stringify(takeover.data)})`);
  assert((await apiX("GET", "/api/v1/me", undefined, tA)).status === 401, "previous account's tokens on that phone ended");
  await apiX("POST", "/api/v1/auth/logout", {}, takeover.data.tokens.accessToken);
  const back = await apiX("POST", "/api/v1/auth/login", { username: "an.nguyen", password: "abcd", device: dev2 });
  assert(back.status === 200, "user signs back in on the phone");
  tA = back.data.tokens.accessToken;

  // web sign-up + deletion with a cookie session (CSRF: Origin required)
  const wreg = await fetch(`${base}/api/auth/register`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, ...X }, body: JSON.stringify({ username: "webuser", password: "wxyz" }) });
  assert(wreg.status === 201, `web sign-up (${wreg.status})`);
  const wCookie = wreg.headers.get("set-cookie").split(";")[0];
  assert((await fetch(`${base}/api/v1/me`, { method: "DELETE", headers: { Cookie: wCookie } })).status === 403, "web delete needs same-origin");
  assert((await fetch(`${base}/api/v1/me`, { method: "DELETE", headers: { Cookie: wCookie, Origin: base } })).status === 200, "web account deleted");
  assert((await fetch(`${base}/api/auth/me`, { headers: { Cookie: wCookie } }).then((r) => r.json())).user === null, "web session gone");
  assert((await apiX("POST", "/api/v1/auth/register", { username: "sixth", password: "abcd", device: { ...dev2, deviceId: crypto.randomUUID() } })).status === 201, "6th sign-up allowed");
  assert((await apiX("POST", "/api/v1/auth/register", { username: "seventh", password: "abcd", device: { ...dev2, deviceId: crypto.randomUUID() } })).status === 429, "sign-up rate limited per IP");

  // the last admin cannot delete itself; the user can
  const lastAdmin = await fetch(`${base}/api/v1/me`, { method: "DELETE", headers: { Cookie: cookie, Origin: base } });
  assert(lastAdmin.status === 409 && (await lastAdmin.json()).code === "LAST_ADMIN", "last admin cannot delete itself");
  const delMe = await apiX("DELETE", "/api/v1/me", {}, tA);
  assert(delMe.status === 200 && delMe.data.deleted === true, `account deleted (${delMe.status} ${JSON.stringify(delMe.data)})`);
  assert((await apiX("GET", "/api/v1/me", undefined, tA)).status === 401, "deleted account's token rejected");
  assert((await apiX("POST", "/api/v1/auth/login", { username: "an.nguyen", password: "abcd", device: dev2 })).status === 401, "deleted account cannot sign in");
  const usersAfter = await fetch(`${base}/api/admin/users`, { headers: { Cookie: cookie } }).then((r) => r.json());
  assert(!usersAfter.users.some((u) => u.id === anId), "user row gone");
  assert((await fetch(`${base}/api/recordings/${fid}`, { headers: { Cookie: cookie } })).status === 404, "user's recordings gone");
  if (backend === "local") {
    const leftFiles = fs.existsSync(anDir) ? fs.readdirSync(anDir, { recursive: true }).filter((f) => fs.statSync(path.join(anDir, String(f))).isFile()) : [];
    assert(leftFiles.length === 0, `user's files removed from disk (${leftFiles})`);
    assert(!fs.existsSync(path.join(work, "videos", "thumbs", `${fid}.jpg`)), "thumbnail removed");
  }
  const audits = await fetch(`${base}/api/admin/audit`, { headers: { Cookie: cookie } }).then((r) => r.json());
  assert(audits.entries.some((e) => e.action === "auth.register") && audits.entries.some((e) => e.action === "account.delete"), "sign-up and deletion audited");

  // admin sets a guest's password; the guest is signed out everywhere and can use the new one
  const setPw = (pw) => fetch(`${base}/api/admin/users/${gData.user.id}/password`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: base }, body: JSON.stringify({ password: pw }) });
  assert((await setPw("xy")).status === 400, "admin set-password enforces the minimum");
  assert((await setPw("new")).status === 200, "admin sets guest password");
  assert((await fetch(`${base}/api/auth/me`, { headers: { Cookie: gCookie } }).then((r) => r.json())).user === null, "guest signed out after reset");
  const gNew = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, ...X }, body: JSON.stringify({ username: "khach1", password: "new" }) });
  assert(gNew.status === 200, "guest signs in with the new password");

  console.log(`\nartifacts in ${work}\nSEGMENTS E2E OK — ${media.length} segments, ${r.fileSize} B, ${r.validationStatus}`);
  process.exit(0);
} catch (e) {
  console.error("SEGMENTS E2E ERROR:", e);
  process.exit(1);
}
