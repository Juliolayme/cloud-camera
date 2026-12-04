/**
 * Constants shared by client and server.
 * Keep this file free of Node-only or browser-only imports.
 */

export const MiB = 1024 * 1024;

/** S3/R2 hard limits for multipart uploads. */
export const S3_MIN_PART_SIZE = 5 * MiB; // every part except the last
export const S3_MAX_PART_SIZE = 5 * 1024 * MiB;
export const S3_MAX_PARTS = 10_000;

/** Target part size used by the client (8–16 MiB window). 8 MiB so the first bytes leave the phone sooner. */
export const DEFAULT_PART_SIZE = 8 * MiB;
export const MIN_TARGET_PART_SIZE = 8 * MiB;
export const MAX_TARGET_PART_SIZE = 16 * MiB;

/** Upload concurrency: 1–2 parts in flight at once (R2 friendly, memory friendly). */
export const DEFAULT_UPLOAD_CONCURRENCY = 2;

/**
 * Bounded queue limits (bytes of Blob data not yet acknowledged by R2).
 * WARN: show "upload slow" UI. PAUSE: ask recorder to pause. HARD: stop safely.
 */
export const QUEUE_WARN_BYTES = 48 * MiB;
export const QUEUE_PAUSE_BYTES = 96 * MiB;
export const QUEUE_HARD_LIMIT_BYTES = 160 * MiB;

/** Recorder timeslice (ms). Safari does not guarantee this cadence. */
export const DEFAULT_TIMESLICE_MS = 1000;

/** Server-side limits. */
export const MAX_RECORDING_BYTES = 12 * 1024 * MiB; // 12 GiB per recording
export const MAX_ACTIVE_RECORDINGS_PER_USER = 3;
export const PRESIGN_PART_EXPIRES_SECONDS = 15 * 60;
export const PRESIGN_DOWNLOAD_EXPIRES_SECONDS = 10 * 60;

/** Quality modes the UI exposes. Values are *requests*, not guarantees. */
export const QUALITY_MODES = {
  "1080p60": { width: 1920, height: 1080, frameRate: 60, videoBitsPerSecond: 12_000_000 },
  "1080p30": { width: 1920, height: 1080, frameRate: 30, videoBitsPerSecond: 8_000_000 },
  "720p60": { width: 1280, height: 720, frameRate: 60, videoBitsPerSecond: 8_000_000 },
  "720p30": { width: 1280, height: 720, frameRate: 30, videoBitsPerSecond: 5_000_000 },
} as const;

export type QualityMode = keyof typeof QUALITY_MODES;

export const DEFAULT_AUDIO_BITS_PER_SECOND = 128_000;

/** Upload-speed probe sent when the camera screen opens (and on demand). */
export const NET_TEST_BYTES = 2 * MiB;
export const NET_TEST_MAX_BYTES = 8 * MiB;

/** Segment recordings (native app). */
export const SEGMENT_MIN_INTERVAL_SEC = 2;
export const SEGMENT_MAX_INTERVAL_SEC = 120;
/** A media segment at 15 Mbps × 120 s ≈ 225 MB; anything above this is rejected as a sign of a bug. */
export const SEGMENT_MAX_BYTES = 512 * MiB;
export const SEGMENT_MAX_COUNT = 4000;
/** Library-file uploads (POST /api/v1/files): chunk size the app must cut the original into. */
export const FILE_CHUNK_BYTES = 16 * MiB;
/** Largest single library file accepted (same ceiling as a recording). */
export const MAX_FILE_BYTES = MAX_RECORDING_BYTES;
export const PRESIGN_SEGMENT_EXPIRES_SECONDS = 15 * 60;
