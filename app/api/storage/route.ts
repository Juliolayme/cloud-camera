import { handle, json, requireUser } from "@/lib/server/api";
import { getStorage } from "@/lib/server/storage";

/** GET /api/storage — backend kind and free disk space (local backend), for the recorder UI. */
export const GET = handle(async (req) => {
  await requireUser(req);
  return json(await getStorage().status());
});
