import "server-only";
import { spawn } from "node:child_process";
import { getEnv } from "../env";
import type { ProbeJson } from "./classify";

function run(args: string[], maxOutputBytes: number): Promise<{ stdout: string; stderr: string; code: number }> {
  const env = getEnv();
  return new Promise((resolve, reject) => {
    const child = spawn(env.FFPROBE_PATH, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outBytes = 0;
    child.stdout.on("data", (d: Buffer) => {
      outBytes += d.length;
      if (outBytes > maxOutputBytes) {
        child.kill("SIGKILL");
        reject(new Error("ffprobe output exceeded limit"));
        return;
      }
      out.push(d);
    });
    child.stderr.on("data", (d: Buffer) => {
      if (err.reduce((n, b) => n + b.length, 0) < 64 * 1024) err.push(d);
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), code: code ?? -1 }));
  });
}

/** Format/stream metadata plus packet counts (reads the whole file, no decoding). */
export async function probeMetadata(input: string): Promise<ProbeJson> {
  const { stdout, stderr, code } = await run(
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", "-count_packets", input],
    8 * 1024 * 1024,
  );
  if (code !== 0) throw new Error(`ffprobe exited ${code}: ${stderr.trim().slice(0, 500)}`);
  return JSON.parse(stdout) as ProbeJson;
}

/**
 * Presentation timestamps of every video packet, in seconds. Streams the file once more.
 * For a 60-minute 60 fps file this is ~216k lines (~2 MB), well within limits.
 */
export async function probeVideoPts(input: string): Promise<number[]> {
  const { stdout, stderr, code } = await run(
    [
      "-v", "error",
      "-select_streams", "v:0",
      "-show_entries", "packet=pts_time",
      "-of", "csv=p=0",
      input,
    ],
    64 * 1024 * 1024,
  );
  if (code !== 0) throw new Error(`ffprobe (packets) exited ${code}: ${stderr.trim().slice(0, 500)}`);
  const pts: number[] = [];
  for (const line of stdout.split("\n")) {
    const t = line.trim().replace(/,$/, "");
    if (!t || t === "N/A") continue;
    const n = Number(t);
    if (Number.isFinite(n)) pts.push(n);
  }
  return pts;
}
