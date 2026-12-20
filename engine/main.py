"""FastAPI application entrypoint for the Prism Shield Python ONNX Sidecar."""

from __future__ import annotations

import argparse
import logging
import os
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from engine.routers import audit, identities, shield, status, studio
from engine.state import EngineRuntime

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)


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
    uvicorn.run(app, host=bind_host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
