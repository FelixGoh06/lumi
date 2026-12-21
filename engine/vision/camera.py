"""Thread-safe camera capture with dynamic adaptive FPS state machine (Idle 2-3 FPS / Active 15-20 FPS)."""

from __future__ import annotations

import logging
import os
import platform
import threading
import time
from typing import Literal

if platform.system() == "Windows":
    # Disable MSMF hardware transforms before importing/opening cv2 VideoCapture
    # to avoid stalled or garbled frames on certain Windows 10/11 UVC drivers.
    os.environ.setdefault("OPENCV_VIDEOIO_MSMF_ENABLE_HW_TRANSFORMS", "0")

import cv2
import numpy as np

logger = logging.getLogger(__name__)

CameraMode = Literal["idle", "active"]


def _normalize_bgr_frame(frame: np.ndarray | None) -> np.ndarray | None:
    """Ensure captured camera frames are valid contiguous 3-channel uint8 BGR arrays."""
    if frame is None or not isinstance(frame, np.ndarray) or frame.size == 0:
        return None
    if frame.dtype != np.uint8:
        frame = np.clip(frame, 0, 255).astype(np.uint8)
    if frame.ndim == 2:
        out = cv2.cvtColor(frame, cv2.COLOR_GRAY2BGR)
    elif frame.ndim == 3:
        channels = frame.shape[2]
        if channels == 3:
            out = frame
        elif channels == 4:
            out = cv2.cvtColor(frame, cv2.COLOR_BGRA2BGR)
        elif channels == 2:
            out = cv2.cvtColor(frame, cv2.COLOR_YUV2BGR_YUY2)
        else:
            return None
    else:
        return None
    return np.ascontiguousarray(out)


