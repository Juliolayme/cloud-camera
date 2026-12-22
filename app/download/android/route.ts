import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { getEnv } from "@/lib/server/env";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /download/android — the Android test APK, for sideloading from a shared link (public, no sign-in).
 * The file is not in the image: the operator copies it to <data dir>/downloads/cloud-camera-android.apk
 * (the app-data volume), so a new build needs no redeploy. 404 when none is there.
 */
function apkPath(): string {
  return path.join(path.dirname(path.resolve(getEnv().DATABASE_PATH)), "downloads", "cloud-camera-android.apk");
}

function headers(size: number, mtime: Date): HeadersInit {
  const stamp = mtime.toISOString().slice(0, 10).replaceAll("-", "");
  return {
    "Content-Type": "application/vnd.android.package-archive",
    "Content-Length": String(size),
    "Content-Disposition": `attachment; filename="CloudCamera-${stamp}.apk"`,
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
  };
}

export async function GET() {
  const file = apkPath();
  let st: fs.Stats;
  try {
    st = await fs.promises.stat(file);
  } catch {
    return new Response("Chưa có bản Android để tải.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const body = Readable.toWeb(fs.createReadStream(file)) as ReadableStream;
  return new Response(body, { headers: headers(st.size, st.mtime) });
}

export async function HEAD() {
  try {
    const st = await fs.promises.stat(apkPath());
    return new Response(null, { headers: headers(st.size, st.mtime) });
  } catch {
    return new Response(null, { status: 404 });
  }
}
