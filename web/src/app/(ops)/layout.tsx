import { redirect } from "next/navigation";
import { TopNav } from "@/components/top-nav";
import { isUserRole } from "@/lib/constants";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function OpsLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("email, role, active")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || !profile.active || !isUserRole(profile.role)) {
    redirect("/login?error=no_profile");
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <TopNav email={profile.email} role={profile.role} />
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
