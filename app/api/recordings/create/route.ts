import { z } from "zod";
import { enforceRateLimit, handle, HttpError, json, parseBody, requireUser } from "@/lib/server/api";
import { RATE_POLICIES } from "@/lib/server/rate-limit";
import { countActiveRecordings, insertRecording, newRecordingId, toSummary } from "@/lib/server/recordings-repo";
import { buildObjectKey } from "@/lib/server/storage/keys";
import { getEnv } from "@/lib/server/env";
import { MAX_ACTIVE_RECORDINGS_PER_USER } from "@/lib/shared/constants";
import type { CreateRecordingResponse } from "@/lib/shared/types";
import { assertQuota } from "@/lib/server/quota";

const ALLOWED_MIME = /^video\/(mp4|webm|quicktime|x-matroska)(;.*)?$/i;

const Body = z.object({
  mimeType: z.string().max(200).regex(ALLOWED_MIME, "Unsupported MIME type"),
  width: z.number().int().min(16).max(8192).optional(),
  height: z.number().int().min(16).max(8192).optional(),
  targetFps: z.number().min(1).max(240).optional(),
  actualTrackFps: z.number().min(0).max(240).optional(),
  bitrate: z.number().int().min(0).max(200_000_000).optional(),
  clientInfo: z
    .object({
      userAgent: z.string().max(500).optional(),
      qualityMode: z.string().max(32).optional(),
      recorderMimeType: z.string().max(200).optional(),
      recorderVideoBitsPerSecond: z.number().min(0).max(200_000_000).optional(),
    })
    .optional(),
});

/** POST /api/recordings/create — creates the DB row and allocates a private object key. */
export const POST = handle(async (req) => {
  const user = await requireUser(req);
  await enforceRateLimit("create", user.id, RATE_POLICIES.createRecording);
  const body = await parseBody(req, Body);

  const maxActive = getEnv().MAX_ACTIVE_RECORDINGS_PER_USER ?? MAX_ACTIVE_RECORDINGS_PER_USER;
  if (countActiveRecordings(user.id) >= maxActive) {
    throw new HttpError(409, "TOO_MANY_ACTIVE", `You already have ${maxActive} unfinished recordings. Complete or abort them first.`);
  }

  assertQuota(user.id, 0);
  const id = newRecordingId();
  const rec = insertRecording({
    id,
    userId: user.id,
    objectKey: buildObjectKey(user.id, id, body.mimeType),
    mimeType: body.mimeType,
    width: body.width,
    height: body.height,
    targetFps: body.targetFps,
    actualTrackFps: body.actualTrackFps,
    bitrate: body.bitrate,
    clientInfo: body.clientInfo,
  });
  const res: CreateRecordingResponse = { recording: toSummary(rec) };
  return json(res, { status: 201 });
});
