"""Identities CRUD and multi-frame face enrollment router."""

from __future__ import annotations

import base64
from typing import Any

import cv2
import numpy as np
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from engine.config import RoleType
from engine.state import EngineRuntime
from engine.vision.quality import assess_face_quality, enhance_for_detection

router = APIRouter(prefix="/api/identities", tags=["identities"])


class AddTemplatesRequest(BaseModel):
    frames_base64: list[str] = Field(min_length=1, max_length=6)


class EnrollRequest(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    role_type: RoleType = "owner"
    note: str = Field(default="", max_length=200)
    frames_base64: list[str] = Field(default_factory=list, max_length=10)
    use_live_camera: bool = False


class IdentityPatchRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=64)
    role_type: RoleType | None = None
    enabled: bool | None = None
    note: str | None = Field(default=None, max_length=200)


def _get_runtime(request: Request) -> EngineRuntime:
    return request.app.state.runtime


def _decode_base64_image(data_str: str) -> np.ndarray | None:
    payload = data_str.strip()
    if "," in payload and payload.lower().startswith("data:image"):
        payload = payload.split(",", 1)[1]
    try:
        raw = base64.b64decode(payload)
        arr = np.frombuffer(raw, dtype=np.uint8)
        return cv2.imdecode(arr, cv2.IMREAD_COLOR)
    except Exception:
        return None


@router.get("")
def list_identities(request: Request) -> list[dict[str, Any]]:
    return _get_runtime(request).db.list_identities()


@router.post("/enroll")
def enroll_identity(payload: EnrollRequest, request: Request) -> dict[str, Any]:
    rt = _get_runtime(request)
    if not rt.detector.is_ready or not rt.recognizer.is_ready:
        raise HTTPException(status_code=503, detail="人脸检测或识别 ONNX 模型尚未就绪")

    frames: list[np.ndarray] = []
    for b64 in payload.frames_base64:
        img = _decode_base64_image(b64)
        if img is not None:
            frames.append(img)

    if not frames and payload.use_live_camera:
        live = rt.get_latest_raw_frame()
        if live is not None:
            frames.append(live)

    if not frames:
        raise HTTPException(status_code=400, detail="未提供有效的人脸图像帧，请开启摄像头采集或上传照片")

    extracted: list[tuple[np.ndarray, float, np.ndarray, Any]] = []
    for frame in frames:
        faces = rt.detector.detect_faces(enhance_for_detection(frame))
        if not faces:
            continue
        best_face = max(
            faces,
            key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]),
        )
        q = assess_face_quality(frame, best_face)
        vec = rt.recognizer.extract_embedding(frame, best_face, use_tta=True)
        extracted.append((vec, q.score, frame, best_face))

    if not extracted:
        raise HTTPException(status_code=422, detail="未在画面中检测到清晰正脸，请保持光线充足并正对镜头重试")

    # Quality gate: drop low-quality frames when higher-quality frames exist
    high_quality = [item for item in extracted if item[1] >= 0.35]
    chosen = high_quality if high_quality else extracted
    chosen.sort(key=lambda item: item[1], reverse=True)

    embeddings = [item[0] for item in chosen]
    qualities = [item[1] for item in chosen]
    avatar_frame, avatar_face = chosen[0][2], chosen[0][3]

    avg_vec = rt.recognizer.average_embeddings(embeddings)
    avatar_path = rt.recognizer.save_avatar_thumbnail(avatar_frame, avatar_face)
    created = rt.db.create_identity(
        name=payload.name,
        role_type=payload.role_type,
        embedding=avg_vec,
        avatar_path=avatar_path,
        note=payload.note,
        embeddings=embeddings,
        qualities=qualities,
    )
    rt.request_tracker_reset()
    return {
        **created,
        "frames_used": len(embeddings),
    }


@router.post("/{identity_id}/templates")
def append_identity_templates(
    identity_id: int,
    payload: AddTemplatesRequest,
    request: Request,
) -> dict[str, Any]:
    rt = _get_runtime(request)
    if rt.db.get_identity(identity_id) is None:
        raise HTTPException(status_code=404, detail="Identity not found")
    if not rt.detector.is_ready or not rt.recognizer.is_ready:
        raise HTTPException(status_code=503, detail="人脸检测或识别模型尚未就绪")

    embeddings: list[np.ndarray] = []
    qualities: list[float] = []
    for b64 in payload.frames_base64:
        img = _decode_base64_image(b64)
        if img is None:
            continue
        faces = rt.detector.detect_faces(enhance_for_detection(img))
        if not faces:
            continue
        best_face = max(faces, key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))
        q = assess_face_quality(img, best_face)
        vec = rt.recognizer.extract_embedding(img, best_face, use_tta=True)
        embeddings.append(vec)
        qualities.append(q.score)

    if not embeddings:
        raise HTTPException(status_code=422, detail="未在提供的照片中检测到清晰人脸")

    updated = rt.db.add_identity_templates(identity_id, embeddings, qualities)
    if updated is None:
        raise HTTPException(status_code=404, detail="Identity not found")
    rt.request_tracker_reset()
    return {
        **updated,
        "added_templates": len(embeddings),
    }


@router.patch("/{identity_id}")
def update_identity(identity_id: int, payload: IdentityPatchRequest, request: Request) -> dict[str, Any]:
    rt = _get_runtime(request)
    updated = rt.db.update_identity(
        identity_id=identity_id,
        name=payload.name,
        role_type=payload.role_type,
        enabled=payload.enabled,
        note=payload.note,
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Identity not found")
    rt.request_tracker_reset()
    return updated


@router.delete("/{identity_id}")
def delete_identity(identity_id: int, request: Request) -> dict[str, bool]:
    rt = _get_runtime(request)
    deleted = rt.db.delete_identity(identity_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Identity not found")
    rt.request_tracker_reset()
    return {"deleted": True}
