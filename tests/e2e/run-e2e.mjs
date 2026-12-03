/**
 * End-to-end smoke test on desktop Chromium with a fake camera:
 *   production Next.js server + mock S3 + Playwright → record ~N seconds → multipart upload → complete → ffprobe.
 *
 * This proves the pipeline works (API, presigned PUT, ETag, complete, validation). It does NOT
 * prove anything about iPhone Safari, which must be tested on a real device (docs/IPHONE-TEST.md).
 *
 *   node tests/e2e/run-e2e.mjs [seconds]
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
// Playwright may be installed globally (CI image) rather than in the project.
const { chromium } = (() => { try { return require("playwright"); } catch { return require("/opt/node-tools/node_modules/playwright"); } })();

const root = process.cwd();
const seconds = Number(process.argv[2] ?? 60);
const backend = process.env.E2E_BACKEND === "s3" ? "s3" : "local"; // E2E_BACKEND=s3 uses the mock S3 server
const work = fs.mkdtempSync(path.join(process.env.E2E_TMP ?? "/tmp", "cc-e2e-"));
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
  R2_BIND_PART_SIZE: "true",
  SESSION_SECRET: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  APP_ORIGIN: `http://localhost:${APP_PORT}`,
  DATABASE_PATH: path.join(work, "e2e.db"),
  VALIDATION_TMP_DIR: path.join(work, "validate"),
  VALIDATION_AUTO: "true",
};

const children = [];
function run(cmd, args, opts = {}) {
  // detached + kill(-pid) so `npx next start` and its children all die on cleanup.
  const c = spawn(cmd, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true, ...opts });
  c.stdout.on("data", (d) => process.stdout.write(`[${path.basename(cmd)} ${args[0] ?? ""}] ${d}`));
  c.stderr.on("data", (d) => process.stderr.write(`[${path.basename(cmd)} ${args[0] ?? ""}] ${d}`));
  children.push(c);
  return c;
}
function waitFor(url, ms = 30000) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const r = await fetch(url);
        if (r.status < 500) return resolve();
      } catch {}
      if (Date.now() - t0 > ms) return reject(new Error(`timeout waiting for ${url}`));
      setTimeout(tick, 500);
    };
    tick();
  });
}
function cleanup() {
  for (const c of children) {
    try { process.kill(-c.pid, "SIGTERM"); } catch {}
    try { c.kill("SIGTERM"); } catch {}
  }
}
process.on("exit", cleanup);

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
  await waitFor(`http://localhost:${APP_PORT}/login`, 60000);

  const browser = await chromium.launch({
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream=fps=60",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 1, permissions: ["camera", "microphone"] });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") console.log(`[browser:${m.type()}] ${m.text()}`); });

  await page.goto(`http://localhost:${APP_PORT}/login`);
  await page.fill('input[placeholder="Tên đăng nhập"]', "tester");
  await page.fill('input[placeholder="Mật khẩu"]', "tester-password-123");
  await page.click('button[type="submit"]');
  await page.waitForURL(`http://localhost:${APP_PORT}/`);
  const csp = (await fetch(`http://localhost:${APP_PORT}/login`)).headers.get("content-security-policy") ?? "";
  if (backend === "s3" && !csp.includes(`http://127.0.0.1:${S3_PORT}`)) throw new Error(`CSP missing R2 endpoint: ${csp}`);
  console.log("CSP ok:", csp.split(";").find((d) => d.trim().startsWith("connect-src")).trim());
  await page.getByRole("button", { name: /Bắt đầu quay/ }).waitFor({ timeout: 30000 });
  await page.screenshot({ path: path.join(work, "01-ready.png") });

  await page.getByRole("button", { name: /Bắt đầu quay/ }).click();
  await page.getByRole("button", { name: /Dừng & lưu/ }).waitFor({ timeout: 30000 });
  console.log(`recording for ${seconds}s…`);
  await page.waitForTimeout(seconds * 1000);
  await page.screenshot({ path: path.join(work, "02-recording.png") });
  await page.getByRole("button", { name: /Dừng & lưu/ }).click();

  await page.getByText(/Đã lưu thành công lên Cloud|Thất bại/).waitFor({ timeout: 180000 });
  const failed = await page.getByText(/^Thất bại$/).count();
  await page.screenshot({ path: path.join(work, "03-done.png") });

  // Wait for validation to finish (status polled by the page every 5 s).
  await page.getByText(/đã xác minh|không đạt 60|Dưới mục tiêu|Không kiểm tra được/).waitFor({ timeout: 180000 }).catch(() => {});
  await page.screenshot({ path: path.join(work, "04-validated.png") });

  // Logs live in the info sheet (ⓘ button, bottom-left) of the camera UI.
  await page.getByRole("button", { name: /Thông tin & nhật ký/ }).click();
  await page.locator("pre.log").waitFor({ timeout: 10000 });
  const logs = await page.locator("pre.log").evaluate((el) => el.textContent ?? "");
  if (!/net-test: upload ~[\d.]+ Mbps/.test(logs)) throw new Error("expected a net-test result line in the log");
  const recordings = await page.evaluate(async () => (await fetch("/api/recordings")).json());
  const rec = recordings.recordings[0];
  console.log("\n=== UPLOAD LOG (tail) ===\n" + logs.split("\n").slice(-25).join("\n"));
  console.log("\n=== RECORDING ===");
  console.log(JSON.stringify({ ...rec, validationReport: rec.validationReport && { ...rec.validationReport, video: rec.validationReport.video } }, null, 2));
  if (backend === "local" && rec) {
    const head = await page.evaluate(async (id) => {
      const r = await fetch(`/api/recordings/${id}/download`, { headers: { Range: "bytes=0-99" } });
      return { status: r.status, len: r.headers.get("content-length"), range: r.headers.get("content-range") };
    }, rec.id);
    console.log("download range check:", JSON.stringify(head));
    if (head.status !== 206 || head.len !== "100") { console.error("E2E FAILED: range download"); process.exit(1); }
    const objects = fs.readdirSync(path.join(work, "videos", "objects"), { recursive: true }).filter((f) => String(f).endsWith(".mp4"));
    console.log("objects on disk:", objects);
  }
  // ---- admin: dashboard, playback page, delete ----
  if (rec) {
    const ov = await page.evaluate(async () => (await fetch("/api/admin/overview")).json());
    const adminList = await page.evaluate(async () => (await fetch("/api/admin/recordings")).json());
    console.log("admin overview:", JSON.stringify(ov));
    if (!adminList.recordings?.some((r) => r.id === rec.id && r.username === "tester")) throw new Error("admin list missing the recording");
    await page.goto(`http://localhost:${APP_PORT}/admin`);
    await page.getByText(/Quản trị/).first().waitFor({ timeout: 15000 });
    await page.getByRole("link", { name: /Xem/ }).first().waitFor({ timeout: 15000 });
    await page.screenshot({ path: path.join(work, "05-admin.png") });
    await page.getByRole("link", { name: /Xem/ }).first().click();
    await page.locator("video").waitFor({ timeout: 15000 });
    const media = await page.locator("video").evaluate(
      (v) =>
        new Promise((resolve) => {
          const done = () => resolve({ readyState: v.readyState, duration: v.duration, w: v.videoWidth, h: v.videoHeight, err: v.error?.code ?? null });
          if (v.readyState >= 1) return done();
          v.addEventListener("loadedmetadata", done, { once: true });
          v.addEventListener("error", done, { once: true });
          setTimeout(done, 15000);
        }),
    );
    console.log("playback metadata:", JSON.stringify(media));
    await page.screenshot({ path: path.join(work, "06-player.png") });
    if (media.err !== null || !(media.duration > 0)) throw new Error("player could not load the recording");
    const del = await page.evaluate(async (id) => {
      const r = await fetch(`/api/recordings/${id}`, { method: "DELETE" });
      return { status: r.status, body: await r.json() };
    }, rec.id);
    console.log("delete:", JSON.stringify(del));
    if (del.status !== 200) throw new Error("delete failed");
    const after = await page.evaluate(async () => (await fetch("/api/admin/recordings")).json());
    if (after.recordings.some((r) => r.id === rec.id)) throw new Error("recording still listed after delete");
    if (backend === "local") {
      const left = fs.readdirSync(path.join(work, "videos", "objects"), { recursive: true }).filter((f) => String(f).endsWith(".mp4"));
      if (left.length !== 0) throw new Error(`object still on disk after delete: ${left}`);
      console.log("object removed from disk after delete");
    }
    const auditLog = await page.evaluate(async () => (await fetch("/api/admin/audit")).json());
    if (!auditLog.entries?.some((e) => e.action === "recording.delete")) throw new Error("audit entry missing");
  }
  console.log(`\nartifacts in ${work}`);

  await browser.close();
  if (failed) { console.error("E2E FAILED: upload failed"); process.exit(1); }
  if (!rec || !["completed", "validated", "validating"].includes(rec.status)) { console.error("E2E FAILED: unexpected status"); process.exit(1); }
  console.log(`\nE2E OK — status=${rec.status} validation=${rec.validationStatus} parts=${rec.uploadedParts} size=${rec.fileSize}`);
  process.exit(0);
} catch (e) {
  console.error("E2E ERROR:", e);
  process.exit(1);
}
