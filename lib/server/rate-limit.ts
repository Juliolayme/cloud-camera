import "server-only";

/**
 * In-memory sliding-window rate limiter.
 * Good for a single Node process. For multi-instance deployments use Redis
 * (e.g. Upstash) with the same interface.
 */
interface Bucket {
  hits: number[];
}

const buckets = new Map<string, Bucket>();
let lastSweep = Date.now();

function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, b] of buckets) {
    b.hits = b.hits.filter((t) => now - t < 5 * 60_000);
    if (b.hits.length === 0) buckets.delete(key);
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  sweep(now);
  let b = buckets.get(key);
  if (!b) {
    b = { hits: [] };
    buckets.set(key, b);
  }
  b.hits = b.hits.filter((t) => now - t < windowMs);
  if (b.hits.length >= limit) {
    const oldest = b.hits[0];
    return { allowed: false, remaining: 0, retryAfterSeconds: Math.ceil((oldest + windowMs - now) / 1000) };
  }
  b.hits.push(now);
  return { allowed: true, remaining: limit - b.hits.length, retryAfterSeconds: 0 };
}

/** Policies used by the API. Numbers are generous for one phone, tight for abuse. */
export const RATE_POLICIES = {
  login: { limit: 10, windowMs: 15 * 60_000 },
  createRecording: { limit: 30, windowMs: 60 * 60_000 },
  /** Library uploads: one per picked photo/video, so a 50-item selection must fit comfortably. */
  createFile: { limit: 300, windowMs: 60 * 60_000 },
  signPart: { limit: 1200, windowMs: 60 * 60_000 }, // ~1 part/3s for an hour, with retries
  generic: { limit: 600, windowMs: 60_000 },
} as const;

/** For tests. */
export function _resetRateLimits() {
  buckets.clear();
}
