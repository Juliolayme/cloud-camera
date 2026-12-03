/**
 * Pure classification logic for ffprobe output. No Node/Next imports so it is unit-testable.
 */
import type { ValidationReport, ValidationStatus } from "../../shared/types";

export interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  profile?: string;
  pix_fmt?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string; // "60000/1001"
  r_frame_rate?: string;
  nb_frames?: string;
  nb_read_packets?: string;
  bit_rate?: string;
  sample_rate?: string;
  channels?: number;
  duration?: string;
  tags?: Record<string, string>;
}

export interface ProbeFormat {
  format_name?: string;
  duration?: string;
  size?: string;
  bit_rate?: string;
}

export interface ProbeJson {
  streams?: ProbeStream[];
  format?: ProbeFormat;
}

export interface IntervalStats {
  sampledPackets: number;
  meanIntervalMs: number;
  stdevIntervalMs: number;
  maxIntervalMs: number;
  droppedFrameEstimate: number;
}

export function parseRatio(s: string | undefined): number | null {
  if (!s) return null;
  const [n, d] = s.split("/").map(Number);
  if (!Number.isFinite(n)) return null;
  if (d === undefined) return n;
  if (!Number.isFinite(d) || d === 0) return null;
  return n / d;
}

function toNum(s: string | number | undefined): number | null {
  if (s === undefined || s === null || s === "" || s === "N/A") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Compute frame-interval statistics from sorted presentation timestamps (seconds).
 * droppedFrameEstimate counts intervals that are >= 1.5x the median interval, each
 * contributing round(interval/median) - 1 missing frames.
 */
export function intervalStats(ptsSeconds: number[]): IntervalStats | null {
  if (ptsSeconds.length < 3) return null;
  const sorted = ptsSeconds.slice().sort((a, b) => a - b);
  const intervals: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const d = sorted[i] - sorted[i - 1];
    if (d > 0) intervals.push(d * 1000);
  }
  if (intervals.length === 0) return null;
  const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  const variance = intervals.reduce((a, b) => a + (b - mean) ** 2, 0) / intervals.length;
  const med = intervals.slice().sort((a, b) => a - b)[Math.floor(intervals.length / 2)];
  let dropped = 0;
  let max = 0;
  for (const d of intervals) {
    if (d > max) max = d;
    if (med > 0 && d >= med * 1.5) dropped += Math.max(0, Math.round(d / med) - 1);
  }
  return {
    sampledPackets: sorted.length,
    meanIntervalMs: round(mean, 3),
    stdevIntervalMs: round(Math.sqrt(variance), 3),
    maxIntervalMs: round(max, 3),
    droppedFrameEstimate: dropped,
  };
}

