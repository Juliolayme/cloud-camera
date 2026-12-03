import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/server/auth";
import RecordingsList from "@/components/RecordingsList";

export const dynamic = "force-dynamic";

export default async function RecordingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return <RecordingsList isAdmin={user.role === "admin"} />;
}
