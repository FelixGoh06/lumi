"""Privacy Studio router: virtual camera control, live enrollment frame capture, and offline video processing."""

from __future__ import annotations

import base64
import uuid
from pathlib import Path
from typing import Any

import cv2
from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from engine.config import BlurStyle, get_exports_dir, get_tmp_dir
from engine.state import EngineRuntime
from engine.vision.quality import assess_face_quality, enhance_for_detection

router = APIRouter(prefix="/api/studio", tags=["studio"])

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v", ".avi", ".mkv"}


class VirtualCamRequest(BaseModel):
    enabled: bool
    blur_style: BlurStyle | None = None
    blur_strength: int | None = Field(default=None, ge=5, le=100)
    bbox_expand_ratio: float | None = Field(default=None, ge=0.0, le=0.6)


def _get_runtime(request: Request) -> EngineRuntime:
    return request.app.state.runtime


@router.get("/frame-snapshot")
def capture_frame_snapshot(request: Request) -> dict[str, Any]:
    """Return a single JPEG frame from the live camera for Face ID enrollment."""
    rt = _get_runtime(request)
    frame = rt.get_latest_raw_frame()
    if frame is None:
        ok, live = rt.camera.read_frame()
        if not ok or live is None:
            raise HTTPException(
                status_code=503,
                detail=rt.camera.last_error or "摄像头暂无可用画面，请检查相机权限",
            )
        frame = live

    faces = rt.detector.detect_faces(enhance_for_detection(frame)) if rt.detector.is_ready else []
    quality_score = 0.0
    quality_hint = "未检测到人脸，请正对镜头"
    is_low_quality = True
    is_partial = True
    signed_yaw = 0.0
    primary_bbox = None
    if faces:
        best_face = max(faces, key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))
        q = assess_face_quality(frame, best_face)
        quality_score = q.score
        quality_hint = q.hint
        is_low_quality = q.is_low_quality
        is_partial = q.is_partial
        signed_yaw = q.signed_yaw
        primary_bbox = list(best_face.bbox)

    ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 90])
    if not ok:
        raise HTTPException(status_code=500, detail="图像编码失败")
    b64 = base64.b64encode(buf.tobytes()).decode("ascii")
    return {
        "image_base64": f"data:image/jpeg;base64,{b64}",
        "face_detected": len(faces) > 0,
        "face_count": len(faces),
        "primary_bbox": primary_bbox,
        "quality_score": quality_score,
        "quality_hint": quality_hint,
        "is_low_quality": is_low_quality,
        "is_partial": is_partial,
        "signed_yaw": signed_yaw,
    }


@router.post("/virtual-cam")
def toggle_virtual_cam(payload: VirtualCamRequest, request: Request) -> dict[str, Any]:
    rt = _get_runtime(request)
    patch: dict[str, Any] = {}
    if payload.blur_style is not None:
        patch["blur_style"] = payload.blur_style
    if payload.blur_strength is not None:
        patch["blur_strength"] = payload.blur_strength
    if payload.bbox_expand_ratio is not None:
        patch["bbox_expand_ratio"] = payload.bbox_expand_ratio

    if payload.enabled:
        result = rt.virtual_cam.start()
        patch["virtual_cam_enabled"] = bool(result.get("ok"))
    else:
        result = rt.virtual_cam.stop()
        patch["virtual_cam_enabled"] = False

    rt.db.update_settings(patch)
    rt.ws_hub.broadcast_from_thread(rt.get_telemetry())
    return result


@router.post("/process-video")
async def process_video(
    request: Request,
    file: UploadFile = File(...),
    blur_style: BlurStyle | None = Form(default=None),
    blur_strength: int | None = Form(default=None),
    bbox_expand_ratio: float | None = Form(default=None),
) -> dict[str, Any]:
    rt = _get_runtime(request)
    original_name = file.filename or "upload.mp4"
    suffix = Path(original_name).suffix.lower() or ".mp4"
    if suffix not in ALLOWED_VIDEO_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的视频格式 ({suffix})，请上传 .mp4 或 .mov 文件",
        )

    temp_input = get_tmp_dir() / f"upload_{uuid.uuid4().hex[:12]}{suffix}"
    try:
        with temp_input.open("wb") as out:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                out.write(chunk)
    except Exception as exc:
        temp_input.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"保存上传文件失败: {exc}") from exc

    if not temp_input.exists() or temp_input.stat().st_size == 0:
        temp_input.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="上传的视频文件为空")

    task = rt.video_processor.submit(
        input_path=temp_input,
        original_filename=original_name,
        blur_style=blur_style,
        blur_strength=blur_strength,
        bbox_expand_ratio=bbox_expand_ratio,
    )
    return task


@router.get("/tasks")
def list_tasks(request: Request) -> list[dict[str, Any]]:
    return _get_runtime(request).video_processor.list_tasks()


@router.get("/tasks/{task_id}")
def get_task(task_id: str, request: Request) -> dict[str, Any]:
    task = _get_runtime(request).video_processor.get_task(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@router.get("/exports/{filename}")
def download_export(filename: str) -> FileResponse:
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid filename")
    exports_dir = get_exports_dir().resolve()
    target = (exports_dir / filename).resolve()
    if target.parent != exports_dir or not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="Exported video not found")
    return FileResponse(target, media_type="video/mp4", filename=filename)
