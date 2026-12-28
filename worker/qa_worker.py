"""Auto-QA worker for egocentric (POV) robotics video clips.

Provides:
- Pure offline function: analyze_and_process_video(input_path, output_proxy_path, thresholds) -> dict
- Polling loop syncing uploaded clips from Supabase and Cloudflare R2.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import signal
import subprocess
import tempfile
import time
from fractions import Fraction
from pathlib import Path
from typing import Any

logger = logging.getLogger("qa_worker")

DEFAULT_THRESHOLDS: dict[str, float] = {
    "min_fps": 30.0,
    "min_height": 1080.0,
    "min_hand_visibility_pct": 85.0,
    "max_blur_fail_pct": 15.0,
    "blur_laplacian_threshold": 100.0,
    "min_mean_brightness": 40.0,
    "max_mean_brightness": 220.0,
    "sample_fps": 3.0,
}

PROXY_TARGET_HEIGHT = 720
PROXY_GOP_SIZE = 15
FACE_DETECT_MAX_WIDTH = 640
FACE_PAD_RATIO = 0.15


def _env_float(name: str, fallback: float) -> float:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return fallback
    return float(raw)


def _resolve_thresholds(thresholds: dict[str, Any] | None) -> dict[str, float]:
    resolved = dict(DEFAULT_THRESHOLDS)
    resolved["sample_fps"] = _env_float("QA_SAMPLE_FPS", resolved["sample_fps"])
    resolved["blur_laplacian_threshold"] = _env_float(
        "QA_BLUR_LAPLACIAN_THRESHOLD", resolved["blur_laplacian_threshold"]
    )
    resolved["min_mean_brightness"] = _env_float(
        "QA_MIN_MEAN_BRIGHTNESS", resolved["min_mean_brightness"]
    )
    resolved["max_mean_brightness"] = _env_float(
        "QA_MAX_MEAN_BRIGHTNESS", resolved["max_mean_brightness"]
    )
    if thresholds:
        for key, value in thresholds.items():
            if value is not None and key in resolved:
                resolved[key] = float(value)
    if resolved["sample_fps"] <= 0:
        raise ValueError(f"sample_fps must be positive, got {resolved['sample_fps']}")
    return resolved


def parse_rational_fps(value: str | None) -> float:
    """Safely parse ffprobe rational frame rates such as '30000/1001'."""
    if not value:
        return 0.0
    text = value.strip()
    if text in {"", "0/0", "N/A"}:
        return 0.0
    try:
        frac = Fraction(text)
        return float(frac) if frac > 0 else 0.0
    except (ValueError, ZeroDivisionError):
        return 0.0


def _extract_rotation_deg(stream: dict[str, Any]) -> int:
    tags = stream.get("tags") or {}
    if "rotate" in tags:
        try:
            return int(round(float(tags["rotate"])))
        except (TypeError, ValueError):
            pass
    for item in stream.get("side_data_list") or []:
        if "rotation" in item:
            try:
                return int(round(float(item["rotation"])))
            except (TypeError, ValueError):
                pass
    return 0


def probe_video(input_path: Path) -> dict[str, Any]:
    """Run ffprobe via subprocess to extract duration, fps, dimensions, and audio presence."""
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_streams",
        "-show_format",
        str(input_path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        stderr = result.stderr.strip()
        raise RuntimeError(f"ffprobe failed for {input_path}: {stderr}")

    payload = json.loads(result.stdout)
    streams = payload.get("streams") or []
    video_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    if video_stream is None:
        raise ValueError(f"No video stream found in {input_path}")

    has_audio = any(s.get("codec_type") == "audio" for s in streams)

    width = int(video_stream.get("width") or 0)
    height = int(video_stream.get("height") or 0)
    rotation = _extract_rotation_deg(video_stream)
    if abs(rotation) % 180 == 90:
        width, height = height, width

    fps = parse_rational_fps(video_stream.get("r_frame_rate"))
    if fps <= 0.0:
        fps = parse_rational_fps(video_stream.get("avg_frame_rate"))
    if fps <= 0.0:
        raise ValueError(f"Unable to determine positive FPS for {input_path}")

    duration_raw = (payload.get("format") or {}).get("duration")
    if duration_raw in (None, "", "N/A"):
        duration_raw = video_stream.get("duration")
    try:
        duration_sec = float(duration_raw) if duration_raw not in (None, "", "N/A") else 0.0
    except (TypeError, ValueError):
        duration_sec = 0.0

    return {
        "duration_sec": round(duration_sec, 2),
        "fps": round(fps, 2),
        "width": width,
        "height": height,
        "has_audio": has_audio,
    }


def compute_proxy_dimensions(width: int, height: int, target_height: int = PROXY_TARGET_HEIGHT) -> tuple[int, int]:
    """Compute even width/height capped at target_height without upscaling."""
    if width <= 0 or height <= 0:
        raise ValueError(f"Invalid video dimensions: {width}x{height}")
    if height > target_height:
        scale = target_height / float(height)
        out_w = int(round(width * scale))
        out_h = target_height
    else:
        out_w = width
        out_h = height
    out_w = max(2, out_w - (out_w % 2))
    out_h = max(2, out_h - (out_h % 2))
    return out_w, out_h


class _HandDetector:
    """Wrapper supporting MediaPipe legacy Solutions API and Tasks HandLandmarker API."""

    def __init__(self) -> None:
        import mediapipe as mp

        self._mp = mp
        self._mode = ""
        self._detector: Any = None

        model_path = os.getenv("MEDIAPIPE_HAND_MODEL_PATH", "").strip()
        if model_path and Path(model_path).is_file():
            from mediapipe.tasks import python as mp_python
            from mediapipe.tasks.python import vision

            options = vision.HandLandmarkerOptions(
                base_options=mp_python.BaseOptions(model_asset_path=model_path),
                running_mode=vision.RunningMode.IMAGE,
                num_hands=2,
                min_hand_detection_confidence=0.5,
                min_hand_presence_confidence=0.5,
                min_tracking_confidence=0.5,
            )
            self._detector = vision.HandLandmarker.create_from_options(options)
            self._mode = "mediapipe_tasks_hands"
        elif hasattr(mp, "solutions") and hasattr(mp.solutions, "hands"):
            self._detector = mp.solutions.hands.Hands(
                static_image_mode=False,
                max_num_hands=2,
                model_complexity=1,
                min_detection_confidence=0.5,
                min_tracking_confidence=0.5,
            )
            self._mode = "mediapipe_solutions_hands"
        else:
            raise RuntimeError(
                "MediaPipe Hands is unavailable: install mediapipe<0.10.30 or set "
                "MEDIAPIPE_HAND_MODEL_PATH to a valid hand_landmarker.task file."
            )

    @property
    def name(self) -> str:
        return self._mode

    def has_hand(self, rgb_frame: Any) -> bool:
        if self._mode == "mediapipe_tasks_hands":
            mp_image = self._mp.Image(image_format=self._mp.ImageFormat.SRGB, data=rgb_frame)
            result = self._detector.detect(mp_image)
            return bool(result.hand_landmarks)
        result = self._detector.process(rgb_frame)
        return bool(result.multi_hand_landmarks)

    def close(self) -> None:
        if self._detector is not None and hasattr(self._detector, "close"):
            self._detector.close()
            self._detector = None


class _FaceDetector:
    """Wrapper using MediaPipe Face Detection with OpenCV Haar cascade fallback."""

    def __init__(self) -> None:
        import cv2
        import mediapipe as mp

        self._cv2 = cv2
        self._mp = mp
        self._mode = ""
        self._detector: Any = None

        model_path = os.getenv("MEDIAPIPE_FACE_MODEL_PATH", "").strip()
        if model_path and Path(model_path).is_file():
            from mediapipe.tasks import python as mp_python
            from mediapipe.tasks.python import vision

            options = vision.FaceDetectorOptions(
                base_options=mp_python.BaseOptions(model_asset_path=model_path),
                running_mode=vision.RunningMode.IMAGE,
                min_detection_confidence=0.4,
            )
            self._detector = vision.FaceDetector.create_from_options(options)
            self._mode = "mediapipe_tasks_face"
        elif hasattr(mp, "solutions") and hasattr(mp.solutions, "face_detection"):
            self._detector = mp.solutions.face_detection.FaceDetection(
                model_selection=1,
                min_detection_confidence=0.4,
            )
            self._mode = "mediapipe_solutions_face"
        else:
            cascade_path = str(Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml")
            cascade = cv2.CascadeClassifier(cascade_path)
            if cascade.empty():
                raise RuntimeError(f"Failed to load OpenCV Haar cascade from {cascade_path}")
            self._detector = cascade
            self._mode = "opencv_haar_cascade"

    @property
    def name(self) -> str:
        return self._mode

    def detect_boxes(self, bgr_frame: Any) -> list[tuple[int, int, int, int]]:
        """Return list of (x1, y1, x2, y2) face boxes in frame pixel coordinates."""
        cv2 = self._cv2
        h, w = bgr_frame.shape[:2]

        if w > FACE_DETECT_MAX_WIDTH:
            scale = FACE_DETECT_MAX_WIDTH / float(w)
            detect_frame = cv2.resize(
                bgr_frame,
                (FACE_DETECT_MAX_WIDTH, max(2, int(round(h * scale)))),
                interpolation=cv2.INTER_AREA,
            )
        else:
            scale = 1.0
            detect_frame = bgr_frame

        dh, dw = detect_frame.shape[:2]
        boxes: list[tuple[int, int, int, int]] = []

        if self._mode == "mediapipe_tasks_face":
            rgb = cv2.cvtColor(detect_frame, cv2.COLOR_BGR2RGB)
            mp_image = self._mp.Image(image_format=self._mp.ImageFormat.SRGB, data=rgb)
            result = self._detector.detect(mp_image)
            for det in result.detections or []:
                bb = det.bounding_box
                x1 = int(round(bb.origin_x / scale))
                y1 = int(round(bb.origin_y / scale))
                x2 = int(round((bb.origin_x + bb.width) / scale))
                y2 = int(round((bb.origin_y + bb.height) / scale))
                boxes.append((x1, y1, x2, y2))
        elif self._mode == "mediapipe_solutions_face":
            rgb = cv2.cvtColor(detect_frame, cv2.COLOR_BGR2RGB)
            result = self._detector.process(rgb)
            for det in result.detections or []:
                rel = det.location_data.relative_bounding_box
                x1 = int(round((rel.xmin * dw) / scale))
                y1 = int(round((rel.ymin * dh) / scale))
                x2 = int(round(((rel.xmin + rel.width) * dw) / scale))
                y2 = int(round(((rel.ymin + rel.height) * dh) / scale))
                boxes.append((x1, y1, x2, y2))
        else:
            gray = cv2.cvtColor(detect_frame, cv2.COLOR_BGR2GRAY)
            rects = self._detector.detectMultiScale(
                gray,
                scaleFactor=1.1,
                minNeighbors=5,
                minSize=(24, 24),
            )
            for x, y, bw, bh in rects:
                boxes.append(
                    (
                        int(round(x / scale)),
                        int(round(y / scale)),
                        int(round((x + bw) / scale)),
                        int(round((y + bh) / scale)),
                    )
                )

        return boxes

    def close(self) -> None:
        if self._detector is not None and hasattr(self._detector, "close"):
            self._detector.close()
            self._detector = None


def _blur_boxes_inplace(frame: Any, boxes: list[tuple[int, int, int, int]]) -> None:
    import cv2

    h, w = frame.shape[:2]
    for x1, y1, x2, y2 in boxes:
        bw = x2 - x1
        bh = y2 - y1
        if bw <= 0 or bh <= 0:
            continue
        pad_x = int(round(bw * FACE_PAD_RATIO))
        pad_y = int(round(bh * FACE_PAD_RATIO))
        cx1 = max(0, x1 - pad_x)
        cy1 = max(0, y1 - pad_y)
        cx2 = min(w, x2 + pad_x)
        cy2 = min(h, y2 + pad_y)
        rw = cx2 - cx1
        rh = cy2 - cy1
        if rw < 2 or rh < 2:
            continue
        roi = frame[cy1:cy2, cx1:cx2]
        kernel = max(31, (min(rw, rh) // 3) | 1)
        frame[cy1:cy2, cx1:cx2] = cv2.GaussianBlur(roi, (kernel, kernel), 0)


def _evaluate_thresholds(
    meta: dict[str, Any],
    sampled_frames: int,
    blur_fail_pct: float,
    mean_brightness: float,
    hand_visibility_pct: float,
    thresholds: dict[str, float],
) -> list[str]:
    reasons: list[str] = []
    if sampled_frames == 0:
        reasons.append("No frames could be decoded for QA sampling")
        return reasons

    if meta["fps"] < thresholds["min_fps"]:
        reasons.append(f"FPS {meta['fps']:.2f} below minimum {thresholds['min_fps']:.2f}")
    if meta["height"] < thresholds["min_height"]:
        reasons.append(f"Height {meta['height']}px below minimum {int(thresholds['min_height'])}px")
    if hand_visibility_pct < thresholds["min_hand_visibility_pct"]:
        reasons.append(
            f"Hand visibility {hand_visibility_pct:.2f}% below minimum "
            f"{thresholds['min_hand_visibility_pct']:.2f}%"
        )
    if blur_fail_pct > thresholds["max_blur_fail_pct"]:
        reasons.append(
            f"Blur failure {blur_fail_pct:.2f}% exceeds maximum {thresholds['max_blur_fail_pct']:.2f}%"
        )
    if mean_brightness < thresholds["min_mean_brightness"]:
        reasons.append(
            f"Mean brightness {mean_brightness:.2f} below minimum "
            f"{thresholds['min_mean_brightness']:.2f} (underexposed)"
        )
    if mean_brightness > thresholds["max_mean_brightness"]:
        reasons.append(
            f"Mean brightness {mean_brightness:.2f} exceeds maximum "
            f"{thresholds['max_mean_brightness']:.2f} (overexposed)"
        )
    return reasons


def _build_ffmpeg_cmd(
    input_path: Path,
    tmp_output_path: Path,
    out_w: int,
    out_h: int,
    fps: float,
    has_audio: bool,
) -> list[str]:
    cmd = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "bgr24",
        "-s",
        f"{out_w}x{out_h}",
        "-r",
        f"{fps:.6f}",
        "-i",
        "pipe:0",
    ]
    if has_audio:
        cmd.extend(["-i", str(input_path), "-map", "0:v:0", "-map", "1:a:0"])
    else:
        cmd.extend(["-map", "0:v:0"])

    cmd.extend(
        [
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "23",
            "-pix_fmt",
            "yuv420p",
            "-g",
            str(PROXY_GOP_SIZE),
            "-keyint_min",
            str(PROXY_GOP_SIZE),
            "-sc_threshold",
            "0",
            "-movflags",
            "+faststart",
        ]
    )
    if has_audio:
        cmd.extend(["-c:a", "aac", "-b:a", "96k", "-shortest"])
    else:
        cmd.append("-an")

    cmd.append(str(tmp_output_path))
    return cmd


def analyze_and_process_video(
    input_path: str | Path,
    output_proxy_path: str | Path,
    thresholds: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Analyze a video at 3 FPS, blur faces, encode a 720p H.264 (-g 15) proxy, and return metrics."""
    import cv2

    in_path = Path(input_path)
    out_path = Path(output_proxy_path)
    if not in_path.is_file():
        raise FileNotFoundError(f"Input video does not exist: {in_path}")

    resolved = _resolve_thresholds(thresholds)
    meta = probe_video(in_path)
    out_w, out_h = compute_proxy_dimensions(meta["width"], meta["height"], PROXY_TARGET_HEIGHT)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    hand_detector = _HandDetector()
    face_detector = _FaceDetector()

    cap = cv2.VideoCapture(str(in_path))
    if not cap.isOpened():
        hand_detector.close()
        face_detector.close()
        raise RuntimeError(f"OpenCV failed to open video: {in_path}")

    fd, tmp_name = tempfile.mkstemp(prefix=".proxy_", suffix=".mp4", dir=str(out_path.parent))
    os.close(fd)
    tmp_out = Path(tmp_name)

    ffmpeg_cmd = _build_ffmpeg_cmd(
        input_path=in_path,
        tmp_output_path=tmp_out,
        out_w=out_w,
        out_h=out_h,
        fps=meta["fps"],
        has_audio=meta["has_audio"],
    )

    sample_interval = 1.0 / resolved["sample_fps"]
    next_sample_sec = 0.0
    frame_idx = 0
    sampled_frames = 0
    blurry_frames = 0
    exposure_fail_frames = 0
    hands_detected_frames = 0
    faces_detected_frames = 0
    laplacian_sum = 0.0
    brightness_sum = 0.0
    ffmpeg_proc: subprocess.Popen[bytes] | None = None

    try:
        with tempfile.TemporaryFile() as stderr_file:
            ffmpeg_proc = subprocess.Popen(
                ffmpeg_cmd,
                stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL,
                stderr=stderr_file,
            )
            assert ffmpeg_proc.stdin is not None

            try:
                while True:
                    ok, frame = cap.read()
                    if not ok:
                        break

                    frame_sec = frame_idx / meta["fps"]
                    if frame_sec + 1e-6 >= next_sample_sec:
                        sampled_frames += 1
                        while next_sample_sec <= frame_sec + 1e-6:
                            next_sample_sec += sample_interval

                        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                        lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
                        mean_bright = float(gray.mean())
                        laplacian_sum += lap_var
                        brightness_sum += mean_bright

                        if lap_var < resolved["blur_laplacian_threshold"]:
                            blurry_frames += 1
                        if (
                            mean_bright < resolved["min_mean_brightness"]
                            or mean_bright > resolved["max_mean_brightness"]
                        ):
                            exposure_fail_frames += 1

                        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                        if hand_detector.has_hand(rgb):
                            hands_detected_frames += 1

                    if frame.shape[1] != out_w or frame.shape[0] != out_h:
                        proxy_frame = cv2.resize(frame, (out_w, out_h), interpolation=cv2.INTER_AREA)
                    else:
                        proxy_frame = frame

                    face_boxes = face_detector.detect_boxes(proxy_frame)
                    if face_boxes:
                        faces_detected_frames += 1
                        _blur_boxes_inplace(proxy_frame, face_boxes)

                    ffmpeg_proc.stdin.write(proxy_frame.tobytes())
                    frame_idx += 1
            finally:
                if ffmpeg_proc.stdin and not ffmpeg_proc.stdin.closed:
                    ffmpeg_proc.stdin.close()

            returncode = ffmpeg_proc.wait()
            stderr_file.seek(0)
            stderr_text = stderr_file.read().decode("utf-8", errors="replace").strip()
            if returncode != 0:
                raise RuntimeError(f"ffmpeg failed (exit {returncode}): {stderr_text}")

        if frame_idx == 0:
            raise ValueError(f"No video frames decoded from {in_path}")

        os.replace(tmp_out, out_path)
    except Exception:
        if ffmpeg_proc is not None and ffmpeg_proc.poll() is None:
            ffmpeg_proc.kill()
            ffmpeg_proc.wait()
        tmp_out.unlink(missing_ok=True)
        raise
    finally:
        cap.release()
        hand_detector.close()
        face_detector.close()

    duration_sec = meta["duration_sec"]
    if duration_sec <= 0.0 and meta["fps"] > 0.0:
        duration_sec = round(frame_idx / meta["fps"], 2)

    blur_fail_pct = round((100.0 * blurry_frames / sampled_frames), 2) if sampled_frames else 100.0
    exposure_fail_pct = (
        round((100.0 * exposure_fail_frames / sampled_frames), 2) if sampled_frames else 100.0
    )
    mean_laplacian_var = round((laplacian_sum / sampled_frames), 2) if sampled_frames else 0.0
    mean_brightness = round((brightness_sum / sampled_frames), 2) if sampled_frames else 0.0
    hand_visibility_pct = (
        round((100.0 * hands_detected_frames / sampled_frames), 2) if sampled_frames else 0.0
    )

    resolved_meta = dict(meta)
    resolved_meta["duration_sec"] = duration_sec
    failure_reasons = _evaluate_thresholds(
        meta=resolved_meta,
        sampled_frames=sampled_frames,
        blur_fail_pct=blur_fail_pct,
        mean_brightness=mean_brightness,
        hand_visibility_pct=hand_visibility_pct,
        thresholds=resolved,
    )

    return {
        "duration_sec": duration_sec,
        "fps": meta["fps"],
        "width": meta["width"],
        "height": meta["height"],
        "proxy_width": out_w,
        "proxy_height": out_h,
        "sampled_frames": sampled_frames,
        "total_frames_written": frame_idx,
        "blur_fail_pct": blur_fail_pct,
        "mean_laplacian_var": mean_laplacian_var,
        "mean_brightness": mean_brightness,
        "exposure_fail_pct": exposure_fail_pct,
        "hand_visibility_pct": hand_visibility_pct,
        "hands_detected_frames": hands_detected_frames,
        "faces_detected_frames": faces_detected_frames,
        "face_detector": face_detector.name,
        "hand_detector": hand_detector.name,
        "thresholds": resolved,
        "passed": len(failure_reasons) == 0,
        "failure_reasons": failure_reasons,
        "output_proxy_path": str(out_path),
    }


