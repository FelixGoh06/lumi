"""Health, status, WebSocket live events, MJPEG preview stream, and safe local media serving."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, StreamingResponse

from engine.config import get_alerts_dir, get_avatars_dir
from engine.state import EngineRuntime

router = APIRouter()


def _get_runtime(request: Request) -> EngineRuntime:
    return request.app.state.runtime


@router.get("/api/health")
def health(request: Request) -> dict[str, Any]:
    rt = _get_runtime(request)
    providers = rt.get_active_providers()
    primary_provider = providers[0] if providers else "CPUExecutionProvider"
    return {
        "status": "ok",
        "provider": primary_provider,
        "providers": providers,
        "platform": rt.platform_label,
        "face_detector_model": rt.detector.face_detector_name,
        "recognizer_model": rt.recognizer.model_name,
        "embedding_dim": rt.recognizer.embedding_dim,
        "models": {
            "yolo26n": rt.detector.yolo_ready,
            "yunet": rt.detector.is_ready,
            "scrfd": rt.detector.face_detector_name == "scrfd_10g",
            "sface": rt.recognizer.is_ready,
            "arcface": rt.recognizer.model_name == "arcface_w600k_r50",
        },
    }


@router.get("/api/status")
def status(request: Request) -> dict[str, Any]:
    rt = _get_runtime(request)
    telemetry = rt.get_telemetry()
    stats = rt.db.get_dashboard_stats(live_masked_count=int(telemetry.get("live_masked_count", 0)))
    return {
        **telemetry,
        "platform": rt.platform_label,
        "stats": stats,
    }


@router.get("/api/stream")
async def stream(request: Request, mode: str = Query(default="shield", pattern="^(shield|studio|raw)$")) -> StreamingResponse:
    rt = _get_runtime(request)

    async def frame_generator():
        rt.register_stream_viewer(mode)
        try:
            while True:
                if await request.is_disconnected():
                    break
                jpg = rt.get_stream_jpeg(mode)
                if jpg:
                    yield (
                        b"--frame\r\n"
                        b"Content-Type: image/jpeg\r\n"
                        + f"Content-Length: {len(jpg)}\r\n\r\n".encode("ascii")
                        + jpg
                        + b"\r\n"
                    )
                await asyncio.sleep(0.05)  # up to 20 FPS MJPEG preview
        finally:
            rt.unregister_stream_viewer(mode)

    return StreamingResponse(
        frame_generator(),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
    )


@router.websocket("/ws/events")
async def ws_events(websocket: WebSocket) -> None:
    rt: EngineRuntime = websocket.app.state.runtime
    rt.ws_hub.attach_loop(asyncio.get_running_loop())
    await rt.ws_hub.connect(websocket)

    async def _heartbeat() -> None:
        while True:
            await asyncio.sleep(1.0)
            ok = await rt.ws_hub.send_to(websocket, rt.get_telemetry())
            if not ok:
                break

    heartbeat_task: asyncio.Task[None] | None = None
    try:
        # Send immediate initial telemetry snapshot on connect
        if not await rt.ws_hub.send_to(websocket, rt.get_telemetry()):
            return
        heartbeat_task = asyncio.create_task(_heartbeat())
        # Keep receive loop clean without cancelling receive_text() via wait_for
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                if not await rt.ws_hub.send_to(websocket, rt.get_telemetry()):
                    break
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        if heartbeat_task is not None:
            heartbeat_task.cancel()
            try:
                await heartbeat_task
            except (asyncio.CancelledError, Exception):
                pass
        rt.ws_hub.disconnect(websocket)


def _safe_media_file(base_dir: Path, filename: str) -> Path:
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid filename")
    target = (base_dir / filename).resolve()
    if target.parent != base_dir.resolve() or not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="Media file not found")
    return target


@router.get("/api/media/avatars/{filename}")
def get_avatar(filename: str) -> FileResponse:
    return FileResponse(_safe_media_file(get_avatars_dir(), filename), media_type="image/jpeg")


@router.get("/api/media/alerts/{filename}")
def get_alert_snapshot(filename: str) -> FileResponse:
    return FileResponse(_safe_media_file(get_alerts_dir(), filename), media_type="image/jpeg")
