import { NextResponse, type NextRequest } from "next/server";
import { isUserRole, STORAGE_BUCKET } from "@/lib/constants";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SIGN_EXPIRES_SEC = 3600;

const UUID_PREFIX_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\//i;

function isSafeMediaKey(key: string): boolean {
  if (!key || key.startsWith("/") || key.includes("..") || key.includes("\\")) {
    return false;
  }
  return (
    UUID_PREFIX_REGEX.test(key) ||
    key.startsWith("proxies/") ||
    key.startsWith("raw/")
  );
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
    const { data, error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .createSignedUrl(key, SIGN_EXPIRES_SEC);

    if (error || !data?.signedUrl) {
      return NextResponse.json(
        { error: error?.message ?? "Failed to sign media URL" },
        { status: 500 },
      );
    }

    return NextResponse.json({
      url: data.signedUrl,
      key,
      expiresIn: SIGN_EXPIRES_SEC,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to sign media URL";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
