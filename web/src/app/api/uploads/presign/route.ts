import { NextResponse } from "next/server";
import {
  isUserRole,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_LABEL,
  STORAGE_BUCKET,
} from "@/lib/constants";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface PresignRequestBody {
  protocol_id?: unknown;
  filename?: unknown;
  contentType?: unknown;
  size?: unknown;
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, active")
    .eq("id", user.id)
    .maybeSingle();

  if (
    !profile ||
    !profile.active ||
    !isUserRole(profile.role) ||
    (profile.role !== "collector" && profile.role !== "admin")
  ) {
    return NextResponse.json(
      { error: "Only active collectors or admins may upload clips" },
      { status: 403 },
    );
  }

  let body: PresignRequestBody;
  try {
    body = (await request.json()) as PresignRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const protocolId =
    typeof body.protocol_id === "string" ? body.protocol_id.trim() : "";
  const filename =
    typeof body.filename === "string" ? body.filename.trim() : "";
  const rawContentType =
    typeof body.contentType === "string" ? body.contentType.trim() : "";
  const fileSize =
    typeof body.size === "number" && Number.isFinite(body.size)
      ? body.size
      : null;

  if (!UUID_REGEX.test(protocolId)) {
    return NextResponse.json(
      { error: "protocol_id must be a valid UUID" },
      { status: 400 },
    );
  }

  if (!filename || !filename.toLowerCase().endsWith(".mp4")) {
    return NextResponse.json(
      { error: "filename must be an .mp4 file" },
      { status: 400 },
    );
  }

  const contentType = rawContentType || "video/mp4";
  if (contentType !== "video/mp4") {
    return NextResponse.json(
      { error: "contentType must be video/mp4" },
      { status: 400 },
    );
  }

  if (fileSize !== null && fileSize > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      {
        error: `File exceeds the ${MAX_UPLOAD_LABEL} upload limit on the Supabase Free plan. Trim or compress the clip under ${MAX_UPLOAD_LABEL}.`,
      },
      { status: 413 },
    );
  }

  const { data: protocol } = await supabase
    .from("protocols")
    .select("id, active")
    .eq("id", protocolId)
    .maybeSingle();

  if (!protocol || !protocol.active) {
    return NextResponse.json(
      { error: "Active protocol not found" },
      { status: 404 },
    );
  }

  try {
    // Leading folder segment must match auth.uid() to satisfy pov_clips_insert_own_prefix RLS.
    const r2RawKey = `${user.id}/${protocolId}/${crypto.randomUUID()}.mp4`;
    const { data, error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .createSignedUploadUrl(r2RawKey, { upsert: false });

    if (error || !data?.signedUrl) {
      return NextResponse.json(
        { error: error?.message ?? "Failed to create signed upload URL" },
        { status: 500 },
      );
    }

    return NextResponse.json({
      uploadUrl: data.signedUrl,
      token: data.token,
      path: data.path,
      r2_raw_key: r2RawKey,
      bucket: STORAGE_BUCKET,
      contentType,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Failed to create Supabase Storage signed upload URL";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
