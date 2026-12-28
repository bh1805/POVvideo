"""Export approved egocentric POV clips and temporal annotations to Parquet."""

from __future__ import annotations

import argparse
import json
import os
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

PAGE_SIZE = 1000


def _fetch_all_rows(
    query_factory: Callable[[], Any],
    page_size: int = PAGE_SIZE,
) -> list[dict[str, Any]]:
    """Paginate through Supabase/PostgREST results to avoid the 1000-row cap."""
    rows: list[dict[str, Any]] = []
    start = 0
    while True:
        resp = query_factory().range(start, start + page_size - 1).execute()
        batch = resp.data or []
        rows.extend(batch)
        if len(batch) < page_size:
            break
        start += page_size
    return rows


def _create_supabase_client() -> Any:
    from supabase import create_client

    return create_client(
        os.environ["SUPABASE_URL"].strip(),
        os.environ["SUPABASE_SERVICE_ROLE_KEY"].strip(),
    )


def _create_presign_fn(expires_in: int) -> Callable[[str], str]:
    import boto3

    endpoint = os.getenv("R2_ENDPOINT_URL", "").strip()
    if not endpoint:
        account_id = os.environ["R2_ACCOUNT_ID"].strip()
        endpoint = f"https://{account_id}.r2.cloudflarestorage.com"

    bucket = os.environ["R2_BUCKET_NAME"].strip()
    s3 = boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"].strip(),
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"].strip(),
        region_name=os.getenv("R2_REGION", "auto").strip() or "auto",
    )

    def _presign(key: str) -> str:
        return s3.generate_presigned_url(
            "get_object",
            Params={"Bucket": bucket, "Key": key},
            ExpiresIn=expires_in,
        )

    return _presign


def build_dataset_tables(
    clips: list[dict[str, Any]],
    annotations: list[dict[str, Any]],
    protocols: list[dict[str, Any]],
    presign_fn: Callable[[str], str] | None = None,
) -> tuple[Any, Any]:
    """Build normalized clips and joined annotations DataFrames for Parquet export."""
    import pandas as pd

    protocol_map = {p["id"]: p for p in protocols}
    clip_map = {c["id"]: c for c in clips}

    clip_records: list[dict[str, Any]] = []
    for clip in clips:
        proto = protocol_map.get(clip.get("protocol_id"), {})
        qa_metrics = clip.get("qa_metrics") or {}
        raw_key = clip.get("r2_raw_key")
        proxy_key = clip.get("r2_proxy_key")
        record: dict[str, Any] = {
            "clip_id": clip.get("id"),
            "protocol_id": clip.get("protocol_id"),
            "protocol_title": proto.get("title"),
            "vertical": proto.get("vertical"),
            "collector_id": clip.get("collector_id"),
            "assigned_annotator_id": clip.get("assigned_annotator_id"),
            "reviewed_by_id": clip.get("reviewed_by_id"),
            "status": clip.get("status"),
            "r2_raw_key": raw_key,
            "r2_proxy_key": proxy_key,
            "duration_sec": float(clip["duration_sec"]) if clip.get("duration_sec") is not None else None,
            "fps": float(clip["fps"]) if clip.get("fps") is not None else None,
            "width": int(clip["width"]) if clip.get("width") is not None else None,
            "height": int(clip["height"]) if clip.get("height") is not None else None,
            "hand_visibility_pct": (
                float(qa_metrics["hand_visibility_pct"])
                if qa_metrics.get("hand_visibility_pct") is not None
                else None
            ),
            "blur_fail_pct": (
                float(qa_metrics["blur_fail_pct"])
                if qa_metrics.get("blur_fail_pct") is not None
                else None
            ),
            "mean_brightness": (
                float(qa_metrics["mean_brightness"])
                if qa_metrics.get("mean_brightness") is not None
                else None
            ),
            "qa_metrics_json": json.dumps(qa_metrics, sort_keys=True),
            "rejection_reason": clip.get("rejection_reason"),
            "created_at": clip.get("created_at"),
            "updated_at": clip.get("updated_at"),
        }
        if presign_fn is not None:
            record["raw_url"] = presign_fn(raw_key) if raw_key else None
            record["proxy_url"] = presign_fn(proxy_key) if proxy_key else None
        clip_records.append(record)

    ann_records: list[dict[str, Any]] = []
    for ann in annotations:
        clip = clip_map.get(ann.get("clip_id"))
        if clip is None:
            continue
        proto = protocol_map.get(clip.get("protocol_id"), {})
        start_sec = float(ann["start_sec"])
        end_sec = float(ann["end_sec"])
        ann_records.append(
            {
                "annotation_id": ann.get("id"),
                "clip_id": ann.get("clip_id"),
                "protocol_id": clip.get("protocol_id"),
                "protocol_title": proto.get("title"),
                "vertical": proto.get("vertical"),
                "annotator_id": ann.get("annotator_id"),
                "r2_raw_key": clip.get("r2_raw_key"),
                "r2_proxy_key": clip.get("r2_proxy_key"),
                "duration_sec": float(clip["duration_sec"]) if clip.get("duration_sec") is not None else None,
                "fps": float(clip["fps"]) if clip.get("fps") is not None else None,
                "width": int(clip["width"]) if clip.get("width") is not None else None,
                "height": int(clip["height"]) if clip.get("height") is not None else None,
                "start_sec": start_sec,
                "end_sec": end_sec,
                "segment_duration_sec": round(end_sec - start_sec, 3),
                "subtask_label": ann.get("subtask_label"),
                "action_verb": ann.get("action_verb"),
                "target_object": ann.get("target_object"),
                "hand_used": ann.get("hand_used"),
                "outcome": ann.get("outcome"),
                "notes": ann.get("notes"),
                "created_at": ann.get("created_at"),
            }
        )

    clip_columns = [
        "clip_id",
        "protocol_id",
        "protocol_title",
        "vertical",
        "collector_id",
        "assigned_annotator_id",
        "reviewed_by_id",
        "status",
        "r2_raw_key",
        "r2_proxy_key",
        "duration_sec",
        "fps",
        "width",
        "height",
        "hand_visibility_pct",
        "blur_fail_pct",
        "mean_brightness",
        "qa_metrics_json",
        "rejection_reason",
        "created_at",
        "updated_at",
    ]
    if presign_fn is not None:
        clip_columns.extend(["raw_url", "proxy_url"])

    ann_columns = [
        "annotation_id",
        "clip_id",
        "protocol_id",
        "protocol_title",
        "vertical",
        "annotator_id",
        "r2_raw_key",
        "r2_proxy_key",
        "duration_sec",
        "fps",
        "width",
        "height",
        "start_sec",
        "end_sec",
        "segment_duration_sec",
        "subtask_label",
        "action_verb",
        "target_object",
        "hand_used",
        "outcome",
        "notes",
        "created_at",
    ]

    clips_df = pd.DataFrame(clip_records, columns=clip_columns)
    anns_df = pd.DataFrame(ann_records, columns=ann_columns)
    return clips_df, anns_df


