import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { PilotDeliveryFormat, PilotResolution } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const ALLOWED_RESOLUTIONS = new Set<PilotResolution>(["720p", "1080p", "1440p", "4k"]);
const ALLOWED_FPS = new Set<number>([24, 30, 60]);
const ALLOWED_FORMATS = new Set<PilotDeliveryFormat>([
  "parquet_mp4",
  "webdataset",
  "lerobot_v2",
  "custom",
]);

interface PilotLeadPayload {
  lab_name?: unknown;
  contact_name?: unknown;
  contact_email?: unknown;
  vertical?: unknown;
  target_hours?: unknown;
  min_resolution?: unknown;
  min_fps?: unknown;
  delivery_format?: unknown;
  use_case_notes?: unknown;
  website?: unknown; // honeypot
}

function readTrimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function POST(request: Request) {
  let body: PilotLeadPayload;
  try {
    body = (await request.json()) as PilotLeadPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // Silently ignore bot submissions filling the hidden honeypot field.
  if (readTrimmed(body.website).length > 0) {
    return NextResponse.json({ ok: true, accepted: true }, { status: 201 });
  }

  const labName = readTrimmed(body.lab_name);
  const contactName = readTrimmed(body.contact_name);
  const contactEmail = readTrimmed(body.contact_email).toLowerCase();
  const vertical = readTrimmed(body.vertical);
  const minResolution = readTrimmed(body.min_resolution) || "1080p";
  const deliveryFormat = readTrimmed(body.delivery_format) || "parquet_mp4";
  const useCaseNotes = readTrimmed(body.use_case_notes);
  const rawHours = Number(body.target_hours ?? 50);
  const rawFps = Number(body.min_fps ?? 30);

  if (labName.length < 2 || labName.length > 160) {
    return NextResponse.json(
      { error: "Lab or company name must be between 2 and 160 characters." },
      { status: 400 },
    );
  }
  if (contactName.length < 2 || contactName.length > 120) {
    return NextResponse.json(
      { error: "Contact name must be between 2 and 120 characters." },
      { status: 400 },
    );
  }
  if (!EMAIL_REGEX.test(contactEmail) || contactEmail.length > 254) {
    return NextResponse.json(
      { error: "Enter a valid work email address." },
      { status: 400 },
    );
  }
  if (vertical.length < 2 || vertical.length > 80) {
    return NextResponse.json(
      { error: "Select or enter a target robotics vertical (2–80 characters)." },
      { status: 400 },
    );
  }
  if (!Number.isInteger(rawHours) || rawHours < 10 || rawHours > 5000) {
    return NextResponse.json(
      { error: "Target hours must be a whole number between 10 and 5,000." },
      { status: 400 },
    );
  }
  if (!ALLOWED_RESOLUTIONS.has(minResolution as PilotResolution)) {
    return NextResponse.json(
      { error: "Invalid minimum resolution selection." },
      { status: 400 },
    );
  }
  if (!ALLOWED_FPS.has(rawFps)) {
    return NextResponse.json(
      { error: "Minimum FPS must be 24, 30, or 60." },
      { status: 400 },
    );
  }
  if (!ALLOWED_FORMATS.has(deliveryFormat as PilotDeliveryFormat)) {
    return NextResponse.json(
      { error: "Invalid delivery format selection." },
      { status: 400 },
    );
  }
  if (useCaseNotes.length > 2000) {
    return NextResponse.json(
      { error: "Use-case notes must be 2,000 characters or fewer." },
      { status: 400 },
    );
  }

  try {
    const supabase = await createClient();
    // Do not chain .select(): anon has insert-only RLS and cannot read pilot_leads back.
    const { error } = await supabase.from("pilot_leads").insert({
      lab_name: labName,
      contact_name: contactName,
      contact_email: contactEmail,
      vertical,
      target_hours: rawHours,
      min_resolution: minResolution as PilotResolution,
      min_fps: rawFps as 24 | 30 | 60,
      delivery_format: deliveryFormat as PilotDeliveryFormat,
      use_case_notes: useCaseNotes,
      status: "new",
    });

    if (error) {
      return NextResponse.json(
        { error: error.message || "Failed to save pilot request." },
        { status: 500 },
      );
    }

    return NextResponse.json(
      {
        ok: true,
        lab_name: labName,
        target_hours: rawHours,
        message: `Received ${rawHours}-hour pilot request for ${labName}. We'll follow up at ${contactEmail}.`,
      },
      { status: 201 },
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unexpected error saving pilot request.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
