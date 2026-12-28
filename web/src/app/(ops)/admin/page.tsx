import { redirect } from "next/navigation";
import { AdminDashboard } from "@/components/admin/admin-dashboard";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login?next=/admin");
  }

  const { data: currentProfile } = await supabase
    .from("profiles")
    .select("role, active")
    .eq("id", user.id)
    .maybeSingle();

  if (!currentProfile || !currentProfile.active || currentProfile.role !== "admin") {
    redirect("/login?error=no_profile");
  }

  const [{ data: protocols }, { data: clips }, { data: profiles }] =
    await Promise.all([
      supabase
        .from("protocols")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase
        .from("clips")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase
        .from("profiles")
        .select("*")
        .order("created_at", { ascending: false }),
    ]);

  return (
    <AdminDashboard
      initialProtocols={protocols ?? []}
      clips={clips ?? []}
      profiles={profiles ?? []}
    />
  );
}
