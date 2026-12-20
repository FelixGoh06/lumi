"""Face quality gating (sharpness, brightness, yaw pose, edge clipping) and backlight enhancement."""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

from engine.vision.detector import FaceDetection, is_partial_face


@dataclass
class FaceQuality:
    sharpness: float
    brightness: float
    yaw_ratio: float
    signed_yaw: float
    is_partial: bool
    is_blurry: bool
    is_extreme_pose: bool
    is_low_quality: bool
    score: float
    hint: str


_CLAHE = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))


def enhance_for_detection(frame: np.ndarray) -> np.ndarray:
    """Apply gentle CLAHE luminance compensation on dark or backlit frames for YuNet."""
    if frame is None or frame.size == 0:
        return frame
    h = frame.shape[0]
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    mean_luma = float(np.mean(gray))
    top_luma = float(np.mean(gray[: max(1, h // 3), :]))
    center_luma = float(np.mean(gray[h // 3 : max(h // 3 + 1, (2 * h) // 3), :]))

    is_dark = mean_luma < 100.0
    is_backlit = (top_luma - center_luma) > 25.0
    if not (is_dark or is_backlit):
        return frame

    lab = cv2.cvtColor(frame, cv2.COLOR_BGR2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)
    l_enh = _CLAHE.apply(l_ch)
    merged = cv2.merge((l_enh, a_ch, b_ch))
    return cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)


def assess_face_quality(frame: np.ndarray, face: FaceDetection) -> FaceQuality:
    """Score a detected face crop across edge clipping, blur, pose yaw, and lighting."""
    h, w = frame.shape[:2]
    x1, y1, x2, y2 = face.bbox
    x1 = max(0, min(w - 1, x1))
    y1 = max(0, min(h - 1, y1))
    x2 = max(x1 + 1, min(w, x2))
    y2 = max(y1 + 1, min(h, y2))

    partial = is_partial_face(face, frame.shape)
    crop = frame[y1:y2, x1:x2]
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    if gray.shape[1] != 112:
        scale = 112.0 / float(max(1, gray.shape[1]))
        resized_h = max(16, int(round(gray.shape[0] * scale)))
        gray_norm = cv2.resize(gray, (112, resized_h), interpolation=cv2.INTER_AREA)
    else:
        gray_norm = gray

    sharpness = float(cv2.Laplacian(gray_norm, cv2.CV_64F).var())
    brightness = float(np.mean(gray_norm))

    yaw_ratio = 0.0
    signed_yaw = 0.0
    if face.landmarks is not None and face.landmarks.shape[0] >= 3:
        left_eye_x = float(face.landmarks[0, 0])
        right_eye_x = float(face.landmarks[1, 0])
        nose_x = float(face.landmarks[2, 0])
        eye_dist = max(1.0, abs(right_eye_x - left_eye_x))
        eye_mid_x = 0.5 * (left_eye_x + right_eye_x)
        signed_yaw = (nose_x - eye_mid_x) / eye_dist
        yaw_ratio = abs(signed_yaw)

    is_blurry = sharpness < 22.0
    is_extreme_pose = yaw_ratio > 0.55
    is_low_quality = partial or is_blurry or is_extreme_pose

    # Compute normalized quality score in [0.0, 1.0]
    sharp_score = min(1.0, sharpness / 90.0)
    pose_score = max(0.0, 1.0 - max(0.0, yaw_ratio - 0.15) / 0.65)
    bright_score = 1.0 if 60.0 <= brightness <= 200.0 else max(0.25, 1.0 - abs(brightness - 130.0) / 140.0)
    partial_penalty = 0.35 if partial else 1.0
    score = round(float(np.clip((0.45 * sharp_score + 0.35 * pose_score + 0.20 * bright_score) * partial_penalty, 0.0, 1.0)), 3)

    if partial:
        hint = "请完整露出面部"
    elif is_blurry:
        hint = "画面略模糊，请保持稳定"
    elif is_extreme_pose:
        hint = "转头角度过大，请稍微正对镜头"
    elif brightness < 55.0:
        hint = "光线偏暗，建议面向屏幕光"
    else:
        hint = "人脸清晰，适合录入"

    return FaceQuality(
        sharpness=round(sharpness, 2),
        brightness=round(brightness, 2),
        yaw_ratio=round(yaw_ratio, 3),
        signed_yaw=round(signed_yaw, 3),
        is_partial=partial,
        is_blurry=is_blurry,
        is_extreme_pose=is_extreme_pose,
        is_low_quality=is_low_quality,
        score=score,
        hint=hint,
    )
