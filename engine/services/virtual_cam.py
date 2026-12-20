"""Virtual camera output service using pyvirtualcam with graceful missing-driver handling."""

from __future__ import annotations

import logging
import platform
import threading
from typing import Any

import cv2
import numpy as np

logger = logging.getLogger(__name__)


def _install_guide_for_platform() -> str:
    system = platform.system()
    if system == "Darwin":
        return "请安装 OBS Studio（macOS 版），打开 OBS 后点击一次“启动虚拟摄像机”再停止，即可注册系统 OBS Virtual Camera 驱动。"
    if system == "Windows":
        return "请安装 OBS Studio（Windows 版，自带 OBS Virtual Camera）或 Unity Capture 虚拟摄像头驱动。"
    return "请安装并加载 v4l2loopback 内核模块：sudo apt install v4l2loopback-dkms && sudo modprobe v4l2loopback exclusive_caps=1。"


class VirtualCameraService:
    """Thread-safe wrapper around pyvirtualcam that never crashes the sidecar if drivers are missing."""

    def __init__(self, width: int = 1280, height: int = 720, fps: int = 30) -> None:
        self.width = width
        self.height = height
        self.fps = fps
        self._lock = threading.Lock()
        self._cam: Any = None
        self._enabled = False
        self._device_name: str | None = None
        self._last_error: str | None = None

    @property
    def enabled(self) -> bool:
        return self._enabled

    @property
    def device_name(self) -> str | None:
        return self._device_name

    @property
    def last_error(self) -> str | None:
        return self._last_error

    def start(self) -> dict[str, Any]:
        with self._lock:
            if self._cam is not None:
                self._enabled = True
                return {
                    "ok": True,
                    "enabled": True,
                    "device": self._device_name,
                    "message": "虚拟摄像头已在运行",
                }
            try:
                import pyvirtualcam
            except ImportError as exc:
                self._last_error = f"缺少 pyvirtualcam 依赖: {exc}"
                return {
                    "ok": False,
                    "enabled": False,
                    "error_code": "PYVIRTUALCAM_MISSING",
                    "message": self._last_error,
                    "install_guide": _install_guide_for_platform(),
                }

            try:
                cam = pyvirtualcam.Camera(
                    width=self.width,
                    height=self.height,
                    fps=self.fps,
                    fmt=pyvirtualcam.PixelFormat.BGR,
                )
                self._cam = cam
                self._device_name = str(getattr(cam, "device", "Virtual Camera"))
                self._enabled = True
                self._last_error = None
                logger.info("Started virtual camera: %s (%dx%d@%d)", self._device_name, self.width, self.height, self.fps)
                return {
                    "ok": True,
                    "enabled": True,
                    "device": self._device_name,
                    "message": f"已连接虚拟摄像头：{self._device_name}",
                }
            except Exception as exc:
                self._cam = None
                self._enabled = False
                self._device_name = None
                self._last_error = f"未检测到可用的虚拟摄像头驱动 ({exc})"
                logger.warning("Virtual camera unavailable: %s", exc)
                return {
                    "ok": False,
                    "enabled": False,
                    "error_code": "VIRTUAL_CAM_NOT_FOUND",
                    "message": self._last_error,
                    "install_guide": _install_guide_for_platform(),
                }

    def stop(self) -> dict[str, Any]:
        with self._lock:
            if self._cam is not None:
                try:
                    self._cam.close()
                except Exception as exc:
                    logger.debug("Virtual camera close warning: %s", exc)
                self._cam = None
            self._enabled = False
            self._device_name = None
            self._last_error = None
        return {
            "ok": True,
            "enabled": False,
            "device": None,
            "message": "虚拟摄像头已停止",
        }

    def send_frame(self, bgr_frame: np.ndarray) -> bool:
        if not self._enabled or bgr_frame is None:
            return False
        with self._lock:
            if self._cam is None:
                return False
            try:
                frame = bgr_frame
                if frame.shape[1] != self.width or frame.shape[0] != self.height:
                    frame = cv2.resize(frame, (self.width, self.height), interpolation=cv2.INTER_LINEAR)
                self._cam.send(frame)
                return True
            except Exception as exc:
                logger.warning("Failed sending frame to virtual camera: %s", exc)
                self._last_error = str(exc)
                try:
                    self._cam.close()
                except Exception:
                    pass
                self._cam = None
                self._enabled = False
                return False
