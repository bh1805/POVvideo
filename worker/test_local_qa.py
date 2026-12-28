"""Offline verification suite for the Phase 1 Auto-QA worker and dataset exporter."""

from __future__ import annotations

import importlib.util
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

WORKER_DIR = Path(__file__).resolve().parent
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

import export_dataset  # noqa: E402
import qa_worker  # noqa: E402

HAS_CV2 = importlib.util.find_spec("cv2") is not None
HAS_MEDIAPIPE = importlib.util.find_spec("mediapipe") is not None
HAS_NUMPY = importlib.util.find_spec("numpy") is not None
HAS_PANDAS = importlib.util.find_spec("pandas") is not None
HAS_PYARROW = importlib.util.find_spec("pyarrow") is not None
HAS_FFMPEG = shutil.which("ffmpeg") is not None and shutil.which("ffprobe") is not None


class _FakeQuery:
    def __init__(self, store: dict[str, list[dict]], table: str) -> None:
        self._store = store
        self._table = table
        self._op = "select"
        self._payload: dict | None = None
        self._filters: list[tuple[str, str, object]] = []
        self._orders: list[tuple[str, bool]] = []
        self._limit: int | None = None
        self._range: tuple[int, int] | None = None

    def select(self, _cols: str = "*") -> _FakeQuery:
        self._op = "select"
        return self

    def update(self, payload: dict) -> _FakeQuery:
        self._op = "update"
        self._payload = dict(payload)
        return self

    def eq(self, col: str, val: object) -> _FakeQuery:
        self._filters.append(("eq", col, val))
        return self

    def in_(self, col: str, vals: list[object]) -> _FakeQuery:
        self._filters.append(("in", col, set(vals)))
        return self

    def order(self, col: str, desc: bool = False) -> _FakeQuery:
        self._orders.append((col, desc))
        return self

    def limit(self, n: int) -> _FakeQuery:
        self._limit = n
        return self

    def range(self, start: int, end: int) -> _FakeQuery:
        self._range = (start, end)
        return self

    def _matches(self, row: dict) -> bool:
        for kind, col, val in self._filters:
            if kind == "eq" and row.get(col) != val:
                return False
            if kind == "in" and row.get(col) not in val:  # type: ignore[operator]
                return False
        return True

    def execute(self) -> SimpleNamespace:
        rows = self._store.setdefault(self._table, [])
        matched = [r for r in rows if self._matches(r)]
        for col, desc in reversed(self._orders):
            matched.sort(key=lambda r, c=col: (r.get(c) is None, r.get(c)), reverse=desc)

        if self._op == "update":
            assert self._payload is not None
            updated = []
            for row in matched:
                row.update(self._payload)
                updated.append(dict(row))
            return SimpleNamespace(data=updated)

        if self._range is not None:
            start, end = self._range
            matched = matched[start : end + 1]
        if self._limit is not None:
            matched = matched[: self._limit]
        return SimpleNamespace(data=[dict(r) for r in matched])


class _FakeStorageBucket:
    def __init__(self, bucket: str) -> None:
        self.bucket = bucket
        self.downloads: list[tuple[str, str]] = []
        self.uploads: list[tuple[str, str, bytes, dict | None]] = []

    def download(self, key: str) -> bytes:
        self.downloads.append((self.bucket, key))
        return b"fake-raw-video"

    def upload(self, path: str, file: object, file_options: dict | None = None) -> dict[str, str]:
        data = file.read() if hasattr(file, "read") else bytes(file)  # type: ignore[arg-type]
        self.uploads.append((self.bucket, path, data, file_options))
        return {"path": path}

    def create_signed_url(self, key: str, expires_in: int) -> dict[str, str]:
        return {
            "signedURL": f"https://example.supabase.co/storage/v1/object/sign/{self.bucket}/{key}?exp={expires_in}"
        }


