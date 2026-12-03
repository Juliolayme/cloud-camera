import { NET_TEST_BYTES, QUALITY_MODES, type QualityMode } from "../shared/constants";

export type NetVerdict = "good" | "marginal" | "poor";

export interface NetCheck {
  state: "idle" | "running" | "done" | "failed";
  /** Measured upload throughput (Mbps) from first byte sent to response, or null. */
  uploadMbps: number | null;
  rttMs: number | null;
  bytes: number;
  at: number | null;
  error: string | null;
}

export const EMPTY_NET_CHECK: NetCheck = { state: "idle", uploadMbps: null, rttMs: null, bytes: 0, at: null, error: null };

/** Required upload rate for a quality mode: video + audio bitrate plus ~15 % container/HTTP overhead. */
export function requiredMbps(quality: QualityMode): number {
  const q = QUALITY_MODES[quality];
  return ((q.videoBitsPerSecond + 128_000) * 1.15) / 1e6;
}

/** good ≥ 1.5× need, marginal ≥ 1.0× need, else poor. */
export function netVerdict(uploadMbps: number, quality: QualityMode): NetVerdict {
  const need = requiredMbps(quality);
  if (uploadMbps >= need * 1.5) return "good";
  if (uploadMbps >= need) return "marginal";
  return "poor";
}

function randomBody(bytes: number): Blob {
  const buf = new Uint8Array(new ArrayBuffer(bytes));
  // getRandomValues caps at 65536 bytes per call; random data defeats any transparent compression.
  for (let off = 0; off < bytes; off += 65536) crypto.getRandomValues(buf.subarray(off, Math.min(bytes, off + 65536)));
  return new Blob([buf], { type: "application/octet-stream" });
}

async function measureRtt(signal: AbortSignal): Promise<number> {
  const t0 = performance.now();
  const res = await fetch("/api/net-test", { method: "GET", credentials: "same-origin", cache: "no-store", signal });
  if (!res.ok) throw new Error(`RTT probe HTTP ${res.status}`);
  await res.text();
  return performance.now() - t0;
}

/**
 * Upload probe: PUTs `bytes` random bytes to /api/net-test with XHR so upload progress events give the
 * time of the first byte on the wire; Mbps = bytes*8 / (response time − first-progress time).
 */
function measureUpload(bytes: number, timeoutMs: number): Promise<{ mbps: number; bytes: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const body = randomBody(bytes);
    let tFirst: number | null = null;
    const tStart = performance.now();
    xhr.open("POST", "/api/net-test", true);
    xhr.timeout = timeoutMs;
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (ev) => {
      if (tFirst === null && ev.loaded > 0) tFirst = performance.now();
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) return reject(new Error(`net-test HTTP ${xhr.status}`));
      const tEnd = performance.now();
      const secs = Math.max(0.05, (tEnd - (tFirst ?? tStart)) / 1000);
      resolve({ mbps: (bytes * 8) / secs / 1e6, bytes });
    };
    xhr.onerror = () => reject(new Error("net-test network error"));
    xhr.ontimeout = () => reject(new Error("net-test timeout"));
    xhr.onabort = () => reject(new Error("net-test aborted"));
    xhr.send(body);
  });
}

export async function runNetCheck(opts: { bytes?: number; timeoutMs?: number } = {}): Promise<NetCheck> {
  const bytes = opts.bytes ?? NET_TEST_BYTES;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const rttMs = await measureRtt(ac.signal);
    const up = await measureUpload(bytes, timeoutMs);
    return { state: "done", uploadMbps: up.mbps, rttMs, bytes: up.bytes, at: Date.now(), error: null };
  } catch (err) {
    return { state: "failed", uploadMbps: null, rttMs: null, bytes: 0, at: Date.now(), error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(t);
  }
}
