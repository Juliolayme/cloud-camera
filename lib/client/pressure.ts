import { QUEUE_HARD_LIMIT_BYTES, QUEUE_PAUSE_BYTES, QUEUE_WARN_BYTES } from "../shared/constants";

export type PressureLevel = "ok" | "warn" | "pause" | "hard";

export interface PressureThresholds {
  warnBytes: number;
  pauseBytes: number;
  hardBytes: number;
}

export const DEFAULT_PRESSURE: PressureThresholds = {
  warnBytes: QUEUE_WARN_BYTES,
  pauseBytes: QUEUE_PAUSE_BYTES,
  hardBytes: QUEUE_HARD_LIMIT_BYTES,
};

/**
 * Backpressure classification with hysteresis: once in "pause" we only go back to "ok"
 * when pending bytes drop below warn. Pure, testable.
 */
export function classifyPressure(
  pendingBytes: number,
  previous: PressureLevel,
  t: PressureThresholds = DEFAULT_PRESSURE,
): PressureLevel {
  if (pendingBytes >= t.hardBytes) return "hard";
  if (pendingBytes >= t.pauseBytes) return "pause";
  if (previous === "pause" && pendingBytes >= t.warnBytes) return "pause"; // hysteresis
  if (pendingBytes >= t.warnBytes) return "warn";
  return "ok";
}

/**
 * Is the upload falling behind? True when the recorder generates data faster than the
 * network drains it for a sustained window (both in bytes/second).
 */
export function isFallingBehind(generationBps: number, uploadBps: number, minSamplesBps = 100_000): boolean {
  if (generationBps < minSamplesBps) return false;
  return uploadBps < generationBps * 0.9;
}