def create_supabase_client() -> Any:
    from supabase import create_client

    url = os.environ["SUPABASE_URL"].strip()
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"].strip()
    return create_client(url, key)


def create_r2_client() -> tuple[Any, str]:
    import boto3

    endpoint = os.getenv("R2_ENDPOINT_URL", "").strip()
    if not endpoint:
        account_id = os.environ["R2_ACCOUNT_ID"].strip()
        endpoint = f"https://{account_id}.r2.cloudflarestorage.com"

    s3 = boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"].strip(),
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"].strip(),
        region_name=os.getenv("R2_REGION", "auto").strip() or "auto",
    )
    bucket = os.environ["R2_BUCKET_NAME"].strip()
    return s3, bucket


def claim_next_uploaded_clip(supabase: Any) -> dict[str, Any] | None:
    """Optimistically claim the oldest clip with status='uploaded'."""
    resp = (
        supabase.table("clips")
        .select("*")
        .eq("status", "uploaded")
        .order("created_at", desc=False)
        .order("id", desc=False)
        .limit(1)
        .execute()
    )
    rows = resp.data or []
    if not rows:
        return None

    candidate = rows[0]
    claim_resp = (
        supabase.table("clips")
        .update({"status": "processing"})
        .eq("id", candidate["id"])
        .eq("status", "uploaded")
        .execute()
    )
    claimed = claim_resp.data or []
    return claimed[0] if claimed else None


