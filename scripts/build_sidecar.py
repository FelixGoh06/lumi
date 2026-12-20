#!/usr/bin/env python3
"""Package Lumi Python ONNX Vision Engine into a standalone Tauri sidecar binary."""

from __future__ import annotations

import argparse
import platform
import shutil
import subprocess
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent


def get_target_triple() -> str:
    system = platform.system().lower()
    machine = platform.machine().lower()
    if system == "darwin":
        arch = "aarch64" if machine in ("arm64", "aarch64") else "x86_64"
        return f"{arch}-apple-darwin"
    if system == "windows":
        arch = "aarch64" if machine in ("arm64", "aarch64") else "x86_64"
        return f"{arch}-pc-windows-msvc"
    arch = "aarch64" if machine in ("arm64", "aarch64") else "x86_64"
    return f"{arch}-unknown-linux-gnu"


def main() -> int:
    parser = argparse.ArgumentParser(description="Build Lumi standalone sidecar binary")
    parser.add_argument(
        "--target-triple",
        default=None,
        help="Explicit Rust/Tauri target triple (e.g. aarch64-apple-darwin, aarch64-pc-windows-msvc)",
    )
    args = parser.parse_args()

    triple = args.target_triple or get_target_triple()
    ext = ".exe" if "windows" in triple.lower() or platform.system() == "Windows" else ""
    out_dir = ROOT_DIR / "src-tauri" / "binaries"
    out_dir.mkdir(parents=True, exist_ok=True)
    work_dir = ROOT_DIR / "build" / "sidecar"
    dist_dir = ROOT_DIR / "sidecar-dist"
    sidecar_name = f"lumi-engine-{triple}"

    if not shutil.which("pyinstaller"):
        print("Installing PyInstaller into current Python environment...")
        subprocess.run([sys.executable, "-m", "pip", "install", "pyinstaller"], check=True)

    is_windows = "windows" in triple.lower() or platform.system() == "Windows"
    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        *(["--noconsole"] if is_windows else []),
        "--name",
        sidecar_name,
        "--distpath",
        str(dist_dir),
        "--workpath",
        str(work_dir),
        "--specpath",
        str(work_dir),
        # Strictly exclude heavy deep-learning frameworks
        "--exclude-module",
        "torch",
        "--exclude-module",
        "torchvision",
        "--exclude-module",
        "tensorflow",
        "--exclude-module",
        "dlib",
        "--exclude-module",
        "matplotlib",
        "--collect-all",
        "onnxruntime",
        "--collect-all",
        "imageio_ffmpeg",
        "--collect-submodules",
        "uvicorn",
        "--hidden-import",
        "engine.main",
        "--hidden-import",
        "engine.routers.status",
        "--hidden-import",
        "engine.routers.identities",
        "--hidden-import",
        "engine.routers.shield",
        "--hidden-import",
        "engine.routers.studio",
        "--hidden-import",
        "engine.routers.audit",
        "--paths",
        str(ROOT_DIR),
        str(ROOT_DIR / "engine" / "main.py"),
    ]

    print("Running:", " ".join(cmd))
    proc = subprocess.run(cmd, cwd=str(ROOT_DIR))
    if proc.returncode != 0:
        return proc.returncode

    built = dist_dir / f"{sidecar_name}{ext}"
    target = out_dir / f"{sidecar_name}{ext}"
    if built.exists():
        shutil.copy2(built, target)
        print(f"Sidecar binary ready: {target}")
        return 0
    print(f"Expected binary not found: {built}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
