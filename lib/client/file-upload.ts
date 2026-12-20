import { api, ApiRequestError } from "./api-client";
import type { RecordingSummary, UploadedPart } from "../shared/types";

/** Photos/videos the web library accepts (same as the app: images and videos only). */
export function isUploadable(file: File): boolean {
  return /^(image|video)\//i.test(guessType(file));
}

/** Some browsers leave `type` empty for .mov/.heic/.mkv; fall back to the extension. */
export function guessType(file: File): string {
  if (file.type) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    mov: "video/quicktime", mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mkv: "video/x-matroska",
    heic: "image/heic", heif: "image/heif", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
  };
  return map[ext] ?? "application/octet-stream";
}

export interface UploadProgress { sentBytes: number; totalBytes: number }

const PARALLEL_PARTS = 3;
const PART_ATTEMPTS = 5;

/**
 * Upload one file through the multipart endpoints: create → multipart/create → (sign-part → PUT) × N → complete.
 * Parts go up three at a time; each part is retried with backoff. Aborting the signal cancels the upload on the server.
 */
export async function uploadFile(file: File, onProgress: (p: UploadProgress) => void, signal: AbortSignal): Promise<RecordingSummary> {
  const { recording } = await api.createFile({
    name: file.name,
    contentType: guessType(file),
    size: file.size,
    lastModified: new Date(file.lastModified || Date.now()).toISOString(),
  });
  const id = recording.id;
  try {
    const mp = await api.multipartCreate(id);
    // Equal parts (R2 requires equal non-trailing parts), at least the minimum, within the part-count limit.
    const partSize = Math.max(mp.partSizeHint, mp.minPartSize, Math.ceil(file.size / mp.maxParts));
    const count = Math.max(1, Math.ceil(file.size / partSize));
    const sent = new Map<number, number>();
    const report = () => onProgress({ sentBytes: [...sent.values()].reduce((a, b) => a + b, 0), totalBytes: file.size });
    const done: UploadedPart[] = [];
    let next = 1;

    async function worker() {
      while (next <= count) {
        const partNumber = next++;
        const start = (partNumber - 1) * partSize;
        const blob = file.slice(start, Math.min(file.size, start + partSize));
        done.push(await sendPart(id, partNumber, blob, (n) => { sent.set(partNumber, n); report(); }, signal));
      }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL_PARTS, count) }, worker));
    done.sort((a, b) => a.partNumber - b.partNumber);
    const res = await api.complete(id, { parts: done });
    return res.recording;
  } catch (e) {
    if (signal.aborted) await api.abort(id).catch(() => undefined);
    throw e;
  }
}

async function sendPart(id: string, partNumber: number, blob: Blob, onSent: (n: number) => void, signal: AbortSignal): Promise<UploadedPart> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= PART_ATTEMPTS; attempt++) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      const signed = await api.signPart(id, { partNumber, size: blob.size });
      const etag = await put(signed.url, blob, onSent, signal);
      return { partNumber, etag, size: blob.size };
    } catch (e) {
      lastError = e;
      onSent(0);
      if (signal.aborted) throw e;
      if (e instanceof ApiRequestError && !e.retryable) throw e;
      await new Promise((r) => setTimeout(r, Math.min(15_000, 1000 * 2 ** (attempt - 1))));
    }
  }
  throw lastError;
}

function put(url: string, blob: Blob, onSent: (n: number) => void, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    if (url.startsWith("/")) xhr.withCredentials = true;
    xhr.upload.onprogress = (ev) => onSent(ev.loaded);
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) return reject(new Error(`Tải phần lỗi (HTTP ${xhr.status})`));
      const etag = xhr.getResponseHeader("ETag");
      if (!etag) return reject(new Error("Máy chủ lưu trữ không trả ETag"));
      onSent(blob.size);
      resolve(etag);
    };
    xhr.onerror = () => reject(new Error("Lỗi mạng khi tải lên"));
    xhr.ontimeout = () => reject(new Error("Hết thời gian chờ khi tải lên"));
    const onAbort = () => xhr.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    xhr.onloadend = () => signal.removeEventListener("abort", onAbort);
    xhr.send(blob);
  });
}
