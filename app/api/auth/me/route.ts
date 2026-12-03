import { getCurrentUser } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/api";

export const GET = handle(async () => {
  const user = await getCurrentUser();
  return json({ user });
});
