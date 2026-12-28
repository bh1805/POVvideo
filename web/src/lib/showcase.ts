import { STORAGE_BUCKET } from "@/lib/constants";
import { createClient } from "@/lib/supabase/server";
import type { PublicShowcaseSnapshot } from "@/lib/types";

export interface SpecColumn {
  name: string;
  type: string;
  description: string;
}

// Mirrors worker/export_dataset.py clips.parquet & annotations.parquet schemas.
export const CLIPS_PARQUET_SCHEMA: SpecColumn[] = [
  { name: "clip_id", type: "uuid (string)", description: "Unique clip identifier" },
  { name: "protocol_id", type: "uuid (string)", description: "Protocol specification ID" },
  { name: "protocol_title", type: "string", description: "Protocol display title" },
  { name: "vertical", type: "string", description: "Manipulation vertical (e.g. laundry)" },
  { name: "collector_id", type: "uuid (string)", description: "Anonymized collector UUID" },
  { name: "assigned_annotator_id", type: "uuid (string)", description: "Assigned annotator UUID" },
  { name: "reviewed_by_id", type: "uuid (string)", description: "QA reviewer UUID" },
  { name: "status", type: "string", description: "Pipeline status (approved for delivery)" },
  { name: "r2_raw_key", type: "string", description: "Private Storage path: <user_id>/<protocol_id>/<uuid>.mp4" },
  { name: "r2_proxy_key", type: "string", description: "Face-blurred 720p H.264 GOP-15 proxy path" },
  { name: "duration_sec", type: "float64", description: "Clip duration in seconds" },
  { name: "fps", type: "float64", description: "Measured stream frame rate" },
  { name: "width", type: "int64", description: "Oriented raw frame width (px)" },
  { name: "height", type: "int64", description: "Oriented raw frame height (px)" },
  { name: "hand_visibility_pct", type: "float64", description: "MediaPipe sampled hand presence %" },
  { name: "blur_fail_pct", type: "float64", description: "Frames below Laplacian sharpness threshold %" },
  { name: "mean_brightness", type: "float64", description: "Average grayscale luminance (0–255)" },
  { name: "qa_metrics_json", type: "string (JSON)", description: "Full serialized Auto-QA report" },
  { name: "rejection_reason", type: "string | null", description: "QA failure / rework reason if any" },
  { name: "created_at", type: "timestamp (ISO 8601)", description: "Upload registration time (UTC)" },
  { name: "updated_at", type: "timestamp (ISO 8601)", description: "Latest pipeline transition (UTC)" },
];

export const ANNOTATIONS_PARQUET_SCHEMA: SpecColumn[] = [
  { name: "annotation_id", type: "uuid (string)", description: "Unique segment identifier" },
  { name: "clip_id", type: "uuid (string)", description: "Parent clip UUID" },
  { name: "protocol_id", type: "uuid (string)", description: "Protocol specification ID" },
  { name: "protocol_title", type: "string", description: "Protocol display title" },
  { name: "vertical", type: "string", description: "Manipulation vertical" },
  { name: "annotator_id", type: "uuid (string)", description: "Anonymized annotator UUID" },
  { name: "r2_raw_key", type: "string", description: "Raw MP4 storage path" },
  { name: "r2_proxy_key", type: "string", description: "Face-blurred proxy MP4 storage path" },
  { name: "duration_sec", type: "float64", description: "Parent clip duration (s)" },
  { name: "fps", type: "float64", description: "Parent clip frame rate" },
  { name: "width", type: "int64", description: "Parent clip width (px)" },
  { name: "height", type: "int64", description: "Parent clip height (px)" },
  { name: "start_sec", type: "float64", description: "Segment start timestamp (s)" },
  { name: "end_sec", type: "float64", description: "Segment end timestamp (s)" },
  { name: "segment_duration_sec", type: "float64", description: "end_sec - start_sec (s)" },
  { name: "subtask_label", type: "string", description: "Concise natural-language subtask phrase" },
  { name: "action_verb", type: "string", description: "Controlled verb enforced by DB trigger" },
  { name: "target_object", type: "string", description: "Primary manipulated object" },
  { name: "hand_used", type: "enum", description: "left | right | both" },
  { name: "outcome", type: "enum", description: "success | failure | recovery" },
  { name: "notes", type: "string | null", description: "Optional annotator edge-case notes" },
  { name: "created_at", type: "timestamp (ISO 8601)", description: "Segment creation time (UTC)" },
];

export async function fetchPublicShowcaseSnapshot(): Promise<PublicShowcaseSnapshot> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_public_showcase_snapshot");

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to load public showcase metrics");
  }

  return {
    generated_at: String(data.generated_at),
    active_protocols: Number(data.active_protocols ?? 0),
    total_clips: Number(data.total_clips ?? 0),
    ready_or_in_pipeline_clips: Number(data.ready_or_in_pipeline_clips ?? 0),
    approved_clips: Number(data.approved_clips ?? 0),
    approved_hours: Number(data.approved_hours ?? 0),
    total_annotations: Number(data.total_annotations ?? 0),
    unique_verbs: Number(data.unique_verbs ?? 0),
    avg_hand_visibility_pct:
      data.avg_hand_visibility_pct === null || data.avg_hand_visibility_pct === undefined
        ? null
        : Number(data.avg_hand_visibility_pct),
    avg_blur_fail_pct:
      data.avg_blur_fail_pct === null || data.avg_blur_fail_pct === undefined
        ? null
        : Number(data.avg_blur_fail_pct),
    protocols: Array.isArray(data.protocols) ? data.protocols : [],
  };
}