class _FakeStorage:
    def __init__(self) -> None:
        self.buckets: dict[str, _FakeStorageBucket] = {}

    def from_(self, bucket: str) -> _FakeStorageBucket:
        if bucket not in self.buckets:
            self.buckets[bucket] = _FakeStorageBucket(bucket)
        return self.buckets[bucket]


class _FakeSupabase:
    def __init__(self, initial: dict[str, list[dict]]) -> None:
        self.store = initial
        self.storage = _FakeStorage()

    def table(self, name: str) -> _FakeQuery:
        return _FakeQuery(self.store, name)


class UnitTests(unittest.TestCase):
    def test_parse_rational_fps(self) -> None:
        self.assertAlmostEqual(qa_worker.parse_rational_fps("30/1"), 30.0)
        self.assertAlmostEqual(qa_worker.parse_rational_fps("30000/1001"), 29.97, places=2)
        self.assertEqual(qa_worker.parse_rational_fps("0/0"), 0.0)
        self.assertEqual(qa_worker.parse_rational_fps("N/A"), 0.0)
        self.assertEqual(qa_worker.parse_rational_fps(None), 0.0)

    def test_compute_proxy_dimensions(self) -> None:
        self.assertEqual(qa_worker.compute_proxy_dimensions(1920, 1080), (1280, 720))
        self.assertEqual(qa_worker.compute_proxy_dimensions(1080, 1920), (404, 720))
        self.assertEqual(qa_worker.compute_proxy_dimensions(640, 360), (640, 360))
        self.assertEqual(qa_worker.compute_proxy_dimensions(641, 361), (640, 360))
        with self.assertRaises(ValueError):
            qa_worker.compute_proxy_dimensions(0, 720)

    def test_extract_rotation_deg(self) -> None:
        self.assertEqual(qa_worker._extract_rotation_deg({"tags": {"rotate": "90"}}), 90)
        self.assertEqual(
            qa_worker._extract_rotation_deg({"side_data_list": [{"rotation": -90}]}),
            -90,
        )
        self.assertEqual(qa_worker._extract_rotation_deg({}), 0)

    def test_evaluate_thresholds_pass_and_fail(self) -> None:
        thresholds = qa_worker._resolve_thresholds({})
        good_meta = {"fps": 30.0, "height": 1080}
        self.assertEqual(
            qa_worker._evaluate_thresholds(good_meta, 9, 5.0, 128.0, 92.0, thresholds),
            [],
        )

        bad_meta = {"fps": 15.0, "height": 360}
        reasons = qa_worker._evaluate_thresholds(bad_meta, 9, 40.0, 15.0, 10.0, thresholds)
        self.assertEqual(len(reasons), 5)

        over_reasons = qa_worker._evaluate_thresholds(good_meta, 9, 0.0, 245.0, 95.0, thresholds)
        self.assertEqual(len(over_reasons), 1)
        self.assertIn("overexposed", over_reasons[0])

    def test_build_ffmpeg_cmd_gop_and_audio(self) -> None:
        cmd_no_audio = qa_worker._build_ffmpeg_cmd(
            Path("in.mp4"), Path("out.mp4"), 1280, 720, 30.0, False
        )
        self.assertIn("-g", cmd_no_audio)
        self.assertEqual(cmd_no_audio[cmd_no_audio.index("-g") + 1], "15")
        self.assertIn("libx264", cmd_no_audio)
        self.assertIn("-an", cmd_no_audio)

        cmd_audio = qa_worker._build_ffmpeg_cmd(
            Path("in.mp4"), Path("out.mp4"), 1280, 720, 30.0, True
        )
        self.assertIn("1:a:0", cmd_audio)
        self.assertIn("aac", cmd_audio)

    def test_claim_and_process_clip_happy_and_failure_paths(self) -> None:
        db = _FakeSupabase(
            {
                "protocols": [
                    {
                        "id": "proto-1",
                        "min_fps": 30,
                        "min_height": 1080,
                        "min_hand_visibility_pct": 85.0,
                        "max_blur_fail_pct": 15.0,
                    }
                ],
                "clips": [
                    {
                        "id": "clip-new",
                        "protocol_id": "proto-1",
                        "r2_raw_key": "user-1/proto-1/new.mp4",
                        "status": "uploaded",
                        "created_at": "2026-01-02T00:00:00Z",
                    },
                    {
                        "id": "clip-old",
                        "protocol_id": "proto-1",
                        "r2_raw_key": "user-1/proto-1/old.mp4",
                        "status": "uploaded",
                        "created_at": "2026-01-01T00:00:00Z",
                    },
                ],
            }
        )

        claimed = qa_worker.claim_next_uploaded_clip(db)
        self.assertIsNotNone(claimed)
        self.assertEqual(claimed["id"], "clip-old")  # type: ignore[index]
        self.assertEqual(claimed["status"], "processing")  # type: ignore[index]

        fake_metrics = {
            "duration_sec": 12.5,
            "fps": 30.0,
            "width": 1920,
            "height": 1080,
            "hand_visibility_pct": 94.0,
            "blur_fail_pct": 2.0,
            "mean_brightness": 120.0,
            "passed": True,
            "failure_reasons": [],
            "output_proxy_path": "/tmp/proxy.mp4",
        }

        def _fake_analyze(_in_path: object, out_path: object, _thresholds: object) -> dict:
            Path(out_path).write_bytes(b"fake-proxy-video")  # type: ignore[arg-type]
            return fake_metrics

        with patch.object(qa_worker, "analyze_and_process_video", side_effect=_fake_analyze):
            result = qa_worker.process_clip(db, "pov-clips", claimed)  # type: ignore[arg-type]

        bucket = db.storage.from_("pov-clips")
        self.assertEqual(result["status"], "ready_for_annotation")
        self.assertEqual(result["r2_proxy_key"], "proxies/clip-old.mp4")
        self.assertNotIn("output_proxy_path", result["qa_metrics"])
        self.assertEqual(bucket.downloads, [("pov-clips", "user-1/proto-1/old.mp4")])
        self.assertEqual(len(bucket.uploads), 1)
        self.assertEqual(bucket.uploads[0][1], "proxies/clip-old.mp4")
        self.assertEqual(bucket.uploads[0][2], b"fake-proxy-video")
        self.assertEqual(bucket.uploads[0][3], {"content-type": "video/mp4", "upsert": "true"})

        presign_fn = export_dataset._create_presign_fn(db, "pov-clips", 3600)
        self.assertIn(
            "https://example.supabase.co/storage/v1/object/sign/pov-clips/proxies/clip-old.mp4?exp=3600",
            presign_fn("proxies/clip-old.mp4"),
        )

        claimed_next = qa_worker.claim_next_uploaded_clip(db)
        self.assertIsNotNone(claimed_next)
        self.assertEqual(claimed_next["id"], "clip-new")  # type: ignore[index]
        with patch.object(qa_worker, "analyze_and_process_video", side_effect=RuntimeError("boom")):
            err_result = qa_worker.process_clip(db, "pov-clips", claimed_next)  # type: ignore[arg-type]
        self.assertEqual(err_result["status"], "pre_qa_failed")
        self.assertIn("worker_error: boom", err_result["rejection_reason"])

        self.assertIsNone(qa_worker.claim_next_uploaded_clip(db))

    def test_export_pagination_helper(self) -> None:
        rows = [{"id": f"r-{i}"} for i in range(5)]
        db = _FakeSupabase({"items": rows})
        fetched = export_dataset._fetch_all_rows(
            lambda: db.table("items").select("*").order("id"), page_size=2
        )
        self.assertEqual(len(fetched), 5)


