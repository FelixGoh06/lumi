"""Shared runtime state container tying together vision worker, DB, WebSockets, and services."""

from __future__ import annotations

import asyncio
import logging
import threading
import time
from typing import Any

import cv2
import numpy as np
import psutil
from fastapi import WebSocket

from pathlib import Path

from engine.config import detect_onnx_providers, get_platform_label
from engine.db import Database
from engine.services.shield_engine import ShieldEngine
from engine.services.video_processor import VideoProcessorService
from engine.services.virtual_cam import VirtualCameraService
from engine.vision.blur import apply_privacy_mask
from engine.vision.camera import AdaptiveCamera
from engine.vision.detector import PersonFaceDetector
from engine.vision.quality import assess_face_quality, enhance_for_detection
from engine.vision.recognizer import FaceRecognizer
from engine.vision.tracker import AntiFlickerTracker, Track, TrackDetection, compute_iou

logger = logging.getLogger(__name__)


class WebSocketHub:
    """Thread-safe broadcast hub for FastAPI WebSocket clients."""

    def __init__(self) -> None:
        self._clients: set[WebSocket] = set()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._lock = threading.Lock()

    def attach_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        with self._lock:
            self._clients.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        with self._lock:
            self._clients.discard(ws)

    async def broadcast_async(self, payload: dict[str, Any]) -> None:
        with self._lock:
            targets = list(self._clients)
        stale: list[WebSocket] = []
        for ws in targets:
            try:
                await ws.send_json(payload)
            except Exception:
                stale.append(ws)
        if stale:
            with self._lock:
                for ws in stale:
                    self._clients.discard(ws)

    def broadcast_from_thread(self, payload: dict[str, Any]) -> None:
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        with self._lock:
            if not self._clients:
                return
        asyncio.run_coroutine_threadsafe(self.broadcast_async(payload), loop)


def _draw_label_box(
    frame: np.ndarray,
    bbox: tuple[int, int, int, int],
    color: tuple[int, int, int],
    label: str,
) -> None:
    x1, y1, x2, y2 = bbox
    cv2.rectangle(frame, (x1, y1), (x2, y2), color, 2, cv2.LINE_AA)
    text_y = max(20, y1 - 8)
    cv2.putText(frame, label, (x1, text_y), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (0, 0, 0), 3, cv2.LINE_AA)
    cv2.putText(frame, label, (x1, text_y), cv2.FONT_HERSHEY_SIMPLEX, 0.52, color, 1, cv2.LINE_AA)


