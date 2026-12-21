"""Settings and Peeking Shield control router."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request

from engine.config import AppSettings, AppSettingsPatch
from engine.state import EngineRuntime

router = APIRouter(tags=["shield"])


def _get_runtime(request: Request) -> EngineRuntime:
    return request.app.state.runtime


@router.get("/api/settings", response_model=AppSettings)
def get_settings(request: Request) -> AppSettings:
    return _get_runtime(request).db.get_settings()


@router.patch("/api/settings", response_model=AppSettings)
def patch_settings(payload: AppSettingsPatch, request: Request) -> AppSettings:
    rt = _get_runtime(request)
    updated = rt.db.update_settings(payload)
    if payload.camera_index is not None:
        rt.camera.set_camera_index(updated.camera_index)
    if payload.gpu_acceleration is not None:
        rt.apply_gpu_setting(updated.gpu_acceleration)
    if any(
        val is not None
        for val in (
            payload.shield_enabled,
            payload.shield_level,
            payload.l3_mode,
            payload.target_app,
            payload.anti_comeback,
        )
    ):
        rt.shield_engine.reset_lock()
    rt.ws_hub.broadcast_from_thread(rt.get_telemetry())
    return updated


@router.post("/api/shield/resume")
def resume_shield(request: Request) -> dict[str, Any]:
    rt = _get_runtime(request)
    rt.shield_engine.reset_lock()
    rt.ws_hub.broadcast_from_thread(rt.get_telemetry())
    return {"shield_locked": False, "shield_state": "safe"}