def export_to_parquet(
    output_dir: str | Path,
    clips: list[dict[str, Any]],
    annotations: list[dict[str, Any]],
    protocols: list[dict[str, Any]],
    presign_fn: Callable[[str], str] | None = None,
) -> dict[str, Any]:
    """Write clips.parquet, annotations.parquet, and manifest.json to output_dir."""
    out_path = Path(output_dir)
    out_path.mkdir(parents=True, exist_ok=True)

    clips_df, anns_df = build_dataset_tables(clips, annotations, protocols, presign_fn=presign_fn)

    clips_file = out_path / "clips.parquet"
    anns_file = out_path / "annotations.parquet"
    manifest_file = out_path / "manifest.json"

    clips_df.to_parquet(clips_file, engine="pyarrow", index=False)
    anns_df.to_parquet(anns_file, engine="pyarrow", index=False)

    total_duration_sec = float(clips_df["duration_sec"].dropna().sum()) if not clips_df.empty else 0.0
    verb_counts = dict(sorted(Counter(anns_df["action_verb"].dropna().tolist()).items())) if not anns_df.empty else {}
    outcome_counts = dict(sorted(Counter(anns_df["outcome"].dropna().tolist()).items())) if not anns_df.empty else {}

    manifest = {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "clip_count": int(len(clips_df)),
        "annotation_count": int(len(anns_df)),
        "total_duration_sec": round(total_duration_sec, 2),
        "total_duration_hours": round(total_duration_sec / 3600.0, 4),
        "action_verb_counts": verb_counts,
        "outcome_counts": outcome_counts,
        "files": {
            "clips": str(clips_file),
            "annotations": str(anns_file),
        },
    }
    manifest_file.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def fetch_and_export(
    output_dir: str | Path,
    status: str = "approved",
    protocol_id: str | None = None,
    include_presigned_urls: bool = False,
    presign_expires_sec: int = 3600,
) -> dict[str, Any]:
    supabase = _create_supabase_client()

    protocols = _fetch_all_rows(
        lambda: supabase.table("protocols").select("*").order("created_at", desc=False)
    )

    def _clips_query() -> Any:
        q = supabase.table("clips").select("*").eq("status", status)
        if protocol_id:
            q = q.eq("protocol_id", protocol_id)
        return q.order("created_at", desc=False).order("id", desc=False)

    clips = _fetch_all_rows(_clips_query)
    clip_ids = [c["id"] for c in clips]

    annotations: list[dict[str, Any]] = []
    chunk_size = 200
    for i in range(0, len(clip_ids), chunk_size):
        id_chunk = clip_ids[i : i + chunk_size]
        batch = _fetch_all_rows(
            lambda ids=id_chunk: (
                supabase.table("annotations")
                .select("*")
                .in_("clip_id", ids)
                .order("clip_id", desc=False)
                .order("start_sec", desc=False)
            )
        )
        annotations.extend(batch)

    presign_fn = _create_presign_fn(presign_expires_sec) if include_presigned_urls else None
    return export_to_parquet(
        output_dir=output_dir,
        clips=clips,
        annotations=annotations,
        protocols=protocols,
        presign_fn=presign_fn,
    )


def main() -> None:
    from dotenv import load_dotenv

    load_dotenv()

    parser = argparse.ArgumentParser(description="Export approved POV video dataset to Parquet")
    parser.add_argument("--output-dir", default="./exports", help="Directory for Parquet outputs and manifest.json")
    parser.add_argument("--status", default="approved", help="Clip status to export (default: approved)")
    parser.add_argument("--protocol-id", default=None, help="Optional protocol UUID filter")
    parser.add_argument(
        "--include-presigned-urls",
        action="store_true",
        help="Include temporary R2 presigned GET URLs in clips.parquet",
    )
    parser.add_argument(
        "--presign-expires-sec",
        type=int,
        default=3600,
        help="Expiration window for presigned URLs in seconds",
    )
    args = parser.parse_args()

    manifest = fetch_and_export(
        output_dir=args.output_dir,
        status=args.status,
        protocol_id=args.protocol_id,
        include_presigned_urls=args.include_presigned_urls,
        presign_expires_sec=args.presign_expires_sec,
    )
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
