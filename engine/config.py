"""Runtime configuration, path resolution, and cross-platform ONNX provider detection."""

from __future__ import annotations

import os
import platform
import shutil
import sys
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

ShieldLevel = Literal["L1", "L2", "L3"]
L3Mode = Literal["disguise", "lock"]
DisguiseTemplate = Literal["vscode", "terminal"]
ThreatDirection = Literal["none", "left", "right", "both"]
NameTagScope = Literal["all", "listed", "whitelist", "blacklist"]
BlurStyle = Literal["gaussian", "pixelate", "emoji"]
RoleType = Literal["owner", "trusted", "blacklist"]
EventType = Literal["peeking_l1", "peeking_l2", "peeking_l3", "blacklist_alert", "mosaic_export"]

APP_NAME = "Lumi"
LEGACY_APP_NAME = "PrismShield"
PROJECT_ROOT = Path(__file__).resolve().parent.parent


def _migrate_legacy_data_dir(legacy_base: Path, target_base: Path) -> None:
    """One-time non-destructive copy of legacy PrismShield user data into Lumi."""
    target_db = target_base / "prism.db"
    legacy_db = legacy_base / "prism.db"
    if target_db.exists() or not legacy_db.exists():
        return
    try:
        shutil.copy2(legacy_db, target_db)
        for sub in ("avatars", "alerts", "coreml_cache"):
            src = legacy_base / sub
            dst = target_base / sub
            if src.exists() and src.is_dir():
                shutil.copytree(src, dst, dirs_exist_ok=True)
    except OSError:
        pass


def get_data_dir() -> Path:
    """Return the OS-standard application data directory for Lumi."""
    override = os.environ.get("LUMI_DATA_DIR") or os.environ.get("PRISM_SHIELD_DATA_DIR")
    legacy_base: Path | None = None
    if override:
        base = Path(override).expanduser().resolve()
    else:
        system = platform.system()
        if system == "Darwin":
            base = Path.home() / "Library" / "Application Support" / APP_NAME
            legacy_base = Path.home() / "Library" / "Application Support" / LEGACY_APP_NAME
        elif system == "Windows":
            appdata = os.environ.get("APPDATA")
            root = Path(appdata) if appdata else Path.home() / "AppData" / "Roaming"
            base = root / APP_NAME
            legacy_base = root / LEGACY_APP_NAME
        else:
            xdg = os.environ.get("XDG_DATA_HOME")
            root = Path(xdg) if xdg else Path.home() / ".local" / "share"
            base = root / "lumi"
            legacy_base = root / "prism-shield"

    base.mkdir(parents=True, exist_ok=True)
    for sub in ("avatars", "alerts", "exports", "tmp"):
        (base / sub).mkdir(parents=True, exist_ok=True)

    if legacy_base is not None:
        _migrate_legacy_data_dir(legacy_base, base)
    return base


def get_models_dir() -> Path:
    """Return the directory containing ONNX model files (dev repo or packaged bundle)."""
    override = os.environ.get("LUMI_MODELS_DIR") or os.environ.get("PRISM_SHIELD_MODELS_DIR")
    if override:
        return Path(override).expanduser().resolve()

    repo_models = PROJECT_ROOT / "models"
    if repo_models.exists():
        return repo_models

    exe_dir = Path(sys.executable).resolve().parent
    for candidate in (
        exe_dir.parent / "Resources" / "models",  # macOS .app bundle
        exe_dir / "models",                       # Windows / Linux bundle
        exe_dir / "_internal" / "models",         # PyInstaller onedir fallback
    ):
        if candidate.exists():
            return candidate
    return repo_models


def get_db_path() -> Path:
    return get_data_dir() / "prism.db"


def get_avatars_dir() -> Path:
    path = get_data_dir() / "avatars"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_alerts_dir() -> Path:
    path = get_data_dir() / "alerts"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_exports_dir() -> Path:
    path = get_data_dir() / "exports"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_tmp_dir() -> Path:
    path = get_data_dir() / "tmp"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_coreml_cache_dir() -> Path:
    path = get_data_dir() / "coreml_cache"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_ffmpeg_executable() -> str | None:
    """Resolve system FFmpeg binary, falling back to imageio-ffmpeg bundled binary."""
    sys_ffmpeg = shutil.which("ffmpeg")
    if sys_ffmpeg:
        return sys_ffmpeg
    try:
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).exists():
            return exe
    except Exception:
        return None
    return None


