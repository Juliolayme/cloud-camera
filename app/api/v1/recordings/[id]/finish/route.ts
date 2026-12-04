import { z } from "zod";
import { handle, HttpError, json, parseBody, requireDeviceUser, routeId } from "@/lib/server/api";
import { getRecording, markFinishing, toSummary } from "@/lib/server/recordings-repo";
import { readyToAssemble, segmentProgress } from "@/lib/server/segments-repo";
import { FILE_CHUNK_BYTES } from "@/lib/shared/constants";
import { enqueueAssembly } from "@/lib/server/assembly/queue";
import { SEGMENT_MAX_COUNT } from "@/lib/shared/constants";

type Ctx = { params: Promise<{ id: string }> };
const Body = z.object({
  segmentCount: z.number().int().min(1).max(SEGMENT_MAX_COUNT),
  durationMs: z.number().int().min(0).optional(),
  /** true: assemble whatever contiguous prefix is verified now (user gave up on missing segments). */
  partial: z.boolean().optional(),
});

/**
 * POST /api/v1/recordings/:id/finish — the app stopped recording. Declares how many media segments
 * exist. Assembly starts when init + 1..segmentCount are all verified (now, or from the last confirm).
 */
export const POST = handle<Ctx>(async (req, ctx) => {
  const user = await requireDeviceUser(req);
  const id = await routeId(ctx);
  const body = await parseBody(req, Body);
  const rec = getRecording(id);
  if (!rec || rec.user_id !== user.id || rec.device_id !== user.deviceId) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (!["recording", "finishing"].includes(rec.status)) throw new HttpError(409, "BAD_STATE", `Recording is ${rec.status}`);
  const isFile = rec.mode === "file";
  if (isFile && body.segmentCount !== Math.ceil((rec.declared_size ?? 0) / FILE_CHUNK_BYTES)) {
    throw new HttpError(400, "BAD_COUNT", "segmentCount does not match the declared file size");
  }
  markFinishing(id, body.segmentCount, isFile ? null : body.durationMs ?? null);
  const p = segmentProgress(id, body.segmentCount);
  const complete = readyToAssemble(rec.mode, p, body.segmentCount);
  // A partial file is useless; partial assembly is only for interrupted recordings.
  const partial = !isFile && body.partial === true && p.initVerified && p.contiguous >= 1;
  if (complete) enqueueAssembly(id);
  else if (partial) enqueueAssembly(id, true);
  return json({ recording: toSummary(getRecording(id)!), progress: p, assembling: complete || partial });
});
