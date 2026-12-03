import { enforceRateLimit, handle, HttpError, json, parseBody, requireDeviceUser, routeId } from "@/lib/server/api";
import { RATE_POLICIES } from "@/lib/server/rate-limit";
import { getRecording, setHeartbeat } from "@/lib/server/recordings-repo";
import { touchDevice } from "@/lib/server/devices-repo";
import { LiveStatsSchema } from "@/lib/server/v1";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/v1/recordings/:id/heartbeat — live stats every ~5 s while recording (admin live monitor). */
export const POST = handle<Ctx>(async (req, ctx) => {
  const user = await requireDeviceUser(req);
  const id = await routeId(ctx);
  await enforceRateLimit("heartbeat", user.id, RATE_POLICIES.generic);
  const stats = await parseBody(req, LiveStatsSchema);
  const rec = getRecording(id);
  if (!rec || rec.user_id !== user.id || rec.device_id !== user.deviceId) throw new HttpError(404, "NOT_FOUND", "Recording not found");
  if (!["created", "recording", "finishing"].includes(rec.status)) throw new HttpError(409, "BAD_STATE", `Recording is ${rec.status}`);
  setHeartbeat(
    id,
    {
      elapsedMs: stats.elapsedMs,
      measuredFps: stats.measuredFps ?? null,
      droppedFrames: stats.droppedFrames ?? null,
      pendingBytes: stats.pendingBytes,
      pendingSegments: stats.pendingSegments,
      uploadedBytes: stats.uploadedBytes,
      uploadMbps: stats.uploadMbps ?? null,
      batteryLevel: stats.batteryLevel ?? null,
      lowPowerMode: stats.lowPowerMode ?? null,
      thermalState: stats.thermalState ?? null,
      freeDiskBytes: stats.freeDiskBytes ?? null,
      network: stats.network ?? null,
      lastSegmentSeq: stats.lastSegmentSeq ?? null,
    },
    { actualTrackFps: stats.measuredFps ?? null },
  );
  touchDevice(user.deviceId);
  return json({ ok: true, serverTime: new Date().toISOString() });
});