def detect_onnx_providers(enable_gpu: bool = False, model_kind: str = "generic") -> list[Any]:
    """Select ONNX Runtime execution providers per platform and model benchmark characteristics.

    - Default (enable_gpu=False): Darwin x86_64 returns ["CPUExecutionProvider"] for strict safety.
    - When enable_gpu=True on Darwin with CoreML available (e.g., Metal GPU / Apple Silicon):
        * arcface: CoreML NeuralNetwork (CPUAndGPU) with disk cache (5.7x faster, 0.999993 parity).
        * yolo:    CoreML MLProgram (CPUAndGPU) with disk cache (2.3x faster).
        * scrfd:   CPUExecutionProvider (faster at 320x320 than CoreML partitioning).
    - Windows: prefer DmlExecutionProvider with CPU fallback.
    - Linux:   prefer CUDAExecutionProvider with CPU fallback.
    """
    system = platform.system()
    machine = platform.machine().lower()

    if system == "Darwin" and machine in ("x86_64", "amd64", "i386") and not enable_gpu:
        return ["CPUExecutionProvider"]

    try:
        import onnxruntime as ort

        available = set(ort.get_available_providers())
    except Exception:
        return ["CPUExecutionProvider"]

    providers: list[Any] = []
    if system == "Darwin" and "CoreMLExecutionProvider" in available:
        if model_kind == "scrfd":
            return ["CPUExecutionProvider"]
        if enable_gpu or machine in ("arm64", "aarch64"):
            cache_dir = str(get_coreml_cache_dir())
            model_fmt = "NeuralNetwork" if model_kind == "arcface" else "MLProgram"
            providers.append(
                (
                    "CoreMLExecutionProvider",
                    {
                        "ModelFormat": model_fmt,
                        "MLComputeUnits": "CPUAndGPU",
                        "ModelCacheDirectory": cache_dir,
                    },
                )
            )
    elif system == "Windows":
        if enable_gpu and "DmlExecutionProvider" in available:
            providers.append("DmlExecutionProvider")
    elif system == "Linux":
        if enable_gpu and "CUDAExecutionProvider" in available:
            providers.append("CUDAExecutionProvider")

    providers.append("CPUExecutionProvider")
    return providers


def get_platform_label() -> str:
    return f"{platform.system()}-{platform.machine()}"


class AppSettings(BaseModel):
    """Persisted user settings for Peeking Shield and Privacy Studio."""

    shield_enabled: bool = True
    shield_level: ShieldLevel = "L2"
    l3_mode: L3Mode = "disguise"
    disguise_template: DisguiseTemplate = "vscode"
    away_auto_lock: bool = False
    away_lock_seconds: float = Field(default=15.0, ge=5.0, le=300.0)
    target_app: str = "Visual Studio Code"
    mute_audio: bool = True
    pause_media: bool = True
    anti_comeback: bool = True
    resume_shortcut: str = "CommandOrControl+Shift+R"
    min_area_ratio: float = Field(default=0.025, ge=0.005, le=0.5)
    debounce_frames: int = Field(default=3, ge=1, le=15)
    peeking_dwell_seconds: float = Field(default=0.9, ge=0.3, le=3.0)
    owner_seat_guard: bool = True
    ignore_back_of_head: bool = True
    similarity_threshold: float = Field(default=0.363, ge=0.15, le=0.9)
    auto_burn_24h: bool = True
    stealth_preview: bool = False
    show_name_tags: bool = True
    name_tag_scope: NameTagScope = "all"
    blur_style: BlurStyle = "gaussian"
    blur_strength: int = Field(default=35, ge=5, le=100)
    bbox_expand_ratio: float = Field(default=0.15, ge=0.0, le=0.6)
    camera_index: int = Field(default=0, ge=0, le=10)
    virtual_cam_enabled: bool = False
    gpu_acceleration: bool = True


class AppSettingsPatch(BaseModel):
    """Partial update payload for /api/settings."""

    shield_enabled: bool | None = None
    shield_level: ShieldLevel | None = None
    l3_mode: L3Mode | None = None
    disguise_template: DisguiseTemplate | None = None
    away_auto_lock: bool | None = None
    away_lock_seconds: float | None = Field(default=None, ge=5.0, le=300.0)
    target_app: str | None = None
    mute_audio: bool | None = None
    pause_media: bool | None = None
    anti_comeback: bool | None = None
    resume_shortcut: str | None = None
    min_area_ratio: float | None = Field(default=None, ge=0.005, le=0.5)
    debounce_frames: int | None = Field(default=None, ge=1, le=15)
    peeking_dwell_seconds: float | None = Field(default=None, ge=0.3, le=3.0)
    owner_seat_guard: bool | None = None
    ignore_back_of_head: bool | None = None
    similarity_threshold: float | None = Field(default=None, ge=0.15, le=0.9)
    auto_burn_24h: bool | None = None
    stealth_preview: bool | None = None
    show_name_tags: bool | None = None
    name_tag_scope: NameTagScope | None = None
    blur_style: BlurStyle | None = None
    blur_strength: int | None = Field(default=None, ge=5, le=100)
    bbox_expand_ratio: float | None = Field(default=None, ge=0.0, le=0.6)
    camera_index: int | None = Field(default=None, ge=0, le=10)
    virtual_cam_enabled: bool | None = None
    gpu_acceleration: bool | None = None
