import "server-only";
import { z } from "zod";

/**
 * Server environment. Validated once at first access.
 * Secrets (R2 keys, session secret) never leave this module and are never logged.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // Storage backend: "local" keeps videos on this machine's disk (Lightsail/VPS), "s3" uses an S3-compatible bucket.
  STORAGE_BACKEND: z.enum(["local", "s3"]).default("local"),
  /** local: directory holding videos (mount a dedicated block-storage disk here). */
  VIDEO_STORAGE_DIR: z.string().default("./data/videos"),
  /** local: refuse new parts when free space would drop below this (default 2 GiB). */
  DISK_RESERVE_BYTES: z.coerce.number().int().nonnegative().default(2 * 1024 * 1024 * 1024),

  // S3-compatible bucket (Cloudflare R2 by default; AWS S3 / Lightsail bucket with R2_ENDPOINT + R2_REGION)
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET: z.string().optional(),
  /** Optional override, e.g. a jurisdiction-specific R2 endpoint or https://s3.ap-southeast-1.amazonaws.com. */
  R2_ENDPOINT: z.string().url().optional(),
  /** "auto" for R2; a real region (e.g. ap-southeast-1) for AWS S3 / Lightsail buckets. */
  R2_REGION: z.string().default("auto"),
  /**
   * Bind the Content-Length of each part into the presigned UploadPart signature so a leaked URL
   * cannot be used to upload a different payload size. Set to "false" if your S3-compatible
   * endpoint rejects signed content-length headers.
   */
  /** Path-style addressing (needed for local S3 mocks / MinIO; R2 works with the default). */
  R2_FORCE_PATH_STYLE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  R2_BIND_PART_SIZE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),

  // Auth
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET must be at least 32 characters (use `openssl rand -hex 32`)"),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(24 * 90),

  // Database (SQLite file path)
  DATABASE_PATH: z.string().default("./data/cloud-camera.db"),

  // Origin allowed to call the API (same origin as the site). Used for CSRF/Origin checks.
  APP_ORIGIN: z.string().url(),

  // Limits
  MAX_RECORDING_BYTES: z.coerce.number().int().positive().optional(),
  MAX_ACTIVE_RECORDINGS_PER_USER: z.coerce.number().int().positive().optional(),

  // Public sign-up (App Store). All optional with safe defaults: existing .env files keep working.
  /** "false" closes self sign-up (e.g. under abuse); existing accounts keep working. */
  REGISTRATION_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  /** Storage quota (GB, decimals allowed) for accounts created through sign-up. 0 = unlimited. */
  SELF_SIGNUP_QUOTA_GB: z.coerce.number().nonnegative().default(5),
  /** Quota (GB) for accounts created by an admin/CLI (staff, guests). 0 = unlimited. Admins are never limited. */
  USER_QUOTA_GB: z.coerce.number().nonnegative().default(0),
  /** Sign-ups allowed per IP per hour. */
  SIGNUP_PER_IP_PER_HOUR: z.coerce.number().int().positive().default(5),

  // Native app tokens (ADR-0003)
  ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().positive().default(60),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),

  // Segment recordings (iOS, ADR-0001/0004)
  /** Default fMP4 segment length handed to the app (whole seconds, 10–60). */
  SEGMENT_INTERVAL_SEC: z.coerce.number().int().min(2).max(120).default(20),
  FFMPEG_PATH: z.string().default("ffmpeg"),
  /** Temp dir for assembling segments into one MP4 (needs ~2× the recording size free). */
  ASSEMBLY_TMP_DIR: z.string().optional(),
  /** Delete the per-segment objects once the assembled MP4 passed ffprobe (halves storage). */
  DELETE_SEGMENTS_AFTER_VALIDATION: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),

  // Validation
  FFPROBE_PATH: z.string().default("ffprobe"),
  /** "download" (default): stream object to a temp file then probe. "url": let ffprobe read the presigned URL. */
  VALIDATION_MODE: z.enum(["download", "url"]).default("download"),
  VALIDATION_TMP_DIR: z.string().optional(),
  /** Run validation automatically after CompleteMultipartUpload. */
  VALIDATION_AUTO: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
});

const EnvSchemaChecked = EnvSchema.superRefine((env, ctx) => {
  if (env.STORAGE_BACKEND === "s3") {
    for (const k of ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"] as const) {
      if (!env[k]) ctx.addIssue({ code: "custom", path: [k], message: `${k} is required when STORAGE_BACKEND=s3` });
    }
    if (!env.R2_ENDPOINT && !env.R2_ACCOUNT_ID) {
      ctx.addIssue({ code: "custom", path: ["R2_ENDPOINT"], message: "Set R2_ACCOUNT_ID (Cloudflare R2) or R2_ENDPOINT (other S3)" });
    }
  }
});

export type ServerEnv = z.infer<typeof EnvSchema>;

let cached: ServerEnv | null = null;

export function getEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = EnvSchemaChecked.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid server environment: ${issues}`);
  }
  cached = parsed.data;
  return cached;
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}
