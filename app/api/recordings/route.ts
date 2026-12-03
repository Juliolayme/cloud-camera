import { handle, json, requireUser } from "@/lib/server/api";
import { listRecordingsForUser, toSummary } from "@/lib/server/recordings-repo";

/** GET /api/recordings — the current user's recordings (newest first). */
export const GET = handle(async (req) => {
  const user = await requireUser(req);
  const recordings = listRecordingsForUser(user.id, 100).map((r) => toSummary(r));
  return json({ recordings });
});
