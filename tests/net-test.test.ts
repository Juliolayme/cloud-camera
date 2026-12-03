import { describe, expect, it } from "vitest";
import { netVerdict, requiredMbps } from "@/lib/client/net-test";

describe("net-test verdict", () => {
  it("required rate includes audio and overhead", () => {
    expect(requiredMbps("1080p60")).toBeCloseTo((12_128_000 * 1.15) / 1e6, 3);
    expect(requiredMbps("720p30")).toBeLessThan(requiredMbps("1080p60"));
  });
  it("classifies against the selected quality", () => {
    const need = requiredMbps("1080p60");
    expect(netVerdict(need * 2, "1080p60")).toBe("good");
    expect(netVerdict(need * 1.2, "1080p60")).toBe("marginal");
    expect(netVerdict(need * 0.5, "1080p60")).toBe("poor");
    expect(netVerdict(need * 0.75, "720p30")).toBe("good");
  });
});