@unittest.skipUnless(
    HAS_CV2 and HAS_MEDIAPIPE and HAS_NUMPY and HAS_FFMPEG,
    "Requires opencv-python, mediapipe, numpy, ffmpeg, and ffprobe",
)
class LocalVideoIntegrationTests(unittest.TestCase):
    @staticmethod
    def _write_synthetic_video(
        path: Path, width: int, height: int, fps: int, seconds: int, blurry_dark: bool
    ) -> None:
        import cv2
        import numpy as np

        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        writer = cv2.VideoWriter(str(path), fourcc, float(fps), (width, height))
        if not writer.isOpened():
            raise RuntimeError(f"Could not open VideoWriter for {path}")

        total_frames = fps * seconds
        cell = max(16, height // 12)
        yy, xx = np.indices((height, width))
        checker = (((xx // cell) + (yy // cell)) % 2).astype(np.uint8)
        base = np.where(checker[:, :, None] == 1, 200, 60).astype(np.uint8)
        base = np.repeat(base, 3, axis=2)

        for idx in range(total_frames):
            frame = base.copy()
            offset = (idx * 8) % width
            cv2.rectangle(frame, (offset, height // 3), (min(width - 1, offset + 120), height // 3 + 120), (40, 180, 90), -1)
            if blurry_dark:
                frame = cv2.GaussianBlur(frame, (45, 45), 0)
                frame = (frame * 0.1).astype(np.uint8)
            writer.write(frame)
        writer.release()

    def test_analyze_sharp_1080p_and_blurry_lowres(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp = Path(tmp_dir)
            sharp_in = tmp / "sharp_1080p.mp4"
            sharp_proxy = tmp / "sharp_proxy.mp4"
            self._write_synthetic_video(sharp_in, 1920, 1080, 30, 2, blurry_dark=False)

            strict = qa_worker.analyze_and_process_video(sharp_in, sharp_proxy, {})
            self.assertEqual(strict["width"], 1920)
            self.assertEqual(strict["height"], 1080)
            self.assertAlmostEqual(strict["fps"], 30.0, delta=0.5)
            self.assertEqual(strict["proxy_height"], 720)
            self.assertEqual(strict["blur_fail_pct"], 0.0)
            self.assertGreaterEqual(strict["mean_brightness"], 40.0)
            self.assertLessEqual(strict["mean_brightness"], 220.0)
            self.assertFalse(strict["passed"])  # No hands in synthetic checkerboard
            self.assertTrue(any("Hand visibility" in r for r in strict["failure_reasons"]))
            self.assertTrue(sharp_proxy.is_file())

            # Verify proxy codec, height, and keyframe spacing via ffprobe
            probe = subprocess.run(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-select_streams",
                    "v:0",
                    "-show_entries",
                    "stream=codec_name,height",
                    "-of",
                    "json",
                    str(sharp_proxy),
                ],
                capture_output=True,
                text=True,
                check=True,
            )
            stream = json.loads(probe.stdout)["streams"][0]
            self.assertEqual(stream["codec_name"], "h264")
            self.assertEqual(int(stream["height"]), 720)

            kf_probe = subprocess.run(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-select_streams",
                    "v:0",
                    "-skip_frame",
                    "nokey",
                    "-show_entries",
                    "frame=pts_time",
                    "-of",
                    "csv=p=0",
                    str(sharp_proxy),
                ],
                capture_output=True,
                text=True,
                check=True,
            )
            keyframes = [float(line) for line in kf_probe.stdout.splitlines() if line.strip()]
            self.assertGreaterEqual(len(keyframes), 4)  # 60 frames / GOP 15 = 4 keyframes

            relaxed = qa_worker.analyze_and_process_video(
                sharp_in, sharp_proxy, {"min_hand_visibility_pct": 0.0}
            )
            self.assertTrue(relaxed["passed"], relaxed["failure_reasons"])

            bad_in = tmp / "blurry_dark_360p.mp4"
            bad_proxy = tmp / "blurry_proxy.mp4"
            self._write_synthetic_video(bad_in, 640, 360, 15, 2, blurry_dark=True)
            bad = qa_worker.analyze_and_process_video(bad_in, bad_proxy, {})
            self.assertFalse(bad["passed"])
            joined = " | ".join(bad["failure_reasons"])
            self.assertIn("FPS", joined)
            self.assertIn("Height", joined)
            self.assertIn("Blur failure", joined)
            self.assertIn("underexposed", joined)
            self.assertIn("Hand visibility", joined)


@unittest.skipUnless(HAS_PANDAS and HAS_PYARROW, "Requires pandas and pyarrow")
class ParquetExportTests(unittest.TestCase):
    def test_export_to_parquet_round_trip(self) -> None:
        import pandas as pd

        protocols = [
            {
                "id": "11111111-1111-4111-8111-111111111111",
                "title": "T-Shirt Folding POV",
                "vertical": "laundry",
            }
        ]
        clips = [
            {
                "id": "clip-1",
                "protocol_id": protocols[0]["id"],
                "collector_id": "col-1",
                "assigned_annotator_id": "ann-1",
                "reviewed_by_id": "qa-1",
                "status": "approved",
                "r2_raw_key": "raw/clip-1.mp4",
                "r2_proxy_key": "proxies/clip-1.mp4",
                "duration_sec": 18.0,
                "fps": 30.0,
                "width": 1920,
                "height": 1080,
                "qa_metrics": {
                    "hand_visibility_pct": 94.5,
                    "blur_fail_pct": 3.2,
                    "mean_brightness": 135.4,
                },
                "rejection_reason": None,
                "created_at": "2026-01-01T00:00:00Z",
                "updated_at": "2026-01-01T00:10:00Z",
            }
        ]
        annotations = [
            {
                "id": "a1",
                "clip_id": "clip-1",
                "annotator_id": "ann-1",
                "start_sec": 0.0,
                "end_sec": 4.25,
                "subtask_label": "grab shirt collar",
                "action_verb": "grasp",
                "target_object": "t-shirt collar",
                "hand_used": "both",
                "outcome": "success",
                "notes": None,
                "created_at": "2026-01-01T00:05:00Z",
            },
            {
                "id": "a2",
                "clip_id": "clip-1",
                "annotator_id": "ann-1",
                "start_sec": 4.25,
                "end_sec": 10.0,
                "subtask_label": "fold left sleeve",
                "action_verb": "fold",
                "target_object": "left sleeve",
                "hand_used": "left",
                "outcome": "recovery",
                "notes": "re-adjusted crease",
                "created_at": "2026-01-01T00:06:00Z",
            },
        ]

        with tempfile.TemporaryDirectory() as tmp_dir:
            manifest = export_dataset.export_to_parquet(
                tmp_dir,
                clips=clips,
                annotations=annotations,
                protocols=protocols,
                presign_fn=lambda k: f"https://example.supabase.co/storage/v1/object/sign/pov-clips/{k}?sig=ok",
            )
            self.assertEqual(manifest["clip_count"], 1)
            self.assertEqual(manifest["annotation_count"], 2)
            self.assertEqual(manifest["action_verb_counts"], {"fold": 1, "grasp": 1})
            self.assertEqual(manifest["outcome_counts"], {"recovery": 1, "success": 1})

            clips_df = pd.read_parquet(Path(tmp_dir) / "clips.parquet")
            anns_df = pd.read_parquet(Path(tmp_dir) / "annotations.parquet")
            self.assertEqual(len(clips_df), 1)
            self.assertEqual(
                clips_df.loc[0, "raw_url"],
                "https://example.supabase.co/storage/v1/object/sign/pov-clips/raw/clip-1.mp4?sig=ok",
            )
            self.assertEqual(len(anns_df), 2)
            self.assertAlmostEqual(float(anns_df.loc[0, "segment_duration_sec"]), 4.25)
            self.assertAlmostEqual(float(anns_df.loc[1, "segment_duration_sec"]), 5.75)


if __name__ == "__main__":
    unittest.main(verbosity=2)
