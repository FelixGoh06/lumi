#!/usr/bin/env python3
"""Download and verify all required ONNX models for Prism Shield."""

from __future__ import annotations

import hashlib
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import TypedDict


class ModelSpec(TypedDict):
    filename: str
    min_bytes: int
    urls: list[str]


ROOT_DIR = Path(__file__).resolve().parent.parent
MODELS_DIR = Path(os.environ.get("PRISM_SHIELD_MODELS_DIR", str(ROOT_DIR / "models")))

MODEL_SPECS: list[ModelSpec] = [
    {
        "filename": "face_detection_yunet.onnx",
        "min_bytes": 100 * 1024,
        "urls": [
            "https://huggingface.co/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx",
            "https://hf-mirror.com/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx",
        ],
    },
    {
        "filename": "face_recognition_sface.onnx",
        "min_bytes": 10 * 1024 * 1024,
        "urls": [
            "https://huggingface.co/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec.onnx",
            "https://hf-mirror.com/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec.onnx",
        ],
    },
    {
        "filename": "yolo26n.onnx",
        "min_bytes": 3 * 1024 * 1024,
        "urls": [
            "https://huggingface.co/prithivMLmods/YOLO26-ONNX/resolve/main/yolo26n/yolo26n.onnx",
            "https://hf-mirror.com/prithivMLmods/YOLO26-ONNX/resolve/main/yolo26n/yolo26n.onnx",
        ],
    },
    {
        "filename": "arcface_w600k_r50.onnx",
        "min_bytes": 100 * 1024 * 1024,
        "urls": [
            "https://huggingface.co/deepghs/insightface/resolve/main/buffalo_l/w600k_r50.onnx",
            "https://huggingface.co/public-data/insightface/resolve/main/models/buffalo_l/w600k_r50.onnx",
            "https://hf-mirror.com/deepghs/insightface/resolve/main/buffalo_l/w600k_r50.onnx",
        ],
    },
    {
        "filename": "scrfd_10g.onnx",
        "min_bytes": 10 * 1024 * 1024,
        "urls": [
            "https://huggingface.co/deepghs/insightface/resolve/main/buffalo_l/det_10g.onnx",
            "https://huggingface.co/public-data/insightface/resolve/main/models/buffalo_l/det_10g.onnx",
            "https://hf-mirror.com/deepghs/insightface/resolve/main/buffalo_l/det_10g.onnx",
        ],
    },
]

LFS_PREFIX = b"version https://git-lfs.github.com/spec/"


def _is_valid_binary(path: Path, min_bytes: int) -> bool:
    if not path.exists() or not path.is_file():
        return False
    size = path.stat().st_size
    if size < min_bytes:
        return False
    with path.open("rb") as f:
        header = f.read(64)
    if header.startswith(LFS_PREFIX):
        return False
    return True


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _download_with_progress(url: str, dest: Path) -> None:
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    req = urllib.request.Request(url, headers={"User-Agent": "PrismShield-ModelFetcher/1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        total = int(resp.headers.get("Content-Length", "0") or 0)
        downloaded = 0
        last_pct = -10
        with tmp.open("wb") as out:
            while True:
                chunk = resp.read(256 * 1024)
                if not chunk:
                    break
                out.write(chunk)
                downloaded += len(chunk)
                if total > 0:
                    pct = int(downloaded * 100 / total)
                    if pct >= last_pct + 20 or pct == 100:
                        last_pct = pct
                        print(
                            f"    ... {pct:3d}% ({downloaded / (1024 * 1024):.1f} / {total / (1024 * 1024):.1f} MB)",
                            flush=True,
                        )
    tmp.replace(dest)


def _verify_onnx_loadable(path: Path) -> None:
    try:
        import onnxruntime as ort
    except ImportError:
        print(f"    [WARN] onnxruntime not installed; skipped runtime load check for {path.name}")
        return

    sess = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    inputs = [(i.name, i.shape, i.type) for i in sess.get_inputs()]
    outputs = [(o.name, o.shape, o.type) for o in sess.get_outputs()]
    print(f"    [OK] ONNX inputs={inputs} outputs={outputs}")


def main() -> int:
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    print(f"Prism Shield model directory: {MODELS_DIR}")

    for spec in MODEL_SPECS:
        dest = MODELS_DIR / spec["filename"]
        if _is_valid_binary(dest, spec["min_bytes"]):
            print(
                f"[SKIP] {spec['filename']} already present "
                f"({dest.stat().st_size / (1024 * 1024):.2f} MB, sha256={_sha256(dest)[:12]}...)"
            )
            _verify_onnx_loadable(dest)
            continue

        print(f"[GET] Downloading {spec['filename']} ...")
        last_err: Exception | None = None
        success = False
        for url in spec["urls"]:
            print(f"  -> {url}")
            try:
                _download_with_progress(url, dest)
                if not _is_valid_binary(dest, spec["min_bytes"]):
                    size = dest.stat().st_size if dest.exists() else 0
                    raise RuntimeError(
                        f"Downloaded file invalid (size={size} bytes, expected >= {spec['min_bytes']} or got LFS pointer)"
                    )
                success = True
                break
            except (urllib.error.URLError, TimeoutError, RuntimeError, OSError) as exc:
                last_err = exc
                print(f"  [WARN] Failed from mirror: {exc}")
                tmp = dest.with_suffix(dest.suffix + ".tmp")
                if tmp.exists():
                    tmp.unlink(missing_ok=True)

        if not success:
            print(f"[FAIL] Could not download {spec['filename']}: {last_err}", file=sys.stderr)
            return 1

        print(
            f"[DONE] {spec['filename']} ({dest.stat().st_size / (1024 * 1024):.2f} MB, "
            f"sha256={_sha256(dest)[:12]}...)"
        )
        _verify_onnx_loadable(dest)

    print("All ONNX models downloaded and verified successfully.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