def _render_placeholder_frame(message: str, width: int = 640, height: int = 360) -> bytes:
    canvas = np.full((height, width, 3), (26, 26, 30), dtype=np.uint8)
    cv2.rectangle(canvas, (18, 18), (width - 18, height - 18), (58, 58, 66), 1, cv2.LINE_AA)
    cv2.putText(canvas, "Lumi", (width // 2 - 36, height // 2 - 14), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (240, 240, 245), 2, cv2.LINE_AA)
    cv2.putText(canvas, message, (width // 2 - 170, height // 2 + 22), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (150, 150, 162), 1, cv2.LINE_AA)
    ok, buf = cv2.imencode(".jpg", canvas, [cv2.IMWRITE_JPEG_QUALITY, 80])
    return buf.tobytes() if ok else b""


class EngineRuntime:
    """Owns the DB, ONNX models, adaptive camera worker thread, virtual cam, and video processor."""

    def __init__(self, start_camera: bool = True) -> None:
        self.db = Database()
        self.providers = detect_onnx_providers()
        enable_gpu = self.db.get_settings().gpu_acceleration
        self.platform_label = get_platform_label()
        self.detector = PersonFaceDetector(enable_gpu=enable_gpu)
        self.recognizer = FaceRecognizer(enable_gpu=enable_gpu)
        self.tracker = AntiFlickerTracker(iou_threshold=0.28, max_lost_frames=5)
        self.shield_engine = ShieldEngine(self.db)
        self.virtual_cam = VirtualCameraService(width=1280, height=720, fps=30)
        self.video_processor = VideoProcessorService(self.db, self.detector, self.recognizer)
        self.ws_hub = WebSocketHub()
        self.camera = AdaptiveCamera(camera_index=self.db.get_settings().camera_index)
        self.start_camera = start_camera

        self._stop_event = threading.Event()
        self._worker_thread: threading.Thread | None = None
        self._cleanup_thread: threading.Thread | None = None
        self._frame_lock = threading.Lock()
        self._latest_raw_frame: np.ndarray | None = None
        self._latest_raw_jpeg: bytes = _render_placeholder_frame("Starting Face ID camera...")
        self._latest_shield_jpeg: bytes = _render_placeholder_frame("Initializing camera preview...")
        self._latest_studio_jpeg: bytes = _render_placeholder_frame("Privacy Studio standby")
        self._viewer_lock = threading.Lock()
        self._stream_viewers: dict[str, int] = {"shield": 0, "studio": 0, "raw": 0}
        self._model_lock = threading.Lock()

        self._telemetry_lock = threading.Lock()
        self._fps = 0.0
        self._cpu_percent = 0.0
        self._detected_faces: list[dict[str, Any]] = []
        self._live_masked_ids: set[int] = set()
        self._process = psutil.Process()
        self._last_cpu_sample = 0.0
        self._last_telemetry_push = 0.0
        self._person_counter = 0
        self._last_persons = []

    def _auto_migrate_templates(self) -> None:
        """Upgrade legacy 128D identities to active model dimension using ONLY high-quality saved avatars."""
        if not self.detector.is_ready or not self.recognizer.is_ready:
            return
        purged = self.db.purge_low_quality_migrated_templates(min_quality=0.35)
        if purged:
            logger.info("Removed %d low-quality auto-migrated template(s) so identities can be cleanly re-scanned", purged)

        target_dim = self.recognizer.embedding_dim
        migrated = 0
        for ident in self.db.list_identities():
            if not ident.get("enabled"):
                continue
            ident_id = int(ident["id"])
            if self.db.get_identity_template_count(ident_id, target_dim) > 0:
                continue
            avatar_path = ident.get("avatar_path")
            if not avatar_path:
                continue
            p = Path(str(avatar_path))
            if not p.exists():
                continue
            img = cv2.imread(str(p))
            if img is None or img.size == 0:
                continue
            faces = self.detector.detect_faces(enhance_for_detection(img))
            if not faces:
                continue
            best_face = max(faces, key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))
            q = assess_face_quality(img, best_face)
            # Never poison the 512D gallery with clipped or blurry legacy avatar crops
            if q.is_partial or q.score < 0.40:
                logger.info(
                    "Skipped legacy avatar migration for identity id=%d (partial=%s, quality=%.3f)",
                    ident_id,
                    q.is_partial,
                    q.score,
                )
                continue
            vec = self.recognizer.extract_embedding(img, best_face, use_tta=True)
            self.db.add_identity_templates(ident_id, [vec], [q.score])
            migrated += 1
        if migrated:
            logger.info("Auto-migrated %d identity avatar(s) to %dD (%s)", migrated, target_dim, self.recognizer.model_name)

    def start(self) -> None:
        # Run 24h auto-burn on startup if enabled
        if self.db.get_settings().auto_burn_24h:
            purged = self.db.purge_expired_snapshots(24)
            if purged:
                logger.info("Startup auto-burn removed %d expired snapshots", purged)

        self._auto_migrate_templates()

        self._stop_event.clear()
        if self.start_camera:
            self._worker_thread = threading.Thread(target=self._vision_loop, daemon=True, name="vision-worker")
            self._worker_thread.start()

        self._cleanup_thread = threading.Thread(target=self._cleanup_loop, daemon=True, name="snapshot-cleaner")
        self._cleanup_thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._worker_thread is not None:
            self._worker_thread.join(timeout=2.0)
        if self._cleanup_thread is not None:
            self._cleanup_thread.join(timeout=1.0)
        self.virtual_cam.stop()
        self.camera.release()
        self.db.close()

    def register_stream_viewer(self, mode: str) -> None:
        with self._viewer_lock:
            self._stream_viewers[mode] = self._stream_viewers.get(mode, 0) + 1

    def unregister_stream_viewer(self, mode: str) -> None:
        with self._viewer_lock:
            self._stream_viewers[mode] = max(0, self._stream_viewers.get(mode, 0) - 1)

    def _has_viewer(self, mode: str) -> bool:
        with self._viewer_lock:
            return self._stream_viewers.get(mode, 0) > 0

    def get_active_providers(self) -> list[str]:
        combined: list[str] = []
        for p in (*self.recognizer.active_providers, *self.detector.active_providers):
            if p not in combined:
                combined.append(p)
        return combined if combined else ["CPUExecutionProvider"]

    def apply_gpu_setting(self, enable_gpu: bool) -> None:
        with self._model_lock:
            self.detector.reload_providers(enable_gpu)
            self.recognizer.reload_providers(enable_gpu)
        self.ws_hub.broadcast_from_thread(self.get_telemetry())

    def get_latest_raw_frame(self) -> np.ndarray | None:
        with self._frame_lock:
            return None if self._latest_raw_frame is None else self._latest_raw_frame.copy()

    def get_stream_jpeg(self, mode: str = "shield") -> bytes:
        with self._frame_lock:
            if mode == "raw":
                return self._latest_raw_jpeg
            if mode == "studio":
                return self._latest_studio_jpeg
            return self._latest_shield_jpeg

    def get_telemetry(self) -> dict[str, Any]:
        settings = self.db.get_settings()
        with self._telemetry_lock:
            faces = list(self._detected_faces)
            fps = round(self._fps, 1)
            cpu = round(self._cpu_percent, 1)
            live_masked = len(self._live_masked_ids)

        return {
            "type": "telemetry",
            "fps": fps,
            "cpu_percent": cpu,
            "mode": self.camera.mode,
            "shield_state": self.shield_engine.shield_state,
            "shield_locked": self.shield_engine.shield_locked,
            "area_clear": self.shield_engine.area_clear_notified,
            "shield_enabled": settings.shield_enabled,
            "virtual_cam_enabled": self.virtual_cam.enabled,
            "virtual_cam_device": self.virtual_cam.device_name,
            "camera_available": self.camera.available,
            "camera_error": self.camera.last_error,
            "camera_index": self.camera.camera_index,
            "camera_backend": self.camera.backend_name,
            "live_masked_count": live_masked,
            "detected_faces": faces,
            "providers": self.get_active_providers(),
            "face_detector_model": self.detector.face_detector_name,
            "recognizer_model": self.recognizer.model_name,
            "embedding_dim": self.recognizer.embedding_dim,
            "threat_score": round(self.shield_engine.threat_score, 1),
            "owner_seated": self.shield_engine.owner_seated,
        }

    def _cleanup_loop(self) -> None:
        while not self._stop_event.wait(3600.0):
            try:
                if self.db.get_settings().auto_burn_24h:
                    self.db.purge_expired_snapshots(24)
            except Exception as exc:
                logger.warning("Periodic snapshot cleanup failed: %s", exc)

    def _vision_loop(self) -> None:
        prev_loop_ts = time.monotonic()
        fps_ema = 0.0
        while not self._stop_event.is_set():
            settings = self.db.get_settings()
            self.camera.set_camera_index(settings.camera_index)

            need_camera = settings.shield_enabled or self.virtual_cam.enabled or not settings.stealth_preview
            if not need_camera:
                time.sleep(0.35)
                continue

            ok, frame = self.camera.read_frame()
            if not ok or frame is None:
                msg = "Camera unavailable - check permission"
                placeholder = _render_placeholder_frame(msg)
                with self._frame_lock:
                    self._latest_shield_jpeg = placeholder
                    self._latest_studio_jpeg = placeholder
                now = time.monotonic()
                if now - self._last_telemetry_push >= 0.5:
                    self._last_telemetry_push = now
                    self.ws_hub.broadcast_from_thread(self.get_telemetry())
                time.sleep(0.75)
                continue

            now = time.monotonic()
            dt = max(0.001, now - prev_loop_ts)
            prev_loop_ts = now
            inst_fps = 1.0 / dt
            fps_ema = inst_fps if fps_ema == 0.0 else (0.75 * fps_ema + 0.25 * inst_fps)

            if now - self._last_cpu_sample >= 1.0:
                self._last_cpu_sample = now
                try:
                    raw_cpu = self._process.cpu_percent(interval=None)
                    self._cpu_percent = max(0.0, float(raw_cpu) / max(1, psutil.cpu_count() or 1))
                except Exception:
                    pass

            motion_ratio = self.camera.compute_motion_ratio(frame)
            should_run_infer = (
                self.camera.mode == "active"
                or motion_ratio >= AdaptiveCamera.MOTION_THRESHOLD
                or self.virtual_cam.enabled
                or (self._person_counter % 3 == 0)
            )
            self._person_counter += 1

            tracks: list[Track] = []
            if should_run_infer:
                # Run YOLO person pre-check every 6th inference frame for responsive tracking on x86_64 CPU
                if self.detector.yolo_ready and self._person_counter % 6 == 1:
                    self._last_persons = self.detector.detect_persons(frame)

                det_frame = enhance_for_detection(frame)
                faces = self.detector.detect_faces(det_frame)
                detections: list[TrackDetection] = []
                run_full_refresh = (self._person_counter % 3 == 0)

                for face in faces:
                    q = assess_face_quality(frame, face)

                    # Check if this face overlaps a solidly confirmed owner/trusted track
                    reusable_track: Track | None = None
                    if not run_full_refresh and not q.is_partial:
                        best_iou = 0.0
                        for tr in self.tracker.tracks:
                            if (
                                tr.confirmed_role in ("owner", "trusted")
                                and tr.seen_frames >= 2
                                and tr.lost_frames == 0
                                and not tr.identity_held
                            ):
                                iou = max(compute_iou(tr.bbox, face.bbox), compute_iou(tr.predict(), face.bbox))
                                if iou >= 0.40 and iou > best_iou:
                                    best_iou = iou
                                    reusable_track = tr

                    if reusable_track is not None:
                        detections.append(
                            TrackDetection(
                                bbox=face.bbox,
                                identity_id=reusable_track.confirmed_identity_id,
                                name=reusable_track.confirmed_name,
                                role_type=reusable_track.confirmed_role,
                                similarity=reusable_track.similarity,
                                is_partial=q.is_partial,
                                is_low_quality=q.is_low_quality,
                                reuse_identity=True,
                                yaw_ratio=q.yaw_ratio,
                            )
                        )
                        continue

                    if self.recognizer.is_ready:
                        vec = self.recognizer.extract_embedding(frame, face)
                        match = self.recognizer.match_embedding(vec, self.db, threshold=settings.similarity_threshold)
                        if match.identity_id is not None:
                            self.db.log_recognition(
                                identity_id=match.identity_id,
                                identity_name=match.name,
                                role_type=match.role_type,
                                similarity=match.similarity,
                                source_type="camera",
                            )
                        detections.append(
                            TrackDetection(
                                bbox=face.bbox,
                                identity_id=match.identity_id,
                                name=match.name,
                                role_type=match.role_type,
                                similarity=match.similarity,
                                is_partial=q.is_partial,
                                is_low_quality=q.is_low_quality,
                                yaw_ratio=q.yaw_ratio,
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
                                is_partial=q.is_partial,
                                is_low_quality=q.is_low_quality,
                                yaw_ratio=q.yaw_ratio,
                            )
                        )
                tracks = self.tracker.update(
                    detections,
                    maintain_threshold=settings.similarity_threshold * 0.72,
                    now_monotonic=now,
                    frame_shape=frame.shape,
                )
            else:
                tracks = self.tracker.update(
                    [],
                    maintain_threshold=settings.similarity_threshold * 0.72,
                    now_monotonic=now,
                    frame_shape=frame.shape,
                )

            # Evaluate anti-peeking state machine
            decision = self.shield_engine.evaluate(
                frame=frame,
                frame_shape=frame.shape,
                tracks=tracks,
                persons=self._last_persons,
                settings=settings,
                now_monotonic=now,
            )

            # Build Studio masked frame ONLY when virtual cam is enabled or someone views studio stream
            studio_needed = self.virtual_cam.enabled or self._has_viewer("studio")
            studio_frame: np.ndarray | None = None
            if studio_needed:
                studio_frame = frame.copy()
                for tr in tracks:
                    if tr.role_type not in ("owner", "trusted"):
                        apply_privacy_mask(
                            studio_frame,
                            tr.bbox,
                            style=settings.blur_style,
                            strength=settings.blur_strength,
                            expand_ratio=settings.bbox_expand_ratio,
                        )
                        if self.virtual_cam.enabled:
                            with self._telemetry_lock:
                                self._live_masked_ids.add(tr.track_id)

                if self.virtual_cam.enabled:
                    self.virtual_cam.send_frame(studio_frame)

            # Encode JPEGs lazily only for stream modes with active viewers
            want_raw = self._has_viewer("raw")
            want_shield = self._has_viewer("shield")
            want_studio = studio_frame is not None and self._has_viewer("studio")

            buf_r_bytes: bytes | None = None
            buf_s_bytes: bytes | None = None
            buf_st_bytes: bytes | None = None

            if want_raw:
                ok_r, buf_r = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
                if ok_r:
                    buf_r_bytes = buf_r.tobytes()

            if want_shield:
                shield_frame = frame.copy()
                if not settings.stealth_preview:
                    for p in decision.unmatched_persons:
                        _draw_label_box(shield_frame, p.bbox, (0, 165, 255), "PERSON")
                    for tr in tracks:
                        if tr.role_type in ("owner", "trusted"):
                            color = (88, 209, 48)
                            label = f"{tr.role_type.upper()} (SEATED)" if tr.identity_held else f"{tr.role_type.upper()} {tr.similarity:.2f}"
                        elif tr.role_type == "blacklist":
                            color = (58, 69, 255)
                            label = f"BLACKLIST {tr.similarity:.2f}"
                        elif tr.intent_label == "owner_seated":
                            color = (88, 209, 48)
                            label = "OWNER (SEATED)"
                        elif tr.intent_label == "passing":
                            color = (190, 170, 130)
                            label = "PASSING"
                        elif tr.intent_label == "peeking":
                            color = (58, 69, 255)
                            label = f"PEEKING {int(round(decision.threat_score))}%"
                        else:
                            color = (0, 165, 255)
                            label = f"WATCHING {tr.similarity:.2f}"
                        _draw_label_box(shield_frame, tr.bbox, color, label)
                ok_s, buf_s = cv2.imencode(".jpg", shield_frame, [cv2.IMWRITE_JPEG_QUALITY, 75])
                if ok_s:
                    buf_s_bytes = buf_s.tobytes()

            if want_studio and studio_frame is not None:
                ok_st, buf_st = cv2.imencode(".jpg", studio_frame, [cv2.IMWRITE_JPEG_QUALITY, 78])
                if ok_st:
                    buf_st_bytes = buf_st.tobytes()

            with self._frame_lock:
                self._latest_raw_frame = frame
                if buf_r_bytes is not None:
                    self._latest_raw_jpeg = buf_r_bytes
                if buf_s_bytes is not None:
                    self._latest_shield_jpeg = buf_s_bytes
                if buf_st_bytes is not None:
                    self._latest_studio_jpeg = buf_st_bytes

            with self._telemetry_lock:
                self._fps = fps_ema
                self._detected_faces = [tr.to_dict() for tr in tracks if tr.lost_frames == 0]

            # 0-delay push for shield trigger / area clear
            if decision.trigger_event is not None:
                self.ws_hub.broadcast_from_thread(decision.trigger_event)
            if decision.area_clear_event is not None:
                self.ws_hub.broadcast_from_thread(decision.area_clear_event)

            # 200ms telemetry heartbeat
            if now - self._last_telemetry_push >= 0.2:
                self._last_telemetry_push = now
                self.ws_hub.broadcast_from_thread(self.get_telemetry())

            sleep_sec = self.camera.next_sleep_interval(
                motion_ratio=motion_ratio,
                detected_count=max(len(tracks), len(self._last_persons)),
                has_stranger=decision.stranger_count > 0 or decision.blacklist_detected,
                now_monotonic=now,
            )
            if self.virtual_cam.enabled:
                sleep_sec = min(sleep_sec, 0.033)
            # Subtract elapsed frame compute time so active loop hits true 15-20 FPS target
            elapsed = time.monotonic() - now
            self._stop_event.wait(max(0.002, sleep_sec - elapsed))
