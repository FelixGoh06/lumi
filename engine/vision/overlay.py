"""Cross-platform CJK head-top name tag pill renderer for live shield preview."""

from __future__ import annotations

import os
import platform
from functools import lru_cache
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from engine.config import AppSettings, NameTagScope
from engine.services.shield_engine import ShieldDecision
from engine.vision.tracker import Track

# Style table: (bg_rgba, border_rgba, dot_rgba, text_rgba)
_PILL_STYLES: dict[str, tuple[tuple[int, int, int, int], tuple[int, int, int, int], tuple[int, int, int, int], tuple[int, int, int, int]]] = {
    "owner": (
        (15, 23, 42, 212),
        (52, 211, 153, 215),
        (52, 211, 153, 255),
        (248, 250, 252, 255),
    ),
    "trusted": (
        (15, 23, 42, 212),
        (56, 189, 248, 215),
        (56, 189, 248, 255),
        (248, 250, 252, 255),
    ),
    "blacklist": (
        (127, 29, 29, 234),
        (248, 113, 113, 240),
        (248, 113, 113, 255),
        (255, 255, 255, 255),
    ),
    "peeking": (
        (127, 29, 29, 230),
        (239, 68, 68, 235),
        (248, 113, 113, 255),
        (255, 255, 255, 255),
    ),
    "watching": (
        (15, 23, 42, 212),
        (245, 158, 11, 220),
        (245, 158, 11, 255),
        (255, 255, 255, 255),
    ),
    "passing": (
        (15, 23, 42, 185),
        (148, 163, 184, 175),
        (148, 163, 184, 255),
        (226, 232, 240, 255),
    ),
}


def _candidate_font_paths() -> list[str]:
    system = platform.system()
    if system == "Darwin":
        return [
            "/System/Library/Fonts/PingFang.ttc",
            "/System/Library/Fonts/Hiragino Sans GB.ttc",
            "/System/Library/Fonts/STHeiti Medium.ttc",
            "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
            "/Library/Fonts/Arial Unicode.ttf",
        ]
    if system == "Windows":
        windir = os.environ.get("WINDIR", r"C:\Windows")
        fonts_dir = os.path.join(windir, "Fonts")
        return [
            os.path.join(fonts_dir, "msyhbd.ttc"),
            os.path.join(fonts_dir, "msyh.ttc"),
            os.path.join(fonts_dir, "simhei.ttf"),
            os.path.join(fonts_dir, "segoeui.ttf"),
        ]
    return [
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Medium.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/noto-cjk/NotoSansCJK-Medium.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]


@lru_cache(maxsize=8)
def _load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in _candidate_font_paths():
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def should_show_name_tag(category: str, scope: NameTagScope) -> bool:
    """Return True if a person category ('whitelist'|'blacklist'|'stranger') should display a pill."""
    if scope == "all":
        return True
    if scope == "listed":
        return category in ("whitelist", "blacklist")
    if scope == "whitelist":
        return category == "whitelist"
    if scope == "blacklist":
        return category == "blacklist"
    return True


