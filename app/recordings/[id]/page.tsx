import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/server/auth";
import RecordingPlayer from "@/components/RecordingPlayer";

export const dynamic = "force-dynamic";

export default async function RecordingPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const { id } = await params;
  return <RecordingPlayer id={id} isAdmin={user.role === "admin"} />;
}
