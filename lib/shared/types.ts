/** Types shared between API routes and the browser client. */

export type RecordingStatus =
  | "created" // DB row exists, no multipart upload yet
  | "uploading" // multipart upload in progress
  | "completing" // CompleteMultipartUpload requested
  | "recording" // (segments) app is recording; segments arriving
  | "finishing" // (segments) app called finish, waiting for the last segments to be verified
  | "assembling" // (segments) server concatenating + remuxing into final.mp4
  | "completed" // object finalized in R2
  | "validating" // ffprobe running
  | "validated" // ffprobe finished (see validation_status)
  | "aborted" // multipart aborted by user or cleanup
  | "failed"; // unrecoverable error

export type ValidationStatus =
  | "PASS_1080P_60"
  | "PASS_1080P_30"
  | "BELOW_TARGET"
  | "VALIDATION_FAILED";

export interface RecordingSummary {
  id: string;
  status: RecordingStatus;
  objectKey: string;
  uploadId: string | null;
  mimeType: string | null;
  width: number | null;
  height: number | null;
  targetFps: number | null;
  actualTrackFps: number | null;
  verifiedAvgFps: number | null;
  bitrate: number | null;
  duration: number | null;
  fileSize: number | null;
  createdAt: string;
  completedAt: string | null;
  validationStatus: ValidationStatus | null;
  validationReport: ValidationReport | null;
  uploadedParts: number;
  uploadedBytes: number;
  errorMessage: string | null;
  /** "multipart" (web) or "segments" (native app). */
  mode: "multipart" | "segments";
  deviceId: string | null;
  segmentIntervalSec: number | null;
  /** Declared by the app at finish; null while recording. */
  segmentCount: number | null;
  segmentsVerified: number;
  heartbeatAt: string | null;
  liveStats: LiveStats | null;
  startedAt: string | null;
  endedAt: string | null;
  partial: boolean;
}

/** Heartbeat payload from the app while recording (also shown on the admin live monitor). */
export interface LiveStats {
  elapsedMs: number;
  measuredFps: number | null;
  droppedFrames: number | null;
  pendingBytes: number;
  pendingSegments: number;
  uploadedBytes: number;
  uploadMbps: number | null;
  batteryLevel: number | null;
  lowPowerMode: boolean | null;
  thermalState: "nominal" | "fair" | "serious" | "critical" | null;
  freeDiskBytes: number | null;
  network: "wifi" | "cellular" | "none" | "unknown" | null;
  lastSegmentSeq: number | null;
}

/** Admin view of a recording: summary plus owner and device info. */
export interface AdminRecording extends RecordingSummary {
  userId: string;
  username: string;
  device: string | null;
  qualityMode: string | null;
}

export interface AdminUser {
  id: string;
  username: string;
  role: string;
  disabled: boolean;
  createdAt: string;
  recordings: number;
  bytes: number;
  lastRecordingAt: string | null;
}

export interface AdminOverview {
  users: number;
  disabledUsers: number;
  recordings: number;
  activeRecordings: number;
  storedBytes: number;
  storage: { backend: "local" | "s3"; freeBytes: number | null; totalBytes: number | null };
}

export interface AuditEntryDto {
  id: number;
  actorId: string | null;
  actorName: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
  size: number;
}

/** Output of the ffprobe-based validation module. */
export interface ValidationReport {
  tool: "ffprobe";
  probedAt: string;
  container: string | null;
  durationSeconds: number | null;
  fileSizeBytes: number | null;
  overallBitrate: number | null;
  video: {
    codec: string | null;
    profile: string | null;
    pixelFormat: string | null;
    width: number | null;
    height: number | null;
    /** avg_frame_rate = nb_frames / duration (what the viewer effectively gets) */
    avgFrameRate: number | null;
    /** r_frame_rate = smallest timebase-derived rate ("declared"/nominal rate) */
    rFrameRate: number | null;
    /** nb_frames from stream metadata if the container declares it */
    declaredFrameCount: number | null;
    /** frames actually counted by decoding packets (-count_packets); null if skipped */
    countedFrames: number | null;
    /** FPS computed from countedFrames / duration — this is the number we trust */
    measuredFps: number | null;
    /** Statistics over packet timestamps when sampled */
    frameIntervalStats: {
      sampledPackets: number;
      meanIntervalMs: number;
      stdevIntervalMs: number;
      maxIntervalMs: number;
      droppedFrameEstimate: number;
    } | null;
    bitrate: number | null;
  } | null;
  audio: {
    codec: string | null;
    sampleRate: number | null;
    channels: number | null;
    bitrate: number | null;
  } | null;
  verdict: ValidationStatus;
  reasons: string[];
  rawError: string | null;
}

/** Upload engine state machine (section 8 of the spec). */
export type UploadState =
  | "IDLE"
  | "CONNECTED"
  | "UPLOADING"
  | "NETWORK_DEGRADED"
  | "NETWORK_OFFLINE"
  | "PAUSED"
  | "RECOVERING"
  | "COMPLETING"
  | "COMPLETED"
  | "FAILED";

/* ----- API payloads ----- */

export interface CreateRecordingRequest {
  mimeType: string;
  width?: number;
  height?: number;
  targetFps?: number;
  actualTrackFps?: number;
  bitrate?: number;
  clientInfo?: {
    userAgent?: string;
    qualityMode?: string;
    recorderMimeType?: string;
    recorderVideoBitsPerSecond?: number;
  };
}

export interface CreateRecordingResponse {
  recording: RecordingSummary;
}

export interface MultipartCreateResponse {
  uploadId: string;
  objectKey: string;
  partSizeHint: number;
  minPartSize: number;
  maxParts: number;
}

export interface SignPartRequest {
  partNumber: number;
  /** Size the client intends to upload for this part; validated server-side. */
  size: number;
  /** Optional: base64 MD5 of the part body to bind the signature to content. Not used by default. */
  contentMd5?: string;
}

export interface SignPartResponse {
  partNumber: number;
  url: string;
  expiresAt: string;
}

export interface ListPartsResponse {
  uploadId: string;
  parts: UploadedPart[];
  /** Parts the DB knows about (client-reported); may differ from R2 if a client crashed mid-report. */
  dbParts: UploadedPart[];
}

export interface CompleteMultipartRequest {
  parts: UploadedPart[];
  /** Client-observed duration in seconds; recorded as metadata only. */
  durationSeconds?: number;
  /** Recovery only: allow completing a contiguous prefix even if R2 holds extra parts. */
  partial?: boolean;
  recorderStats?: {
    totalChunks: number;
    totalBytes: number;
    recorderMimeType: string;
    recorderVideoBitsPerSecond: number | null;
    observedPreviewFps: number | null;
  };
}

export interface CompleteMultipartResponse {
  recording: RecordingSummary;
}

export interface ApiError {
  error: string;
  code: string;
  details?: unknown;
}
