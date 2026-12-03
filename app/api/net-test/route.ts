import { enforceRateLimit, handle, HttpError, json, requireUser } from "@/lib/server/api";
import { NET_TEST_MAX_BYTES } from "@/lib/shared/constants";

const policy = { limit: 60, windowMs: 10 * 60_000 } as const;

/**
 * POST /api/net-test — upload speed probe. The client sends N bytes of random data; the server
 * drains the stream without buffering it and answers with the byte count and server-side time.
 * The client computes Mbps from its own send timing. Capped at NET_TEST_MAX_BYTES.
 */
export const POST = handle(async (req) => {
  const user = await requireUser(req);
  await enforceRateLimit("net-test", user.id, policy);
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isInteger(declared) && declared > NET_TEST_MAX_BYTES) {
    throw new HttpError(413, "TOO_LARGE", `Probe body must be at most ${NET_TEST_MAX_BYTES} bytes`);
  }
  if (!req.body) throw new HttpError(400, "NO_BODY", "Empty body");
  const t0 = Date.now();
  let bytes = 0;
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > NET_TEST_MAX_BYTES) {
      await reader.cancel();
      throw new HttpError(413, "TOO_LARGE", `Probe body must be at most ${NET_TEST_MAX_BYTES} bytes`);
    }
  }
  return json({ bytes, serverMs: Date.now() - t0 });
});

/** GET /api/net-test — tiny response for a round-trip-time probe. */
export const GET = handle(async (req) => {
  await requireUser(req);
  return json({ ok: true, t: Date.now() });
});
