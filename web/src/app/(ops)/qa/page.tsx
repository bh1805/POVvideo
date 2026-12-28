import { redirect } from "next/navigation";
import { QaReviewQueue } from "@/components/qa/qa-review-queue";
import { createClient } from "@/lib/supabase/server";
import type { AnnotationRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function QaPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login?next=/qa");
  }

  const { data: currentProfile } = await supabase
    .from("profiles")
    .select("role, active")
    .eq("id", user.id)
    .maybeSingle();

  if (
    !currentProfile ||
    !currentProfile.active ||
    (currentProfile.role !== "qa" && currentProfile.role !== "admin")
  ) {
    redirect("/login?error=no_profile");
  }

  const [{ data: clips }, { data: protocols }, { data: profiles }] =
    await Promise.all([
      supabase
        .from("clips")
        .select("*")
        .eq("status", "in_qa")
        .order("updated_at", { ascending: true }),
      supabase.from("protocols").select("*"),
      supabase.from("profiles").select("*"),
    ]);

  const inQaClips = clips ?? [];
  const clipIds = inQaClips.map((c) => c.id);

  let annotations: AnnotationRow[] = [];
  if (clipIds.length > 0) {
    const { data } = await supabase
      .from("annotations")
      .select("*")
      .in("clip_id", clipIds)
      .order("start_sec", { ascending: true });
    annotations = data ?? [];
  }

  return (
    <QaReviewQueue
      userId={user.id}
      initialClips={inQaClips}
      protocols={protocols ?? []}
      profiles={profiles ?? []}
      initialAnnotations={annotations}
    />
  );
}
