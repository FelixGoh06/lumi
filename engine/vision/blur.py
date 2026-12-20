"""Privacy mask rendering: Gaussian blur, Pixelate mosaic, and Emoji sticker badge."""

from __future__ import annotations

import cv2
import numpy as np

from engine.config import BlurStyle


def expand_and_clip_bbox(
    bbox: tuple[int, int, int, int] | list[int],
    frame_shape: tuple[int, ...],
    expand_ratio: float = 0.15,
) -> tuple[int, int, int, int]:
    """Expand bounding box outward on all 4 sides and clip to frame bounds."""
    h, w = frame_shape[:2]
    x1, y1, x2, y2 = int(bbox[0]), int(bbox[1]), int(bbox[2]), int(bbox[3])
    bw = max(1, x2 - x1)
    bh = max(1, y2 - y1)
    pad_x = int(round(bw * max(0.0, expand_ratio)))
    pad_y = int(round(bh * max(0.0, expand_ratio)))
    ex1 = max(0, x1 - pad_x)
    ey1 = max(0, y1 - pad_y)
    ex2 = min(w, x2 + pad_x)
    ey2 = min(h, y2 + pad_y)
    return ex1, ey1, ex2, ey2


def _apply_gaussian(roi: np.ndarray, strength: int) -> np.ndarray:
    rh, rw = roi.shape[:2]
    k = max(5, int(strength) * 2 + 1)
    if k % 2 == 0:
        k += 1
    k = min(k, max(5, min(rw, rh) * 2 - 1))
    if k % 2 == 0:
        k -= 1
    blurred = cv2.GaussianBlur(roi, (k, k), 0)

    # Soft elliptical feather mask so the privacy blur blends naturally
    mask = np.zeros((rh, rw), dtype=np.float32)
    center = (rw // 2, rh // 2)
    axes = (max(1, int(rw * 0.48)), max(1, int(rh * 0.48)))
    cv2.ellipse(mask, center, axes, 0, 0, 360, 1.0, -1)
    feather = max(5, (min(rw, rh) // 5) | 1)
    mask = cv2.GaussianBlur(mask, (feather, feather), 0)
    mask_3 = mask[:, :, None]
    out = blurred.astype(np.float32) * mask_3 + roi.astype(np.float32) * (1.0 - mask_3)
    return np.clip(out, 0, 255).astype(np.uint8)


def _apply_pixelate(roi: np.ndarray, strength: int) -> np.ndarray:
    rh, rw = roi.shape[:2]
    # Higher strength => larger blocks (coarser mosaic)
    block = max(6, int(6 + (strength / 100.0) * 30))
    small_w = max(2, rw // block)
    small_h = max(2, rh // block)
    small = cv2.resize(roi, (small_w, small_h), interpolation=cv2.INTER_LINEAR)
    return cv2.resize(small, (rw, rh), interpolation=cv2.INTER_NEAREST)


def _apply_emoji_sticker(roi: np.ndarray) -> np.ndarray:
    """Render a crisp cross-platform privacy sticker (😎-style shield badge) via OpenCV."""
    out = roi.copy()
    rh, rw = out.shape[:2]
    cx, cy = rw // 2, rh // 2
    radius = max(12, int(min(rw, rh) * 0.47))

    # First gently blur background behind circular sticker edge
    blurred = cv2.GaussianBlur(out, (15, 15), 0)
    circle_mask = np.zeros((rh, rw), dtype=np.uint8)
    cv2.circle(circle_mask, (cx, cy), radius, 255, -1, cv2.LINE_AA)
    out = np.where(circle_mask[:, :, None] == 255, out, blurred)

    # Warm yellow emoji base circle with soft shading
    cv2.circle(out, (cx, cy), radius, (52, 208, 255), -1, cv2.LINE_AA)
    cv2.circle(out, (cx, cy), radius, (24, 170, 232), max(2, radius // 22), cv2.LINE_AA)

    # Top gloss highlight
    highlight_center = (cx, int(cy - radius * 0.42))
    highlight_axes = (max(4, int(radius * 0.56)), max(3, int(radius * 0.25)))
    overlay = out.copy()
    cv2.ellipse(overlay, highlight_center, highlight_axes, 0, 0, 360, (180, 245, 255), -1, cv2.LINE_AA)
    cv2.addWeighted(overlay, 0.35, out, 0.65, 0, out)

    # Cool sunglasses (two rounded dark lenses + bridge)
    lens_y = int(cy - radius * 0.08)
    lens_w = max(4, int(radius * 0.34))
    lens_h = max(3, int(radius * 0.20))
    left_x = int(cx - radius * 0.38)
    right_x = int(cx + radius * 0.38)
    glass_color = (28, 28, 32)
    cv2.ellipse(out, (left_x, lens_y), (lens_w, lens_h), 0, 0, 360, glass_color, -1, cv2.LINE_AA)
    cv2.ellipse(out, (right_x, lens_y), (lens_w, lens_h), 0, 0, 360, glass_color, -1, cv2.LINE_AA)
    bar_h = max(2, int(radius * 0.07))
    cv2.rectangle(
        out,
        (int(cx - radius * 0.78), lens_y - bar_h),
        (int(cx + radius * 0.78), lens_y + bar_h // 2),
        glass_color,
        -1,
    )
    # Lens glare lines
    cv2.line(
        out,
        (left_x - lens_w // 2, lens_y - lens_h // 3),
        (left_x, lens_y - lens_h // 3),
        (120, 120, 130),
        max(1, radius // 26),
        cv2.LINE_AA,
    )
    cv2.line(
        out,
        (right_x - lens_w // 2, lens_y - lens_h // 3),
        (right_x, lens_y - lens_h // 3),
        (120, 120, 130),
        max(1, radius // 26),
        cv2.LINE_AA,
    )

    # Confident smirk/smile
    smile_center = (cx, int(cy + radius * 0.16))
    smile_axes = (max(4, int(radius * 0.32)), max(3, int(radius * 0.20)))
    cv2.ellipse(out, smile_center, smile_axes, 0, 18, 162, (36, 42, 60), max(2, radius // 15), cv2.LINE_AA)
    return out


def apply_privacy_mask(
    frame: np.ndarray,
    bbox: tuple[int, int, int, int] | list[int],
    style: BlurStyle = "gaussian",
    strength: int = 35,
    expand_ratio: float = 0.15,
) -> np.ndarray:
    """Apply privacy mask in-place onto frame for the specified bounding box."""
    x1, y1, x2, y2 = expand_and_clip_bbox(bbox, frame.shape, expand_ratio)
    if x2 - x1 < 4 or y2 - y1 < 4:
        return frame
    roi = frame[y1:y2, x1:x2]
    if style == "pixelate":
        masked = _apply_pixelate(roi, strength)
    elif style == "emoji":
        masked = _apply_emoji_sticker(roi)
    else:
        masked = _apply_gaussian(roi, strength)
    frame[y1:y2, x1:x2] = masked
    return frame
