"""FastAPI application entrypoint for the Prism Shield Python ONNX Sidecar."""

from __future__ import annotations

import argparse
import logging
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator, TextIO

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from engine.config import get_data_dir
from engine.routers import audit, identities, shield, status, studio
from engine.state import EngineRuntime

_STDIO_LOG_HANDLE: TextIO | None = None


def _ensure_stdio_streams() -> Path | None:
    """Ensure sys.stdout and sys.stderr are valid writable text streams.

    PyInstaller --noconsole on Windows sets both streams to None, which causes
    Uvicorn's default logging formatter (calling stream.isatty()) to crash on startup.
    """
    global _STDIO_LOG_HANDLE

    def _is_usable(stream: object) -> bool:
        return (
            stream is not None
            and hasattr(stream, "write")
            and hasattr(stream, "flush")
            and callable(getattr(stream, "isatty", None))
        )

    need_stdout = not _is_usable(sys.stdout)
    need_stderr = not _is_usable(sys.stderr)
    if not need_stdout and not need_stderr:
        return None

    log_path: Path | None = None
    stream: TextIO
    try:
        log_path = get_data_dir() / "lumi-engine.log"
        stream = open(log_path, "a", encoding="utf-8", buffering=1)
    except OSError:
        log_path = None
        stream = open(os.devnull, "w", encoding="utf-8")

    _STDIO_LOG_HANDLE = stream
    if need_stdout:
        sys.stdout = stream
    if need_stderr:
        sys.stderr = stream
    return log_path


def _configure_logging(redirected_log_path: Path | None) -> None:
    handlers: list[logging.Handler] = []
    log_path: Path | None = redirected_log_path
    if log_path is None and getattr(sys, "frozen", False):
        try:
            log_path = get_data_dir() / "lumi-engine.log"
        except OSError:
            log_path = None

    if log_path is not None:
        try:
            handlers.append(logging.FileHandler(log_path, encoding="utf-8"))
        except OSError:
            pass
    if redirected_log_path is None and sys.stderr is not None and sys.stderr is not _STDIO_LOG_HANDLE:
        handlers.append(logging.StreamHandler(sys.stderr))
    if not handlers:
        handlers.append(logging.NullHandler())

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        handlers=handlers,
        force=True,
    )


_REDIRECTED_LOG_PATH = _ensure_stdio_streams()
_configure_logging(_REDIRECTED_LOG_PATH)


def create_app(start_camera: bool | None = None) -> FastAPI:
    if start_camera is None:
        env_flag = os.environ.get("PRISM_SHIELD_DISABLE_CAMERA", "0")
        start_camera = env_flag not in ("1", "true", "TRUE")

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        runtime = EngineRuntime(start_camera=start_camera)
        app.state.runtime = runtime
        runtime.start()
        try:
            yield
        finally:
            runtime.stop()

    app = FastAPI(title="Prism Shield Vision Engine", version="1.0.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:1420",
            "http://127.0.0.1:1420",
            "tauri://localhost",
            "http://tauri.localhost",
            "https://tauri.localhost",
        ],
        allow_origin_regex=r"^http://127\.0\.0\.1:\d+$",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(status.router)
    app.include_router(identities.router)
    app.include_router(shield.router)
    app.include_router(studio.router)
    app.include_router(audit.router)
    return app


app = create_app()


def main() -> None:
    import uvicorn

    parser = argparse.ArgumentParser(description="Prism Shield Vision Engine")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (always localhost)")
    parser.add_argument("--port", type=int, default=18080, help="Local TCP port")
    args = parser.parse_args()
    # Enforce localhost-only binding for privacy/security rules
    bind_host = "127.0.0.1" if args.host not in ("127.0.0.1", "localhost") else args.host
    _configure_logging(_ensure_stdio_streams())
    uvicorn.run(
        app,
        host=bind_host,
        port=args.port,
        log_level="info",
        log_config=None,
        use_colors=False,
    )


if __name__ == "__main__":
    main()
