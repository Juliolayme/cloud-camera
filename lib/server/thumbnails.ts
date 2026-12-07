import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { getEnv } from "./env";
import { getStorage } from "./storage";

/**
 * Small JPEG preview (360 px wide) of a finished recording or uploaded file, made once with ffmpeg
 * and cached under VIDEO_STORAGE_DIR/thumbs/<id>.jpg. A failed attempt leaves <id>.fail so the
 * admin list (refreshing every 15 s) does not re-run ffmpeg; the UI shows a placeholder instead.
 * At most two ffmpeg processes run at once; concurrent requests for the same id share one job.
 * The input may be a presigned S3 URL, so ffmpeg's stderr is never logged.
 */
const WIDTH = 360;
const TIMEOUT_MS = 30_000;
const MAX_JOBS = 2;

export interface ThumbSource {
  id: string;
  object_key: string;
  mime_type: string | null;
  duration: number | null;
}

let running = 0;
const waiting: (() => void)[] = [];
const inflight = new Map<string, Promise<string | null>>();

function thumbsDir(): string {
  return path.resolve(/* turbopackIgnore: true */ getEnv().VIDEO_STORAGE_DIR, "thumbs");
}

function paths(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("bad recording id");
  const dir = thumbsDir();
  return { dir, jpg: path.join(dir, `${id}.jpg`), fail: path.join(dir, `${id}.fail`), tmp: path.join(dir, `${id}.${process.pid}.tmp.jpg`) };
}

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_JOBS) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

function ffmpegFrame(input: string, out: string, seekSec: number): Promise<boolean> {
  const args = ["-hide_banner", "-loglevel", "error", "-nostdin"];
  if (seekSec > 0) args.push("-ss", String(seekSec));
  args.push("-i", input, "-frames:v", "1", "-vf", `scale=${WIDTH}:-2`, "-q:v", "5", "-f", "image2", "-y", out);
  return new Promise((resolve) => {
    const child = spawn(getEnv().FFMPEG_PATH, args, { stdio: ["ignore", "ignore", "ignore"] });
    const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
    child.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0 && fs.existsSync(/* turbopackIgnore: true */ out) && fs.statSync(/* turbopackIgnore: true */ out).size > 0);
    });
  });
}

async function generate(rec: ThumbSource): Promise<string | null> {
  const p = paths(rec.id);
  await fs.promises.mkdir(/* turbopackIgnore: true */ p.dir, { recursive: true });
  const storage = getStorage();
  const input = storage.localPath(rec.object_key) ?? (await storage.objectGetUrl(rec.object_key))?.url ?? null;
  if (!input) return null;
  const isImage = (rec.mime_type ?? "").startsWith("image/");
  // Skip the first second of videos (often black / camera warm-up) when the clip is long enough.
  const seek = !isImage && (rec.duration == null || rec.duration > 2) ? 1 : 0;
  let ok = await ffmpegFrame(input, p.tmp, seek);
  if (!ok && seek > 0) ok = await ffmpegFrame(input, p.tmp, 0);
  if (!ok) {
    await fs.promises.rm(/* turbopackIgnore: true */ p.tmp, { force: true });
    await fs.promises.writeFile(/* turbopackIgnore: true */ p.fail, new Date().toISOString());
    console.warn(`[thumbnail] ${rec.id}: ffmpeg could not extract a frame (${rec.mime_type ?? "?"})`);
    return null;
  }
  await fs.promises.rename(/* turbopackIgnore: true */ p.tmp, p.jpg);
  return p.jpg;
}

/** Path of the cached JPEG, generating it if needed; null when no frame can be extracted. */
export async function getThumbnail(rec: ThumbSource): Promise<string | null> {
  const p = paths(rec.id);
  if (fs.existsSync(/* turbopackIgnore: true */ p.jpg)) return p.jpg;
  if (fs.existsSync(/* turbopackIgnore: true */ p.fail)) return null;
  let job = inflight.get(rec.id);
  if (!job) {
    job = slot(() => generate(rec)).finally(() => inflight.delete(rec.id));
    inflight.set(rec.id, job);
  }
  return job;
}

/** Remove cached files for a deleted recording (no-op if none). */
export function removeThumbnail(id: string): void {
  try {
    const p = paths(id);
    fs.rmSync(/* turbopackIgnore: true */ p.jpg, { force: true });
    fs.rmSync(/* turbopackIgnore: true */ p.fail, { force: true });
  } catch {
    /* bad id or missing dir: nothing cached */
  }
}
