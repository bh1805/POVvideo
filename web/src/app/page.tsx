import { redirect } from "next/navigation";
import { ROLE_HOME, isUserRole } from "@/lib/constants";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, active")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || !profile.active || !isUserRole(profile.role)) {
    redirect("/login?error=no_profile");
  }

  redirect(ROLE_HOME[profile.role]);
}
