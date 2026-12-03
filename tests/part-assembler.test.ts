import { describe, expect, it } from "vitest";
import { PartAssembler } from "../lib/client/part-assembler";
import { MiB, S3_MIN_PART_SIZE } from "../lib/shared/constants";

function blob(size: number, fill = 0): Blob {
  return new Blob([new Uint8Array(size).fill(fill)]);
}

describe("PartAssembler", () => {
  it("rejects part sizes below the R2 minimum", () => {
    expect(() => new PartAssembler(4 * MiB)).toThrow();
  });

  it("emits parts of EXACTLY partSize (R2 requires equal non-trailing parts) numbered sequentially", () => {
    const a = new PartAssembler(8 * MiB);
    const out = [];
    const chunk = 1_300_000; // ~1.24 MiB, deliberately not a divisor of partSize
    for (let i = 0; i < 20; i++) out.push(...a.push(blob(chunk)));
    expect(out.map((p) => p.partNumber)).toEqual([1, 2, 3]);
    expect(out.every((p) => p.size === 8 * MiB)).toBe(true);
    expect(a.bufferedBytes).toBe(20 * chunk - 24 * MiB);
  });

  it("splits a single oversized chunk into several exact parts", () => {
    const a = new PartAssembler(8 * MiB);
    const out = a.push(blob(20 * MiB));
    expect(out.map((p) => p.size)).toEqual([8 * MiB, 8 * MiB]);
    expect(a.bufferedBytes).toBe(4 * MiB);
  });

  it("never emits a non-final part below 5 MiB and the final part carries the remainder", () => {
    const a = new PartAssembler(8 * MiB);
    const parts = [];
    for (let i = 0; i < 50; i++) parts.push(...a.push(blob(1_300_000)));
    const final = a.finish();
    for (const p of parts) expect(p.size).toBeGreaterThanOrEqual(S3_MIN_PART_SIZE);
    expect(final?.isFinal).toBe(true);
    const total = parts.reduce((n, p) => n + p.size, 0) + (final?.size ?? 0);
    expect(total).toBe(50 * 1_300_000);
  });

  it("preserves byte order across slice boundaries", async () => {
    const a = new PartAssembler(8 * MiB);
    const parts = [...a.push(blob(5 * MiB, 1)), ...a.push(blob(5 * MiB, 2)), ...a.push(blob(5 * MiB, 3))];
    const final = a.finish()!;
    const all = new Uint8Array(await new Blob([...parts.map((p) => p.blob), final.blob]).arrayBuffer());
    expect(all.length).toBe(15 * MiB);
    expect(all[0]).toBe(1);
    expect(all[5 * MiB]).toBe(2);
    expect(all[10 * MiB]).toBe(3);
    expect(all[15 * MiB - 1]).toBe(3);
  });

  it("flushes the remainder as a final part and allows a short final part", () => {
    const a = new PartAssembler(8 * MiB, 5);
    a.push(blob(1 * MiB));
    const final = a.finish();
    expect(final).not.toBeNull();
    expect(final!.partNumber).toBe(5);
    expect(final!.size).toBe(1 * MiB);
    expect(() => a.push(blob(1))).toThrow();
  });

  it("returns null final part when nothing is buffered", () => {
    const a = new PartAssembler(8 * MiB);
    a.push(blob(0));
    expect(a.finish()).toBeNull();
  });
});
