import { redirect } from "next/navigation";
import { CollectorPortal } from "@/components/collector/collector-portal";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function CollectorPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login?next=/collector");
  }

  const [{ data: profile }, { data: protocols }, { data: clips }] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("rate_per_accepted_hour_usd")
        .eq("id", user.id)
        .maybeSingle(),
      supabase
        .from("protocols")
        .select("*")
        .eq("active", true)
        .order("created_at", { ascending: false }),
      supabase
        .from("clips")
        .select("*")
        .eq("collector_id", user.id)
        .order("created_at", { ascending: false }),
    ]);

  return (
    <CollectorPortal
      userId={user.id}
      ratePerAcceptedHourUsd={Number(profile?.rate_per_accepted_hour_usd ?? 6)}
      protocols={protocols ?? []}
      initialClips={clips ?? []}
    />
  );
}
