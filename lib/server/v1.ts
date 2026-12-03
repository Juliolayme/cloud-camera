import "server-only";
import { z } from "zod";

/** Shared zod pieces for the native-app API (/api/v1). */
export const DeviceInfo = z.object({
  deviceId: z.string().uuid(),
  model: z.string().max(80).optional(),
  osVersion: z.string().max(40).optional(),
  appVersion: z.string().max(40).optional(),
  name: z.string().max(80).optional(),
});

export const LiveStatsSchema = z.object({
  elapsedMs: z.number().int().min(0),
  measuredFps: z.number().min(0).max(240).nullable().optional(),
  droppedFrames: z.number().int().min(0).nullable().optional(),
  pendingBytes: z.number().int().min(0),
  pendingSegments: z.number().int().min(0),
  uploadedBytes: z.number().int().min(0),
  uploadMbps: z.number().min(0).nullable().optional(),
  batteryLevel: z.number().min(0).max(1).nullable().optional(),
  lowPowerMode: z.boolean().nullable().optional(),
  thermalState: z.enum(["nominal", "fair", "serious", "critical"]).nullable().optional(),
  freeDiskBytes: z.number().int().min(0).nullable().optional(),
  network: z.enum(["wifi", "cellular", "none", "unknown"]).nullable().optional(),
  lastSegmentSeq: z.number().int().min(0).nullable().optional(),
});

export function tokensDto(t: { accessToken: string; accessExpiresAt: Date; refreshToken: string; refreshExpiresAt: Date }) {
  return {
    accessToken: t.accessToken,
    accessTokenExpiresAt: t.accessExpiresAt.toISOString(),
    refreshToken: t.refreshToken,
    refreshTokenExpiresAt: t.refreshExpiresAt.toISOString(),
    tokenType: "Bearer" as const,
  };
}
