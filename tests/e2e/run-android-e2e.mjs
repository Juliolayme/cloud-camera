/**
 * Android segment e2e (runs inside the CI emulator job, after `npm run build`):
 *   test server on the runner (local storage, SEGMENT_INTERVAL_SEC=2) → user "droid" →
 *   `./gradlew :app:connectedDebugAndroidTest` with the server passed as instrumentation args, so
 *   AndroidSegmentsE2ETest records 6 s of 1080p60 + AAC with the emulator's MediaCodec encoders through the
 *   app's Muxer → LocalStore → Uploader (register/PUT/confirm/finish) at http://10.0.2.2:3000, and
 *   AccountE2ETest signs up, uploads a photo with FileUploads and deletes the account from Settings →
 *   this script waits for assembly and checks the server's ffprobe verdict (PASS_1080P_60) and the
 *   assembled file itself (h264 + aac, 1920x1080, 60 fps, rotation -90 = portrait back camera).
 *
 * It runs the emulator's software encoder, not a phone camera: it proves the container, upload and server
 * path for Android-made segments, not what a given phone's camera delivers.
 *
 *   node tests/e2e/run-android-e2e.mjs [gradle args…]     (run from the repo root; needs an emulator/device)
 */
import { spawn, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const work = fs.mkdtempSync(path.join(process.env.E2E_TMP ?? "/tmp", "cc-android-e2e-"));
const APP_PORT = 3000;
const USER = "droid";
const PASS = "droid-password-123";
const env = {
  ...process.env,
  NODE_ENV: "production",
  STORAGE_BACKEND: "local",
  VIDEO_STORAGE_DIR: path.join(work, "videos"),
  DISK_RESERVE_BYTES: "0",
  SESSION_SECRET: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  APP_ORIGIN: `http://localhost:${APP_PORT}`,
  DATABASE_PATH: path.join(work, "e2e.db"),
  VALIDATION_TMP_DIR: path.join(work, "validate"),
  ASSEMBLY_TMP_DIR: path.join(work, "assemble"),
  VALIDATION_AUTO: "true",
  SEGMENT_INTERVAL_SEC: "2",
};
const children = [];
function run(cmd, args, opts = {}) {
  const c = spawn(cmd, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true, ...opts });
  c.stdout.on("data", (d) => process.stdout.write(`[${args[0] ?? cmd}] ${d}`));
  c.stderr.on("data", (d) => process.stderr.write(`[${args[0] ?? cmd}] ${d}`));
  children.push(c);
  return c;
}
async function waitFor(url, ms = 60000) {
  const t0 = Date.now();
  for (;;) {
    try { const r = await fetch(url); if (r.status < 500) return; } catch {}
    if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${url}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}
function cleanup() { for (const c of children) { try { process.kill(-c.pid, "SIGTERM"); } catch {} } }
process.on("exit", cleanup);
const assert = (cond, msg) => { if (!cond) throw new Error(`ASSERT: ${msg}`); };
const base = `http://localhost:${APP_PORT}`;

try {
  await new Promise((resolve, reject) => {
    const c = spawn("npx", ["tsx", "--conditions=react-server", "scripts/create-user.ts", USER, "--admin"], { cwd: root, env: { ...env, CC_USER_PASSWORD: PASS }, stdio: "inherit" });
    c.on("exit", (code) => (code === 0 ? resolve() : reject(new Error("create-user failed"))));
  });
  // A fake "newer build" for AppUpdaterE2ETest: /download/android and /download/android/version.
  const dlDir = path.join(path.dirname(env.DATABASE_PATH), "downloads");
  fs.mkdirSync(dlDir, { recursive: true });
  const fakeApk = crypto.randomBytes(300_000);
  fs.writeFileSync(path.join(dlDir, "cloud-camera-android.apk"), fakeApk);
  fs.writeFileSync(path.join(dlDir, "cloud-camera-android.json"), JSON.stringify({
    versionCode: 999999, versionName: "9.9.9-e2e", size: fakeApk.length,
    sha256: crypto.createHash("sha256").update(fakeApk).digest("hex"),
  }));
  run("npx", ["next", "start", "-p", String(APP_PORT)]);
  await waitFor(`${base}/login`);
  console.log("server up");

  // ---- the Android side (emulator reaches the runner's localhost as 10.0.2.2)
  const extra = process.argv.slice(2);
  const gradle = spawn("./gradlew", [
    "--no-daemon", ":app:connectedDebugAndroidTest",
    `-Pandroid.testInstrumentationRunnerArguments.ccBaseUrl=http://10.0.2.2:${APP_PORT}`,
    `-Pandroid.testInstrumentationRunnerArguments.ccUser=${USER}`,
    `-Pandroid.testInstrumentationRunnerArguments.ccPass=${PASS}`,
    ...extra,
  ], { cwd: path.join(root, "android"), stdio: "inherit" });
  const code = await new Promise((r) => gradle.on("exit", r));
  assert(code === 0, `connectedDebugAndroidTest exit ${code}`);

  // ---- server verdict for what the app uploaded
  const login = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: USER, password: PASS, device: { deviceId: "0b0e2e00-0000-4000-8000-000000000001", model: "checker", osVersion: "n/a", appVersion: "e2e" } }),
  }).then((r) => r.json());
  const auth = { Authorization: `Bearer ${login.tokens.accessToken}` };
  let rec;
  for (let i = 0; i < 120; i++) {
    const list = await fetch(`${base}/api/v1/recordings`, { headers: auth }).then((r) => r.json());
    rec = list.recordings.find((r) => r.mode !== "file");
    if (rec && (["failed", "aborted"].includes(rec.status) || (rec.status === "validated" && rec.validationStatus))) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  assert(rec, "a recording exists for the Android user");
  console.log("final:", JSON.stringify({ status: rec.status, validation: rec.validationStatus, segments: rec.segmentCount, verified: rec.segmentsVerified, fps: rec.validationReport?.video?.measuredFps, size: `${rec.width}x${rec.height}`, reasons: rec.validationReport?.reasons, err: rec.errorMessage }));
  assert(rec.status === "validated", `status validated (got ${rec.status})`);
  assert(rec.validationStatus === "PASS_1080P_60", `verdict PASS_1080P_60 (got ${rec.validationStatus})`);
  assert(rec.partial !== true, "not partial");
  assert(rec.segmentCount >= 3, `≥3 segments (got ${rec.segmentCount})`);

  // ---- the assembled file itself
  const file = path.join(work, "assembled.mp4");
  const dl = await fetch(`${base}/api/recordings/${rec.id}/download`, { headers: auth });
  assert(dl.status === 200, `download 200 (got ${dl.status})`);
  fs.writeFileSync(file, Buffer.from(await dl.arrayBuffer()));
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-count_packets", "-show_streams", "-show_format", "-of", "json", file]).toString());
  const v = probe.streams.find((s) => s.codec_type === "video");
  const a = probe.streams.find((s) => s.codec_type === "audio");
  const rotation = v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? Number(v.tags?.rotate ?? 0) * -1;
  console.log("ffprobe:", JSON.stringify({ codec: v.codec_name, w: v.width, h: v.height, r: v.r_frame_rate, packets: v.nb_read_packets, rotation, audio: a?.codec_name, rate: a?.sample_rate, duration: probe.format.duration }));
  assert(v.codec_name === "h264", "h264");
  assert(v.width === 1920 && v.height === 1080, "1920x1080 coded");
  assert(v.r_frame_rate === "60/1", `60 fps (got ${v.r_frame_rate})`);
  assert(Number(v.nb_read_packets) >= 355, `~360 frames (got ${v.nb_read_packets})`);
  assert(rotation === -90, `rotation -90 (got ${rotation})`);
  assert(a?.codec_name === "aac" && a.sample_rate === "48000", "AAC 48 kHz track");
  assert(Math.abs(Number(probe.format.duration) - 6) < 0.25, `duration ≈ 6 s (got ${probe.format.duration})`);
  console.log(`\nANDROID E2E OK — ${rec.segmentCount} segments, ${rec.validationStatus}`);
  process.exit(0);
} catch (e) {
  console.error(e);
  console.error(`artifacts in ${work}`);
  process.exit(1);
}
