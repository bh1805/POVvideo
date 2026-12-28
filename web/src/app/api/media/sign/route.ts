import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse, type NextRequest } from "next/server";
import { isUserRole } from "@/lib/constants";
import { getR2Config } from "@/lib/r2";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SIGN_EXPIRES_SEC = 3600;

function isSafeMediaKey(key: string): boolean {
  if (!key || key.startsWith("/") || key.includes("..") || key.includes("\\")) {
    return false;
  }
  return key.startsWith("raw/") || key.startsWith("proxies/");
}

export async function GET(request: NextRequest) {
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

  if (!profile || !profile.active || !isUserRole(profile.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const key = request.nextUrl.searchParams.get("key")?.trim() ?? "";
  if (!isSafeMediaKey(key)) {
    return NextResponse.json(
      { error: "Invalid or missing media key" },
      { status: 400 },
    );
  }

  // Query via caller's RLS-scoped Supabase client so users can only sign clips they may access.
  const { data: rawMatch } = await supabase
    .from("clips")
    .select("id")
    .eq("r2_raw_key", key)
    .limit(1)
    .maybeSingle();

  let authorizedClip = rawMatch;
  if (!authorizedClip) {
    const { data: proxyMatch } = await supabase
      .from("clips")
      .select("id")
      .eq("r2_proxy_key", key)
      .limit(1)
      .maybeSingle();
    authorizedClip = proxyMatch;
  }

  if (!authorizedClip) {
    return NextResponse.json(
      { error: "Media object not found or access denied" },
      { status: 404 },
    );
  }

  try {
    const { client, bucket } = getR2Config();
    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
    });
    const url = await getSignedUrl(client, command, {
      expiresIn: SIGN_EXPIRES_SEC,
    });

    return NextResponse.json({
      url,
      key,
      expiresIn: SIGN_EXPIRES_SEC,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to sign media URL";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