function round(n: number, places: number): number {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

export interface ClassifyInput {
  probe: ProbeJson;
  /** Presentation timestamps of the video packets (seconds), if sampled. */
  videoPts?: number[] | null;
  fileSizeBytes?: number | null;
  probedAt?: string;
}

/**
 * Thresholds. "near 60" means measured fps >= 57 (5% tolerance), 1080p means exact 1920x1080
 * in either orientation (iPhone portrait recordings come out 1080x1920).
 */
export const FPS_60_MIN = 57;
export const FPS_30_MIN = 28.5;

export function classify(input: ClassifyInput): ValidationReport {
  const { probe } = input;
  const reasons: string[] = [];
  const probedAt = input.probedAt ?? new Date().toISOString();
  const format = probe.format ?? {};
  const streams = probe.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video");
  const a = streams.find((s) => s.codec_type === "audio");

  const durationSeconds = toNum(format.duration) ?? toNum(v?.duration);
  const fileSizeBytes = input.fileSizeBytes ?? toNum(format.size);
  const overallBitrate = toNum(format.bit_rate) ?? (durationSeconds && fileSizeBytes ? Math.round((fileSizeBytes * 8) / durationSeconds) : null);

  const base: Omit<ValidationReport, "verdict" | "reasons"> = {
    tool: "ffprobe",
    probedAt,
    container: format.format_name ?? null,
    durationSeconds,
    fileSizeBytes,
    overallBitrate,
    video: null,
    audio: a
      ? {
          codec: a.codec_name ?? null,
          sampleRate: toNum(a.sample_rate),
          channels: a.channels ?? null,
          bitrate: toNum(a.bit_rate),
        }
      : null,
    rawError: null,
  };

  if (!v) {
    return { ...base, verdict: "VALIDATION_FAILED", reasons: ["No video stream found in file"] };
  }

  const avgFrameRate = parseRatio(v.avg_frame_rate);
  const rFrameRate = parseRatio(v.r_frame_rate);
  const declaredFrameCount = toNum(v.nb_frames);
  const countedFrames = toNum(v.nb_read_packets);
  const stats = input.videoPts ? intervalStats(input.videoPts) : null;

  // Preferred measured fps: counted packets / duration. Fallback: 1000 / mean interval. Fallback: avg_frame_rate.
  let measuredFps: number | null = null;
  if (countedFrames && durationSeconds && durationSeconds > 0) {
    measuredFps = round(countedFrames / durationSeconds, 3);
  } else if (stats && stats.meanIntervalMs > 0) {
    measuredFps = round(1000 / stats.meanIntervalMs, 3);
  } else if (avgFrameRate) {
    measuredFps = round(avgFrameRate, 3);
    reasons.push("measuredFps falls back to avg_frame_rate (no packet count available)");
  }

  const video: NonNullable<ValidationReport["video"]> = {
    codec: v.codec_name ?? null,
    profile: v.profile ?? null,
    pixelFormat: v.pix_fmt ?? null,
    width: v.width ?? null,
    height: v.height ?? null,
    avgFrameRate: avgFrameRate !== null ? round(avgFrameRate, 3) : null,
    rFrameRate: rFrameRate !== null ? round(rFrameRate, 3) : null,
    declaredFrameCount,
    countedFrames,
    measuredFps,
    frameIntervalStats: stats,
    bitrate: toNum(v.bit_rate),
  };

  const w = video.width ?? 0;
  const h = video.height ?? 0;
  const is1080 = (w === 1920 && h === 1080) || (w === 1080 && h === 1920);
  if (!is1080) reasons.push(`Resolution ${w}x${h} is not 1920x1080`);

  if (avgFrameRate !== null && rFrameRate !== null && Math.abs(avgFrameRate - rFrameRate) > 1) {
    reasons.push(
      `avg_frame_rate (${round(avgFrameRate, 2)}) differs from r_frame_rate (${round(rFrameRate, 2)}): the nominal timebase rate is not what the viewer gets`,
    );
  }

  if (stats && stats.droppedFrameEstimate > 0) {
    reasons.push(`Estimated ${stats.droppedFrameEstimate} dropped frames from packet timestamp gaps (max gap ${stats.maxIntervalMs} ms)`);
  }

  let verdict: ValidationStatus;
  if (measuredFps === null) {
    verdict = "VALIDATION_FAILED";
    reasons.push("Could not determine frame rate");
  } else if (is1080 && measuredFps >= FPS_60_MIN) {
    verdict = "PASS_1080P_60";
  } else if (is1080 && measuredFps >= FPS_30_MIN) {
    verdict = "PASS_1080P_30";
    reasons.push(`Measured ${measuredFps} fps is below the 60 fps target`);
  } else {
    verdict = "BELOW_TARGET";
    if (measuredFps < FPS_30_MIN) reasons.push(`Measured ${measuredFps} fps is below 30 fps`);
  }

  if (!durationSeconds || durationSeconds <= 0) {
    verdict = "VALIDATION_FAILED";
    reasons.push("Duration is zero or unknown; file may be truncated or corrupt");
  }

  return { ...base, video, verdict, reasons };
}

export function failedReport(error: string, fileSizeBytes: number | null = null): ValidationReport {
  return {
    tool: "ffprobe",
    probedAt: new Date().toISOString(),
    container: null,
    durationSeconds: null,
    fileSizeBytes,
    overallBitrate: null,
    video: null,
    audio: null,
    verdict: "VALIDATION_FAILED",
    reasons: [error],
    rawError: error,
  };
}
