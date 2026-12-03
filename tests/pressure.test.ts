import { describe, expect, it } from "vitest";
import { classifyPressure, isFallingBehind } from "../lib/client/pressure";
import { MiB } from "../lib/shared/constants";

const t = { warnBytes: 48 * MiB, pauseBytes: 96 * MiB, hardBytes: 160 * MiB };

describe("classifyPressure", () => {
  it("escalates with pending bytes", () => {
    expect(classifyPressure(10 * MiB, "ok", t)).toBe("ok");
    expect(classifyPressure(50 * MiB, "ok", t)).toBe("warn");
    expect(classifyPressure(100 * MiB, "warn", t)).toBe("pause");
    expect(classifyPressure(170 * MiB, "pause", t)).toBe("hard");
  });
  it("keeps pausing until bytes drop below warn (hysteresis)", () => {
    expect(classifyPressure(60 * MiB, "pause", t)).toBe("pause");
    expect(classifyPressure(40 * MiB, "pause", t)).toBe("ok");
  });
});

describe("isFallingBehind", () => {
  it("is false with negligible generation", () => {
    expect(isFallingBehind(10_000, 0)).toBe(false);
  });
  it("detects upload slower than generation", () => {
    expect(isFallingBehind(1_500_000, 1_000_000)).toBe(true);
    expect(isFallingBehind(1_500_000, 1_500_000)).toBe(false);
  });
});