@lru_cache(maxsize=64)
def _render_pill_rgba(text: str, style_key: str, font_size: int) -> np.ndarray:
    bg_rgba, border_rgba, dot_rgba, text_rgba = _PILL_STYLES.get(style_key, _PILL_STYLES["watching"])
    font = _load_font(font_size)

    # Measure text precisely with Pillow
    dummy = Image.new("RGBA", (8, 8), (0, 0, 0, 0))
    dummy_draw = ImageDraw.Draw(dummy)
    bbox = dummy_draw.textbbox((0, 0), text, font=font)
    text_w = max(1, int(bbox[2] - bbox[0]))
    text_h = max(1, int(bbox[3] - bbox[1]))

    pad_x = max(9, font_size - 4)
    pad_y = max(5, font_size // 3 + 1)
    dot_d = max(7, font_size // 2)
    dot_gap = max(6, font_size // 2 - 1)

    pill_w = pad_x + dot_d + dot_gap + text_w + pad_x
    pill_h = max(text_h + pad_y * 2, dot_d + pad_y * 2)
    radius = pill_h // 2

    canvas = Image.new("RGBA", (pill_w, pill_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    draw.rounded_rectangle(
        (0, 0, pill_w - 1, pill_h - 1),
        radius=radius,
        fill=bg_rgba,
        outline=border_rgba,
        width=1,
    )

    dot_x = pad_x
    dot_y = (pill_h - dot_d) // 2
    draw.ellipse((dot_x, dot_y, dot_x + dot_d, dot_y + dot_d), fill=dot_rgba)

    text_x = dot_x + dot_d + dot_gap - bbox[0]
    text_y = (pill_h - text_h) // 2 - bbox[1]
    draw.text((text_x, text_y), text, font=font, fill=text_rgba)

    arr = np.asarray(canvas, dtype=np.uint8)
    arr.setflags(write=False)
    return arr


def _blend_rgba(frame_bgr: np.ndarray, sprite_rgba: np.ndarray, x: int, y: int) -> None:
    fh, fw = frame_bgr.shape[:2]
    sh, sw = sprite_rgba.shape[:2]
    if x >= fw or y >= fh or x + sw <= 0 or y + sh <= 0:
        return

    src_x1 = max(0, -x)
    src_y1 = max(0, -y)
    dst_x1 = max(0, x)
    dst_y1 = max(0, y)
    w = min(sw - src_x1, fw - dst_x1)
    h = min(sh - src_y1, fh - dst_y1)
    if w <= 0 or h <= 0:
        return

    src = sprite_rgba[src_y1 : src_y1 + h, src_x1 : src_x1 + w]
    alpha = (src[:, :, 3:4].astype(np.float32)) / 255.0
    src_bgr = src[:, :, [2, 1, 0]].astype(np.float32)
    dst = frame_bgr[dst_y1 : dst_y1 + h, dst_x1 : dst_x1 + w].astype(np.float32)
    blended = src_bgr * alpha + dst * (1.0 - alpha)
    frame_bgr[dst_y1 : dst_y1 + h, dst_x1 : dst_x1 + w] = np.clip(blended, 0, 255).astype(np.uint8)


def _draw_corner_brackets(
    frame: np.ndarray,
    bbox: tuple[int, int, int, int],
    bgr_color: tuple[int, int, int],
    thickness: int = 2,
) -> None:
    fh, fw = frame.shape[:2]
    x1, y1, x2, y2 = bbox
    x1 = max(0, min(fw - 1, int(x1)))
    y1 = max(0, min(fh - 1, int(y1)))
    x2 = max(0, min(fw - 1, int(x2)))
    y2 = max(0, min(fh - 1, int(y2)))
    bw = x2 - x1
    bh = y2 - y1
    if bw < 6 or bh < 6:
        return
    corner = max(10, min(26, int(min(bw, bh) * 0.24)))

    # Top-left
    cv2.line(frame, (x1, y1), (x1 + corner, y1), bgr_color, thickness, cv2.LINE_AA)
    cv2.line(frame, (x1, y1), (x1, y1 + corner), bgr_color, thickness, cv2.LINE_AA)
    # Top-right
    cv2.line(frame, (x2, y1), (x2 - corner, y1), bgr_color, thickness, cv2.LINE_AA)
    cv2.line(frame, (x2, y1), (x2, y1 + corner), bgr_color, thickness, cv2.LINE_AA)
    # Bottom-left
    cv2.line(frame, (x1, y2), (x1 + corner, y2), bgr_color, thickness, cv2.LINE_AA)
    cv2.line(frame, (x1, y2), (x1, y2 - corner), bgr_color, thickness, cv2.LINE_AA)
    # Bottom-right
    cv2.line(frame, (x2, y2), (x2 - corner, y2), bgr_color, thickness, cv2.LINE_AA)
    cv2.line(frame, (x2, y2), (x2, y2 - corner), bgr_color, thickness, cv2.LINE_AA)


def draw_shield_overlays(
    frame: np.ndarray,
    tracks: list[Track],
    decision: ShieldDecision,
    settings: AppSettings,
) -> None:
    """Draw corner brackets and CJK floating head-top name tags filtered by whitelist/blacklist scope."""
    fh, fw = frame.shape[:2]
    font_size = 14 if fw < 900 else 16 if fw < 1200 else 18
    scope: NameTagScope = settings.name_tag_scope

    for tr in tracks:
        clean_name = (tr.name or "").strip()
        if clean_name == "陌生人":
            clean_name = ""

        if tr.role_type == "owner":
            category = "whitelist"
            style_key = "owner"
            bgr_color = (153, 211, 52)
            label = f"{clean_name} · 机主" if clean_name else "机主"
            thickness = 2
        elif tr.role_type == "trusted":
            category = "whitelist"
            style_key = "trusted"
            bgr_color = (248, 189, 56)
            label = f"{clean_name} · 白名单" if clean_name else "白名单"
            thickness = 2
        elif tr.role_type == "blacklist":
            category = "blacklist"
            style_key = "blacklist"
            bgr_color = (68, 68, 239)
            label = f"{clean_name} · 黑名单" if clean_name else "黑名单"
            thickness = 3
        elif tr.intent_label == "owner_seated":
            category = "whitelist"
            style_key = "owner"
            bgr_color = (153, 211, 52)
            owner_name = (decision.seated_owner_name or "").strip()
            label = f"{owner_name} · 机主" if owner_name else "机主 · 在座"
            thickness = 2
        elif tr.intent_label == "passing":
            category = "stranger"
            style_key = "passing"
            bgr_color = (184, 163, 148)
            label = "路人 · 经过"
            thickness = 2
        elif tr.intent_label == "peeking":
            category = "stranger"
            style_key = "peeking"
            bgr_color = (68, 68, 239)
            label = f"陌生人 · 偷窥 {int(round(decision.threat_score))}%"
            thickness = 3
        else:
            category = "stranger"
            style_key = "watching"
            bgr_color = (11, 158, 245)
            label = "陌生人 · 注视"
            thickness = 2

        _draw_corner_brackets(frame, tr.bbox, bgr_color, thickness=thickness)

        if settings.show_name_tags and should_show_name_tag(category, scope):
            sprite = _render_pill_rgba(label, style_key, font_size)
            sh, sw = sprite.shape[:2]
            x1, y1, x2, _ = tr.bbox
            cx = (int(x1) + int(x2)) // 2
            px = max(6, min(fw - sw - 6, cx - sw // 2))
            py = max(6, int(y1) - sh - 8)
            _blend_rgba(frame, sprite, px, py)

    for p in decision.unmatched_persons:
        _draw_corner_brackets(frame, p.bbox, (11, 158, 245), thickness=2)
        if settings.show_name_tags and should_show_name_tag("stranger", scope):
            sprite = _render_pill_rgba("陌生人", "watching", font_size)
            sh, sw = sprite.shape[:2]
            x1, y1, x2, _ = p.bbox
            cx = (int(x1) + int(x2)) // 2
            px = max(6, min(fw - sw - 6, cx - sw // 2))
            py = max(6, int(y1) - sh - 8)
            _blend_rgba(frame, sprite, px, py)