def fetch_protocol_thresholds(supabase: Any, protocol_id: str | None) -> dict[str, Any]:
    if not protocol_id:
        return {}
    resp = (
        supabase.table("protocols")
        .select("min_fps, min_height, min_hand_visibility_pct, max_blur_fail_pct")
        .eq("id", protocol_id)
        .limit(1)
        .execute()
    )
    rows = resp.data or []
    return rows[0] if rows else {}


def process_clip(supabase: Any, s3_client: Any, bucket: str, clip: dict[str, Any]) -> dict[str, Any]:
    """Download raw clip from R2, run auto-QA + proxy generation, upload proxy, and update DB."""
    clip_id = clip["id"]
    raw_key = clip["r2_raw_key"]
    proxy_prefix = os.getenv("WORKER_PROXY_PREFIX", "proxies").strip().strip("/")
    proxy_key = f"{proxy_prefix}/{clip_id}.mp4" if proxy_prefix else f"{clip_id}.mp4"

    logger.info("Processing clip %s (%s)", clip_id, raw_key)
    try:
        thresholds = fetch_protocol_thresholds(supabase, clip.get("protocol_id"))
        raw_suffix = Path(raw_key).suffix or ".mp4"

        with tempfile.TemporaryDirectory(prefix=f"qa_{clip_id}_") as tmp_dir:
            raw_path = Path(tmp_dir) / f"raw{raw_suffix}"
            proxy_path = Path(tmp_dir) / "proxy.mp4"

            s3_client.download_file(bucket, raw_key, str(raw_path))
            metrics = analyze_and_process_video(raw_path, proxy_path, thresholds)

            s3_client.upload_file(
                str(proxy_path),
                bucket,
                proxy_key,
                ExtraArgs={"ContentType": "video/mp4"},
            )

        db_metrics = {k: v for k, v in metrics.items() if k != "output_proxy_path"}
        new_status = "ready_for_annotation" if metrics["passed"] else "pre_qa_failed"
        rejection_reason = None if metrics["passed"] else "; ".join(metrics["failure_reasons"])

        update_payload = {
            "r2_proxy_key": proxy_key,
            "duration_sec": metrics["duration_sec"],
            "fps": metrics["fps"],
            "width": metrics["width"],
            "height": metrics["height"],
            "status": new_status,
            "qa_metrics": db_metrics,
            "rejection_reason": rejection_reason,
        }
        supabase.table("clips").update(update_payload).eq("id", clip_id).execute()
        logger.info("Clip %s finished -> %s", clip_id, new_status)
        return update_payload
    except Exception as exc:
        logger.exception("Clip %s failed with unexpected error", clip_id)
        error_payload = {
            "status": "pre_qa_failed",
            "rejection_reason": f"worker_error: {exc}",
            "qa_metrics": {"passed": False, "error": str(exc)},
        }
        supabase.table("clips").update(error_payload).eq("id", clip_id).execute()
        return error_payload


