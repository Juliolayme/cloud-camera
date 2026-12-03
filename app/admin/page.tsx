import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/server/auth";
import AdminDashboard from "@/components/AdminDashboard";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/recordings");
  return <AdminDashboard username={user.username} />;
}
