"""Thread-safe camera capture with dynamic adaptive FPS state machine (Idle 2-3 FPS / Active 15-20 FPS)."""

from __future__ import annotations

import logging
import platform
import threading
import time
from typing import Literal

import cv2
import numpy as np

logger = logging.getLogger(__name__)

CameraMode = Literal["idle", "active"]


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

    @property
    def mode(self) -> CameraMode:
        return self._mode

    @property
    def available(self) -> bool:
        return self._available

    @property
    def last_error(self) -> str | None:
        return self._last_error

    def _open_capture(self) -> bool:
        backend = cv2.CAP_ANY
        system = platform.system()
        if system == "Darwin":
            backend = cv2.CAP_AVFOUNDATION
        elif system == "Windows":
            backend = cv2.CAP_DSHOW
        elif system == "Linux":
            backend = cv2.CAP_V4L2

        cap = cv2.VideoCapture(self.camera_index, backend)
        if not cap.isOpened():
            cap.release()
            cap = cv2.VideoCapture(self.camera_index)
        if not cap.isOpened():
            cap.release()
            self._available = False
            self._last_error = f"无法打开摄像头 (index={self.camera_index})，请检查权限或设备连接"
            return False

        cap.set(cv2.CAP_PROP_FRAME_WIDTH, float(self.width))
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, float(self.height))
        cap.set(cv2.CAP_PROP_FPS, 30.0)
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        self._cap = cap
        self._available = True
        self._last_error = None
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
            if not ok or frame is None:
                self._available = False
                self._last_error = "摄像头画面读取失败，正在重试..."
                self.release_unlocked()
                return False, None
            # Natural mirror self-view so moving left moves left on screen
            frame = cv2.flip(frame, 1)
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
