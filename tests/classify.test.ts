import { describe, expect, it } from "vitest";
import { classify, intervalStats, parseRatio, type ProbeJson } from "../lib/server/validation/classify";

function probe(over: Partial<{ width: number; height: number; avg: string; r: string; packets: string; duration: string }> = {}): ProbeJson {
  return {
    format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: over.duration ?? "60.000000", size: "90000000", bit_rate: "12000000" },
    streams: [
      {
        codec_type: "video",
        codec_name: "h264",
        profile: "High",
        pix_fmt: "yuv420p",
        width: over.width ?? 1920,
        height: over.height ?? 1080,
        avg_frame_rate: over.avg ?? "60/1",
        r_frame_rate: over.r ?? "60/1",
        nb_read_packets: over.packets ?? "3600",
      },
      { codec_type: "audio", codec_name: "aac", sample_rate: "48000", channels: 1, bit_rate: "128000" },
    ],
  };
}

function pts(fps: number, seconds: number, dropEvery = 0): number[] {
  const out: number[] = [];
  const n = fps * seconds;
  for (let i = 0; i < n; i++) {
    if (dropEvery && i % dropEvery === dropEvery - 1) continue;
    out.push(i / fps);
  }
  return out;
}

describe("parseRatio", () => {
  it("parses fractions and integers", () => {
    expect(parseRatio("60000/1001")).toBeCloseTo(59.94, 2);
    expect(parseRatio("30")).toBe(30);
    expect(parseRatio("0/0")).toBeNull();
    expect(parseRatio(undefined)).toBeNull();
  });
});

describe("classify", () => {
  it("passes 1080p60 when counted packets / duration ≈ 60", () => {
    const r = classify({ probe: probe(), videoPts: pts(60, 60) });
    expect(r.verdict).toBe("PASS_1080P_60");
    expect(r.video?.measuredFps).toBeCloseTo(60, 1);
    expect(r.video?.frameIntervalStats?.droppedFrameEstimate).toBe(0);
  });

  it("accepts portrait 1080x1920", () => {
    const r = classify({ probe: probe({ width: 1080, height: 1920 }) });
    expect(r.verdict).toBe("PASS_1080P_60");
  });

  it("does not trust a declared 60 fps when packets say 30", () => {
    // r_frame_rate claims 60 but only 1800 packets in 60 s.
    const r = classify({ probe: probe({ r: "60/1", avg: "30/1", packets: "1800" }), videoPts: pts(30, 60) });
    expect(r.verdict).toBe("PASS_1080P_30");
    expect(r.video?.measuredFps).toBeCloseTo(30, 1);
    expect(r.reasons.join(" ")).toMatch(/avg_frame_rate .* differs from r_frame_rate/);
  });

  it("flags below target for 720p", () => {
    const r = classify({ probe: probe({ width: 1280, height: 720 }) });
    expect(r.verdict).toBe("BELOW_TARGET");
  });

  it("estimates dropped frames from timestamp gaps", () => {
    const r = classify({ probe: probe({ packets: "3240" }), videoPts: pts(60, 60, 10) });
    expect(r.video?.frameIntervalStats?.droppedFrameEstimate).toBeGreaterThan(300);
    expect(r.verdict).toBe("PASS_1080P_30"); // 54 fps measured
  });

  it("fails when there is no video stream or no duration", () => {
    expect(classify({ probe: { format: {}, streams: [] } }).verdict).toBe("VALIDATION_FAILED");
    expect(classify({ probe: probe({ duration: "0" }) }).verdict).toBe("VALIDATION_FAILED");
  });
});

describe("intervalStats", () => {
  it("returns null for too few samples", () => {
    expect(intervalStats([0, 1])).toBeNull();
  });
});
