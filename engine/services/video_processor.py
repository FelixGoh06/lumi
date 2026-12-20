"""Offline video batch privacy processor with 5-frame anti-flicker tracker and FFmpeg audio muxing."""

from __future__ import annotations

import logging
import subprocess
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2

from engine.config import BlurStyle, get_exports_dir, get_ffmpeg_executable, get_tmp_dir
from engine.db import Database
from engine.vision.blur import apply_privacy_mask
from engine.vision.detector import PersonFaceDetector
from engine.vision.recognizer import FaceRecognizer
from engine.vision.tracker import AntiFlickerTracker, TrackDetection

logger = logging.getLogger(__name__)


@dataclass
class VideoTaskRecord:
    task_id: str
    input_filename: str
    status: str = "queued"  # queued | processing | muxing | completed | failed
    progress: float = 0.0
    total_frames: int = 0
    processed_frames: int = 0
    eta_seconds: float | None = None
    protected_faces: int = 0
    output_path: str | None = None
    output_filename: str | None = None
    output_url: str | None = None
    error: str | None = None
    blur_style: BlurStyle = "gaussian"
    blur_strength: int = 35
    bbox_expand_ratio: float = 0.15
    created_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")
    )

    def to_dict(self) -> dict[str, Any]:
        return {
            "task_id": self.task_id,
            "input_filename": self.input_filename,
            "status": self.status,
            "progress": round(float(self.progress), 1),
            "total_frames": self.total_frames,
            "processed_frames": self.processed_frames,
            "eta_seconds": round(float(self.eta_seconds), 1) if self.eta_seconds is not None else None,
            "protected_faces": self.protected_faces,
            "output_path": self.output_path,
            "output_filename": self.output_filename,
            "output_url": self.output_url,
            "error": self.error,
            "blur_style": self.blur_style,
            "blur_strength": self.blur_strength,
            "bbox_expand_ratio": self.bbox_expand_ratio,
            "created_at": self.created_at,
        }


