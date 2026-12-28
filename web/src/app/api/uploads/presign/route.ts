import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { isUserRole } from "@/lib/constants";
import { getR2Config } from "@/lib/r2";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PRESIGN_EXPIRES_SEC = 900;

interface PresignRequestBody {
  protocol_id?: unknown;
  filename?: unknown;
  contentType?: unknown;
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
    const { client, bucket } = getR2Config();
    const r2RawKey = `raw/${protocolId}/${user.id}/${crypto.randomUUID()}.mp4`;
    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: r2RawKey,
      ContentType: contentType,
    });
    const uploadUrl = await getSignedUrl(client, command, {
      expiresIn: PRESIGN_EXPIRES_SEC,
    });

    return NextResponse.json({
      uploadUrl,
      r2_raw_key: r2RawKey,
      contentType,
      expiresIn: PRESIGN_EXPIRES_SEC,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to presign R2 upload";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
