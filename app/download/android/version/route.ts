import fs from "node:fs";
import path from "node:path";
import { getEnv } from "@/lib/server/env";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /download/android/version — what /download/android currently serves, for the test app's self-update:
 * { versionCode, versionName, sha256, size, url }. Written next to the APK (cloud-camera-android.json) from the
 * CI artifact's version.json. 404 when there is none.
 */
export async function GET() {
  const file = path.join(path.dirname(path.resolve(getEnv().DATABASE_PATH)), "downloads", "cloud-camera-android.json");
  try {
    const v = JSON.parse(await fs.promises.readFile(file, "utf8")) as { versionCode?: unknown; versionName?: unknown; sha256?: unknown; size?: unknown };
    if (typeof v.versionCode !== "number" || typeof v.sha256 !== "string" || typeof v.size !== "number") throw new Error("bad manifest");
    return Response.json(
      { versionCode: v.versionCode, versionName: typeof v.versionName === "string" ? v.versionName : String(v.versionCode), sha256: v.sha256, size: v.size, url: "/download/android" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ error: "No Android build published" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
}