class VideoProcessorService:
    """Processes uploaded .mp4/.mov files on background threads and preserves audio via FFmpeg."""

    def __init__(
        self,
        db: Database,
        detector: PersonFaceDetector,
        recognizer: FaceRecognizer,
    ) -> None:
        self.db = db
        self.detector = detector
        self.recognizer = recognizer
        self._lock = threading.Lock()
        self._tasks: dict[str, VideoTaskRecord] = {}
        self._infer_lock = threading.Lock()

    def get_task(self, task_id: str) -> dict[str, Any] | None:
        with self._lock:
            rec = self._tasks.get(task_id)
            return rec.to_dict() if rec else None

    def list_tasks(self) -> list[dict[str, Any]]:
        with self._lock:
            return [r.to_dict() for r in sorted(self._tasks.values(), key=lambda x: x.created_at, reverse=True)]

    def submit(
        self,
        input_path: Path,
        original_filename: str,
        blur_style: BlurStyle | None = None,
        blur_strength: int | None = None,
        bbox_expand_ratio: float | None = None,
    ) -> dict[str, Any]:
        settings = self.db.get_settings()
        task_id = uuid.uuid4().hex[:12]
        rec = VideoTaskRecord(
            task_id=task_id,
            input_filename=original_filename,
            blur_style=blur_style or settings.blur_style,
            blur_strength=blur_strength if blur_strength is not None else settings.blur_strength,
            bbox_expand_ratio=bbox_expand_ratio if bbox_expand_ratio is not None else settings.bbox_expand_ratio,
        )
        with self._lock:
            self._tasks[task_id] = rec

        worker = threading.Thread(
            target=self._run_task,
            args=(rec, input_path, settings.similarity_threshold),
            daemon=True,
            name=f"video-task-{task_id}",
        )
        worker.start()
        return rec.to_dict()

    def _run_task(self, rec: VideoTaskRecord, input_path: Path, sim_threshold: float) -> None:
        temp_video = get_tmp_dir() / f"blurred_{rec.task_id}.mp4"
        safe_stem = Path(rec.input_filename).stem.replace(" ", "_")[:48] or "video"
        output_filename = f"{safe_stem}_shield_{rec.task_id}.mp4"
        final_output = get_exports_dir() / output_filename

        cap: cv2.VideoCapture | None = None
        writer: cv2.VideoWriter | None = None
        try:
            cap = cv2.VideoCapture(str(input_path))
            if not cap.isOpened():
                raise RuntimeError("无法打开上传的视频文件，请确认格式为有效的 MP4 或 MOV")

            width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
            height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
            if fps <= 0.1 or fps > 240.0:
                fps = 25.0
            total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)

            fourcc = cv2.VideoWriter_fourcc(*"mp4v")
            writer = cv2.VideoWriter(str(temp_video), fourcc, fps, (width, height))
            if not writer.isOpened():
                raise RuntimeError("无法创建临时视频输出流")

            tracker = AntiFlickerTracker(iou_threshold=0.25, max_lost_frames=5)
            masked_track_ids: set[int] = set()
            start_ts = time.monotonic()

            with self._lock:
                rec.status = "processing"
                rec.total_frames = total_frames
                rec.progress = 1.0

            frame_idx = 0
            while True:
                ok, frame = cap.read()
                if not ok or frame is None:
                    break

                # Serialize OpenCV DNN calls because FaceDetectorYN/SFace share internal buffers
                with self._infer_lock:
                    faces = self.detector.detect_faces(frame)
                    detections: list[TrackDetection] = []
                    for face in faces:
                        if self.recognizer.is_ready:
                            vec = self.recognizer.extract_embedding(frame, face)
                            match = self.recognizer.match_embedding(vec, self.db, threshold=sim_threshold)
                            detections.append(
                                TrackDetection(
                                    bbox=face.bbox,
                                    identity_id=match.identity_id,
                                    name=match.name,
                                    role_type=match.role_type,
                                    similarity=match.similarity,
                                )
                            )
                        else:
                            detections.append(
                                TrackDetection(
                                    bbox=face.bbox,
                                    identity_id=None,
                                    name="陌生人",
                                    role_type="stranger",
                                    similarity=0.0,
                                )
                            )

                tracks = tracker.update(detections)
                for track in tracks:
                    if track.role_type not in ("owner", "trusted"):
                        apply_privacy_mask(
                            frame,
                            track.bbox,
                            style=rec.blur_style,
                            strength=rec.blur_strength,
                            expand_ratio=rec.bbox_expand_ratio,
                        )
                        masked_track_ids.add(track.track_id)

                writer.write(frame)
                frame_idx += 1

                if frame_idx == 1 or frame_idx % 3 == 0 or (total_frames > 0 and frame_idx == total_frames):
                    elapsed = max(0.001, time.monotonic() - start_ts)
                    rate = frame_idx / elapsed
                    if total_frames > 0:
                        pct = min(90.0, (frame_idx / float(total_frames)) * 90.0)
                        eta = max(0.0, (total_frames - frame_idx) / max(0.1, rate))
                    else:
                        pct = min(85.0, float(frame_idx % 85))
                        eta = None
                    with self._lock:
                        rec.processed_frames = frame_idx
                        rec.progress = pct
                        rec.eta_seconds = eta
                        rec.protected_faces = len(masked_track_ids)

            cap.release()
            cap = None
            writer.release()
            writer = None

            if frame_idx == 0:
                raise RuntimeError("视频中没有可读取的画面帧")

            # Stage 2: FFmpeg lossless audio muxing (-map 1:a:0? tolerates silent videos)
            with self._lock:
                rec.status = "muxing"
                rec.progress = 92.0
                rec.eta_seconds = 2.0

            ffmpeg_bin = get_ffmpeg_executable()
            if not ffmpeg_bin:
                raise RuntimeError("未找到 FFmpeg 可执行文件，无法合成保留原音轨的成品视频")

            cmd = [
                ffmpeg_bin,
                "-y",
                "-i",
                str(temp_video),
                "-i",
                str(input_path),
                "-c:v",
                "libx264",
                "-preset",
                "fast",
                "-crf",
                "20",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "copy",
                "-map",
                "0:v:0",
                "-map",
                "1:a:0?",
                str(final_output),
            ]
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=600,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if proc.returncode != 0 or not final_output.exists():
                raise RuntimeError(f"FFmpeg 混流失败: {proc.stderr[-400:]}")

            self.db.create_privacy_event(
                event_type="mosaic_export",
                stranger_count=len(masked_track_ids),
                action_taken=f"exported:{output_filename} ({rec.blur_style})",
                snapshot_path=None,
                handled=True,
            )

            with self._lock:
                rec.status = "completed"
                rec.progress = 100.0
                rec.processed_frames = frame_idx
                rec.total_frames = max(total_frames, frame_idx)
                rec.eta_seconds = 0.0
                rec.protected_faces = len(masked_track_ids)
                rec.output_path = str(final_output)
                rec.output_filename = output_filename
                rec.output_url = f"/api/studio/exports/{output_filename}"

        except Exception as exc:
            logger.exception("Video task %s failed", rec.task_id)
            with self._lock:
                rec.status = "failed"
                rec.error = str(exc)
                rec.eta_seconds = None
        finally:
            if cap is not None:
                cap.release()
            if writer is not None:
                writer.release()
            temp_video.unlink(missing_ok=True)
            input_path.unlink(missing_ok=True)
