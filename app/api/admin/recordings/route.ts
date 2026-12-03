import { z } from "zod";
import { handle, json, requireAdmin } from "@/lib/server/api";
import { listAllRecordings, toSummary } from "@/lib/server/recordings-repo";

const Query = z.object({
  user: z.string().uuid().optional(),
  status: z.enum(["created", "uploading", "completing", "completed", "validating", "validated", "failed", "aborted"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

/** GET /api/admin/recordings?user=&status=&limit=&offset= — every user's recordings (admin). */
export const GET = handle(async (req) => {
  await requireAdmin(req);
  const q = Query.parse(Object.fromEntries(new URL(req.url).searchParams));
  const rows = listAllRecordings({ userId: q.user, status: q.status, limit: q.limit, offset: q.offset });
  const recordings = rows.map((r) => ({
    ...toSummary(r),
    userId: r.user_id,
    username: r.username,
    device: typeof r.client_info?.userAgent === "string" ? (r.client_info.userAgent as string) : null,
    qualityMode: typeof r.client_info?.qualityMode === "string" ? (r.client_info.qualityMode as string) : null,
  }));
  return json({ recordings });
});
