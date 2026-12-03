import { describe, expect, it } from "vitest";
import { backoffDelay } from "../lib/client/backoff";
import { RateMeter } from "../lib/client/rate-meter";
import { contiguousPrefix } from "../lib/client/upload-engine";

describe("backoffDelay", () => {
  it("grows exponentially and is capped", () => {
    const opts = { baseMs: 1000, maxMs: 30_000, random: () => 1 };
    expect(backoffDelay(0, opts)).toBe(1000);
    expect(backoffDelay(1, opts)).toBe(2000);
    expect(backoffDelay(3, opts)).toBe(8000);
    expect(backoffDelay(10, opts)).toBe(30_000);
  });
  it("applies jitter but never drops below 25% of base", () => {
    const opts = { baseMs: 1000, maxMs: 30_000, random: () => 0 };
    expect(backoffDelay(5, opts)).toBe(250);
  });
});

describe("RateMeter", () => {
  it("computes bytes per second over a sliding window", () => {
    let now = 0;
    const m = new RateMeter(10_000, () => now);
    m.add(1_000_000);
    now = 1000;
    m.add(1_000_000);
    now = 2000;
    expect(Math.round(m.bytesPerSecond())).toBe(1_000_000);
    now = 20_000;
    expect(m.bytesPerSecond()).toBe(0);
  });
});

describe("contiguousPrefix", () => {
  it("returns 1..k without gaps", () => {
    const parts = [1, 2, 3, 5, 6].map((n) => ({ partNumber: n, etag: `e${n}`, size: 1 }));
    expect(contiguousPrefix(parts).map((p) => p.partNumber)).toEqual([1, 2, 3]);
  });
  it("is empty if part 1 is missing", () => {
    expect(contiguousPrefix([{ partNumber: 2, etag: "x", size: 1 }])).toEqual([]);
  });
});
