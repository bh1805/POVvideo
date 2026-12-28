import { redirect } from "next/navigation";
import { AnnotatorWorkspace } from "@/components/annotator/annotator-workspace";
import { createClient } from "@/lib/supabase/server";
import type { AnnotationRow, ProtocolRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function AnnotatorPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login?next=/annotator");
  }

  const { data: activeClip } = await supabase
    .from("clips")
    .select("*")
    .eq("assigned_annotator_id", user.id)
    .eq("status", "in_annotation")
    .order("updated_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  let protocol: ProtocolRow | null = null;
  let annotations: AnnotationRow[] = [];

  if (activeClip) {
    const [protocolRes, annotationsRes] = await Promise.all([
      activeClip.protocol_id
        ? supabase
            .from("protocols")
            .select("*")
            .eq("id", activeClip.protocol_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      supabase
        .from("annotations")
        .select("*")
        .eq("clip_id", activeClip.id)
        .order("start_sec", { ascending: true }),
    ]);
    protocol = protocolRes.data ?? null;
    annotations = annotationsRes.data ?? [];
  }

  return (
    <AnnotatorWorkspace
      userId={user.id}
      initialClip={activeClip ?? null}
      initialProtocol={protocol}
      initialAnnotations={annotations}
    />
  );
}
