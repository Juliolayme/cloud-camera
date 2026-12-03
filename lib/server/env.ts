import "server-only";
import { z } from "zod";

/**
 * Server environment. Validated once at first access.
 * Secrets (R2 keys, session secret) never leave this module and are never logged.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // Cloudflare R2 (S3-compatible)
  R2_ACCOUNT_ID: z.string().min(1, "R2_ACCOUNT_ID is required"),
  R2_ACCESS_KEY_ID: z.string().min(1, "R2_ACCESS_KEY_ID is required"),
  R2_SECRET_ACCESS_KEY: z.string().min(1, "R2_SECRET_ACCESS_KEY is required"),
  R2_BUCKET: z.string().min(1, "R2_BUCKET is required"),
  /** Optional override, e.g. for a jurisdiction-specific endpoint. */
  R2_ENDPOINT: z.string().url().optional(),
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
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(24 * 7),

  // Database (SQLite file path)
  DATABASE_PATH: z.string().default("./data/cloud-camera.db"),

  // Origin allowed to call the API (same origin as the site). Used for CSRF/Origin checks.
  APP_ORIGIN: z.string().url(),

  // Limits
  MAX_RECORDING_BYTES: z.coerce.number().int().positive().optional(),
  MAX_ACTIVE_RECORDINGS_PER_USER: z.coerce.number().int().positive().optional(),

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

export type ServerEnv = z.infer<typeof EnvSchema>;

let cached: ServerEnv | null = null;

export function getEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(process.env);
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