export function buildDatasetSpecJson(snapshot: PublicShowcaseSnapshot) {
  return {
    spec_version: "1.0",
    platform: "POV Robotics Video Data Platform",
    generated_at: snapshot.generated_at,
    live_pipeline_metrics: {
      active_protocols: snapshot.active_protocols,
      total_clips: snapshot.total_clips,
      ready_or_in_pipeline_clips: snapshot.ready_or_in_pipeline_clips,
      approved_clips: snapshot.approved_clips,
      approved_hours: snapshot.approved_hours,
      total_annotations: snapshot.total_annotations,
      unique_verbs: snapshot.unique_verbs,
      avg_hand_visibility_pct: snapshot.avg_hand_visibility_pct,
      avg_blur_fail_pct: snapshot.avg_blur_fail_pct,
    },
    storage_and_video_contract: {
      provider: "Supabase Storage",
      bucket: STORAGE_BUCKET,
      visibility: "private",
      raw_key_pattern: "<user_id>/<protocol_id>/<uuid>.mp4",
      proxy_key_pattern: "proxies/<clip_id>.mp4",
      proxy_encoding: {
        codec: "libx264",
        max_height_px: 720,
        pixel_format: "yuv420p",
        gop_size: 15,
        faststart: true,
        face_blur: "Gaussian blur over MediaPipe/Haar detected face boxes (+15% padding)",
      },
      delivery_files: ["clips.parquet", "annotations.parquet", "manifest.json"],
      optional_signed_url_columns: ["raw_url", "proxy_url"],
    },
    auto_qa_defaults: {
      sample_fps: 3.0,
      blur_laplacian_threshold: 100.0,
      min_mean_brightness: 40.0,
      max_mean_brightness: 220.0,
    },
    schemas: {
      "clips.parquet": CLIPS_PARQUET_SCHEMA,
      "annotations.parquet": ANNOTATIONS_PARQUET_SCHEMA,
    },
    active_protocols: snapshot.protocols,
  };
}

export function buildDatasetSpecMarkdown(snapshot: PublicShowcaseSnapshot): string {
  const lines: string[] = [
    "# POV Robotics Video Dataset Specification",
    "",
    `Generated: ${snapshot.generated_at}`,
    "",
    "## Live Pipeline Snapshot",
    `- Active Protocols: ${snapshot.active_protocols}`,
    `- Total Clips: ${snapshot.total_clips}`,
    `- Clips In Pipeline / Ready: ${snapshot.ready_or_in_pipeline_clips}`,
    `- Approved Clips: ${snapshot.approved_clips}`,
    `- Approved Hours: ${snapshot.approved_hours.toFixed(2)}`,
    `- Temporal Annotations: ${snapshot.total_annotations}`,
    `- Controlled Verb Vocabulary: ${snapshot.unique_verbs}`,
    `- Avg Hand Visibility: ${snapshot.avg_hand_visibility_pct !== null ? `${snapshot.avg_hand_visibility_pct.toFixed(1)}%` : "Pending processed clips"}`,
    `- Avg Blur Fail Rate: ${snapshot.avg_blur_fail_pct !== null ? `${snapshot.avg_blur_fail_pct.toFixed(1)}%` : "Pending processed clips"}`,
    "",
    "## Storage & Delivery Contract",
    `- Storage Backend: Private Supabase Storage bucket (\`${STORAGE_BUCKET}\`)`,
    "- Raw Object Pattern: `<user_id>/<protocol_id>/<uuid>.mp4`",
    "- Proxy Object Pattern: `proxies/<clip_id>.mp4` (720p max height, H.264 `yuv420p`, GOP 15, `+faststart`, face-blurred)",
    "- Delivery Bundle: `clips.parquet`, `annotations.parquet`, `manifest.json` (plus optional expiring `raw_url` / `proxy_url`)",
    "",
    "## `clips.parquet` Schema",
    "| Column | Type | Description |",
    "| --- | --- | --- |",
    ...CLIPS_PARQUET_SCHEMA.map((c) => `| \`${c.name}\` | ${c.type} | ${c.description} |`),
    "",
    "## `annotations.parquet` Schema",
    "| Column | Type | Description |",
    "| --- | --- | --- |",
    ...ANNOTATIONS_PARQUET_SCHEMA.map((c) => `| \`${c.name}\` | ${c.type} | ${c.description} |`),
    "",
    "## Active Collection Protocols",
  ];

  if (snapshot.protocols.length === 0) {
    lines.push("", "_No active protocols published._");
  } else {
    for (const protocol of snapshot.protocols) {
      lines.push(
        "",
        `### ${protocol.title} (\`${protocol.vertical}\`)`,
        `- Minimum FPS: ${protocol.min_fps}`,
        `- Minimum Height: ${protocol.min_height}px`,
        `- Min Hand Visibility: ${Number(protocol.min_hand_visibility_pct).toFixed(1)}%`,
        `- Max Blur Fail Rate: ${Number(protocol.max_blur_fail_pct).toFixed(1)}%`,
        `- Allowed Verbs: ${protocol.allowed_verbs.map((v) => `\`${v}\``).join(", ")}`,
        "",
        protocol.instructions_md.trim(),
      );
    }
  }

  return lines.join("\n") + "\n";
}