def run_poll_loop(poll_interval_sec: float, once: bool = False) -> None:
    supabase = create_supabase_client()
    s3_client, bucket = create_r2_client()

    stop_requested = False

    def _handle_signal(signum: int, _frame: Any) -> None:
        nonlocal stop_requested
        logger.info("Received signal %s; shutting down after current iteration", signum)
        stop_requested = True

    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)

    logger.info("Auto-QA worker started (poll_interval=%.1fs, bucket=%s)", poll_interval_sec, bucket)
    while not stop_requested:
        clip = claim_next_uploaded_clip(supabase)
        if clip is not None:
            process_clip(supabase, s3_client, bucket, clip)
            if once:
                break
            continue

        if once:
            logger.info("No uploaded clips found; exiting (--once)")
            break
        time.sleep(poll_interval_sec)


def main() -> None:
    from dotenv import load_dotenv

    load_dotenv()
    logging.basicConfig(
        level=os.getenv("LOG_LEVEL", "INFO"),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    parser = argparse.ArgumentParser(description="Egocentric POV video Auto-QA worker")
    parser.add_argument("--once", action="store_true", help="Process at most one uploaded clip and exit")
    parser.add_argument(
        "--poll-interval",
        type=float,
        default=float(os.getenv("WORKER_POLL_INTERVAL_SEC", "5")),
        help="Seconds to sleep between empty polls",
    )
    parser.add_argument("--local-input", type=str, help="Run offline QA on a local input video")
    parser.add_argument("--local-output", type=str, help="Output proxy path for --local-input mode")
    args = parser.parse_args()

    if args.local_input or args.local_output:
        if not (args.local_input and args.local_output):
            parser.error("--local-input and --local-output must be supplied together")
        metrics = analyze_and_process_video(args.local_input, args.local_output, {})
        print(json.dumps(metrics, indent=2))
        return

    run_poll_loop(poll_interval_sec=args.poll_interval, once=args.once)


if __name__ == "__main__":
    main()