class AdaptiveCamera:
    """Manages camera reading and motion-based adaptive sleep intervals."""

    IDLE_INTERVAL = 0.35      # ~2.8 FPS low-power standby
    ACTIVE_INTERVAL = 0.05    # ~20 FPS high-frequency tracking
    MOTION_THRESHOLD = 0.015  # 1.5% changed pixels in 160x90 grayscale
    ACTIVE_HOLD_SECONDS = 5.0

    def __init__(self, camera_index: int = 0, width: int = 640, height: int = 480) -> None:
        self.camera_index = camera_index
        self.width = width
        self.height = height
        self._cap: cv2.VideoCapture | None = None
        self._lock = threading.Lock()
        self._prev_gray: np.ndarray | None = None
        self._mode: CameraMode = "idle"
        self._last_active_ts = 0.0
        self._available = False
        self._last_error: str | None = None
        self._backend_name: str | None = None

    @property
    def mode(self) -> CameraMode:
        return self._mode

    @property
    def available(self) -> bool:
        return self._available

    @property
    def last_error(self) -> str | None:
        return self._last_error

    @property
    def backend_name(self) -> str | None:
        return self._backend_name

    def _try_windows_capture(self, backend: int, backend_label: str, force_mjpg: bool) -> cv2.VideoCapture | None:
        cap = cv2.VideoCapture(self.camera_index, backend)
        if not cap.isOpened():
            cap.release()
            return None
        if force_mjpg:
            cap.set(cv2.CAP_PROP_FOURCC, float(cv2.VideoWriter_fourcc(*"MJPG")))
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, float(self.width))
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, float(self.height))
        cap.set(cv2.CAP_PROP_FPS, 30.0)
        cap.set(cv2.CAP_PROP_CONVERT_RGB, 1.0)
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        for _ in range(6):
            ok, probe = cap.read()
            if not ok:
                time.sleep(0.03)
                continue
            norm = _normalize_bgr_frame(probe)
            if norm is not None and norm.shape[0] >= 64 and norm.shape[1] >= 64:
                return cap
            time.sleep(0.03)
        logger.warning(
            "Windows camera backend %s (force_mjpg=%s) failed warm-up; trying next",
            backend_label,
            force_mjpg,
        )
        cap.release()
        return None

    def _open_capture(self) -> bool:
        system = platform.system()
        if system == "Windows":
            os.environ.setdefault("OPENCV_VIDEOIO_MSMF_ENABLE_HW_TRANSFORMS", "0")
            # Prefer Media Foundation (MSMF) with MJPG over legacy DSHOW to prevent
            # YUY2 garbling/stuttering on modern Windows 10/11 UVC camera drivers,
            # falling back to default driver pixel format on each backend if needed.
            backends = [
                (cv2.CAP_MSMF, "MSMF"),
                (cv2.CAP_DSHOW, "DSHOW"),
                (cv2.CAP_ANY, "ANY"),
            ]
            for backend, label in backends:
                for force_mjpg in (True, False):
                    cap = self._try_windows_capture(backend, label, force_mjpg=force_mjpg)
                    if cap is not None:
                        self._cap = cap
                        self._available = True
                        self._last_error = None
                        self._backend_name = label if force_mjpg else f"{label}-DEFAULT"
                        logger.info(
                            "Opened Windows camera index=%d using backend=%s",
                            self.camera_index,
                            self._backend_name,
                        )
                        return True
            self._available = False
            self._backend_name = None
            self._last_error = (
                f"无法打开摄像头 (编号 {self.camera_index})：请检查 Windows 相机隐私权限、"
                "关闭其他占用摄像头的软件，或尝试切换摄像头编号"
            )
            return False

        backend = cv2.CAP_AVFOUNDATION if system == "Darwin" else cv2.CAP_V4L2 if system == "Linux" else cv2.CAP_ANY
        backend_label = "AVFOUNDATION" if system == "Darwin" else "V4L2" if system == "Linux" else "ANY"
        cap = cv2.VideoCapture(self.camera_index, backend)
        if not cap.isOpened():
            cap.release()
            cap = cv2.VideoCapture(self.camera_index)
            backend_label = "ANY"
        if not cap.isOpened():
            cap.release()
            self._available = False
            self._backend_name = None
            self._last_error = (
                f"无法打开摄像头 (编号 {self.camera_index})：请检查系统相机权限、"
                "关闭其他占用摄像头的软件，或尝试切换摄像头编号"
            )
            return False

        cap.set(cv2.CAP_PROP_FRAME_WIDTH, float(self.width))
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, float(self.height))
        cap.set(cv2.CAP_PROP_FPS, 30.0)
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        self._cap = cap
        self._available = True
        self._last_error = None
        self._backend_name = backend_label
        return True

    def open(self) -> bool:
        with self._lock:
            if self._cap is not None and self._cap.isOpened():
                self._available = True
                return True
            return self._open_capture()

    def set_camera_index(self, index: int) -> None:
        if index == self.camera_index:
            return
        with self._lock:
            self.release_unlocked()
            self.camera_index = index
            self._prev_gray = None

    def release_unlocked(self) -> None:
        if self._cap is not None:
            try:
                self._cap.release()
            except Exception as exc:
                logger.debug("Camera release warning: %s", exc)
            self._cap = None
        self._available = False

    def release(self) -> None:
        with self._lock:
            self.release_unlocked()

    def read_frame(self) -> tuple[bool, np.ndarray | None]:
        with self._lock:
            if self._cap is None or not self._cap.isOpened():
                if not self._open_capture():
                    return False, None
            assert self._cap is not None
            ok, frame = self._cap.read()
            norm = _normalize_bgr_frame(frame) if ok else None
            if not ok or norm is None:
                self._available = False
                self._last_error = "摄像头画面读取失败，正在重试..."
                self.release_unlocked()
                return False, None
            # Natural mirror self-view so moving left moves left on screen
            frame = cv2.flip(norm, 1)
            self._available = True
            self._last_error = None
            return True, frame

    def compute_motion_ratio(self, frame: np.ndarray) -> float:
        """Compute fraction of changed pixels between consecutive 160x90 grayscale frames."""
        small = cv2.resize(frame, (160, 90), interpolation=cv2.INTER_AREA)
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        gray = cv2.GaussianBlur(gray, (5, 5), 0)
        if self._prev_gray is None:
            self._prev_gray = gray
            return 0.0
        diff = cv2.absdiff(self._prev_gray, gray)
        self._prev_gray = gray
        changed = int(np.count_nonzero(diff > 20))
        return float(changed) / float(160 * 90)

    def next_sleep_interval(
        self,
        motion_ratio: float,
        detected_count: int,
        has_stranger: bool = False,
        now_monotonic: float | None = None,
    ) -> float:
        """Update Idle/Active state machine and return target sleep duration in seconds."""
        now = time.monotonic() if now_monotonic is None else now_monotonic
        if motion_ratio >= self.MOTION_THRESHOLD or detected_count >= 1 or has_stranger:
            self._mode = "active"
            self._last_active_ts = now
            return self.ACTIVE_INTERVAL

        if self._mode == "active" and (now - self._last_active_ts) >= self.ACTIVE_HOLD_SECONDS:
            self._mode = "idle"
        return self.ACTIVE_INTERVAL if self._mode == "active" else self.IDLE_INTERVAL
