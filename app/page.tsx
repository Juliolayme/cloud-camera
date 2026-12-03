import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/server/auth";
import RecorderScreen from "@/components/RecorderScreen";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return <RecorderScreen username={user.username} isAdmin={user.role === "admin"} />;
}
