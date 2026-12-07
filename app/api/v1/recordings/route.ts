import { z } from "zod";
import { enforceRateLimit, handle, HttpError, json, parseBody, requireDeviceUser, requireUser } from "@/lib/server/api";
import { RATE_POLICIES } from "@/lib/server/rate-limit";
import { countActiveRecordings, insertSegmentRecording, listRecordingsForUser, newRecordingId, toSummary } from "@/lib/server/recordings-repo";
import { buildRecordingPrefix, finalKey } from "@/lib/server/storage/keys";
import { getEnv } from "@/lib/server/env";
import { MAX_ACTIVE_RECORDINGS_PER_USER, SEGMENT_MAX_INTERVAL_SEC, SEGMENT_MIN_INTERVAL_SEC } from "@/lib/shared/constants";
import { assertQuota } from "@/lib/server/quota";

const Body = z.object({
  width: z.number().int().min(16).max(8192),
  height: z.number().int().min(16).max(8192),
  targetFps: z.number().min(1).max(240),
  videoBitrate: z.number().int().min(100_000).max(200_000_000),
  audio: z.boolean().default(true),
  segmentIntervalSec: z.number().int().min(SEGMENT_MIN_INTERVAL_SEC).max(SEGMENT_MAX_INTERVAL_SEC).optional(),
  clientInfo: z
    .object({
      model: z.string().max(80).optional(),
      osVersion: z.string().max(40).optional(),
      appVersion: z.string().max(40).optional(),
      qualityMode: z.string().max(32).optional(),
      formatDescription: z.string().max(200).optional(),
      codec: z.string().max(40).optional(),
    })
    .optional(),
});

/**
 * POST /api/v1/recordings — native app starts a segment recording.
 * Returns the recording and the segment interval the app must use (whole seconds; ADR-0001).
 */
export const POST = handle(async (req) => {
  const user = await requireDeviceUser(req);
  await enforceRateLimit("create", user.id, RATE_POLICIES.createRecording);
  const body = await parseBody(req, Body);
  const env = getEnv();
  const maxActive = env.MAX_ACTIVE_RECORDINGS_PER_USER ?? MAX_ACTIVE_RECORDINGS_PER_USER;
  if (countActiveRecordings(user.id) >= maxActive) {
    throw new HttpError(409, "TOO_MANY_ACTIVE", `You already have ${maxActive} unfinished recordings. Finish or abort them first.`);
  }
  assertQuota(user.id, 0);
  const id = newRecordingId();
  const prefix = buildRecordingPrefix(user.id, id);
  const rec = insertSegmentRecording({
    id,
    userId: user.id,
    deviceId: user.deviceId,
    objectKey: finalKey(prefix),
    width: body.width,
    height: body.height,
    targetFps: body.targetFps,
    bitrate: body.videoBitrate,
    segmentIntervalSec: body.segmentIntervalSec ?? env.SEGMENT_INTERVAL_SEC,
    clientInfo: { ...(body.clientInfo ?? {}), audio: body.audio, device: user.deviceId },
  });
  return json({ recording: toSummary(rec), segmentIntervalSec: rec.segment_interval_sec, heartbeatIntervalSec: 5 }, { status: 201 });
});

/** GET /api/v1/recordings — the caller's recordings (newest first). */
export const GET = handle(async (req) => {
  const user = await requireUser(req);
  return json({ recordings: listRecordingsForUser(user.id, 200).map((r) => toSummary(r)) });
});
