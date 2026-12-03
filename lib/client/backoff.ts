/** Exponential backoff with full jitter. Pure, testable. */
export interface BackoffOptions {
  baseMs: number;
  maxMs: number;
  factor?: number;
  /** Random source, injectable for tests. */
  random?: () => number;
}

export function backoffDelay(attempt: number, opts: BackoffOptions): number {
  const factor = opts.factor ?? 2;
  const cap = Math.min(opts.maxMs, opts.baseMs * factor ** Math.max(0, attempt));
  const rnd = opts.random ?? Math.random;
  // "Full jitter": uniform in [0, cap], but never below 25% of base to avoid hot loops.
  return Math.max(opts.baseMs * 0.25, Math.floor(rnd() * cap));
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(t);
      reject(new DOMException("Aborted", "AbortError"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
