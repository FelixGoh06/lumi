"""Phase 3 tests for Virtual Camera graceful fallback and FFmpeg offline video processing."""

from __future__ import annotations

import subprocess
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from engine.config import get_ffmpeg_executable
from engine.main import create_app


@pytest.fixture()
def studio_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    data_dir = tmp_path / "studio_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("PRISM_SHIELD_DATA_DIR", str(data_dir))
    monkeypatch.setenv("PRISM_SHIELD_DISABLE_CAMERA", "1")
    return data_dir


def _has_audio_stream(ffmpeg_bin: str, video_path: Path) -> bool:
    proc = subprocess.run([ffmpeg_bin, "-i", str(video_path)], capture_output=True, text=True)
    return "Audio:" in proc.stderr


def _generate_test_video(ffmpeg_bin: str, dest: Path, with_audio: bool) -> None:
    cmd = [
        ffmpeg_bin,
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc=duration=1.2:size=320x240:rate=12",
    ]
    if with_audio:
        cmd += [
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=1.2",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-shortest",
        ]
    else:
        cmd += ["-c:v", "libx264", "-pix_fmt", "yuv420p"]
    cmd.append(str(dest))
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    assert proc.returncode == 0, f"FFmpeg failed creating fixture: {proc.stderr[-300:]}"


def test_virtual_cam_missing_driver_is_graceful(studio_env: Path) -> None:
    app = create_app(start_camera=False)
    with TestClient(app) as client:
        resp = client.post(
            "/api/studio/virtual-cam",
            json={"enabled": True, "blur_style": "pixelate", "blur_strength": 45},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert "ok" in body
        if not body["ok"]:
            assert body.get("error_code") in ("VIRTUAL_CAM_NOT_FOUND", "PYVIRTUALCAM_MISSING")
            assert body.get("install_guide")

        stop_resp = client.post("/api/studio/virtual-cam", json={"enabled": False})
        assert stop_resp.status_code == 200
        assert stop_resp.json()["enabled"] is False


def test_offline_video_processing_preserves_audio_and_handles_silent(studio_env: Path, tmp_path: Path) -> None:
    ffmpeg_bin = get_ffmpeg_executable()
    assert ffmpeg_bin is not None, "FFmpeg must be available"

    audio_input = tmp_path / "sample_with_audio.mp4"
    silent_input = tmp_path / "sample_silent.mp4"
    _generate_test_video(ffmpeg_bin, audio_input, with_audio=True)
    _generate_test_video(ffmpeg_bin, silent_input, with_audio=False)
    assert _has_audio_stream(ffmpeg_bin, audio_input) is True
    assert _has_audio_stream(ffmpeg_bin, silent_input) is False

    app = create_app(start_camera=False)
    with TestClient(app) as client:
        for path, expect_audio in ((audio_input, True), (silent_input, False)):
            with path.open("rb") as f:
                submit = client.post(
                    "/api/studio/process-video",
                    files={"file": (path.name, f, "video/mp4")},
                    data={"blur_style": "gaussian", "blur_strength": "30", "bbox_expand_ratio": "0.15"},
                )
            assert submit.status_code == 200, submit.text
            task_id = submit.json()["task_id"]

            deadline = time.monotonic() + 60.0
            final_task = None
            while time.monotonic() < deadline:
                poll = client.get(f"/api/studio/tasks/{task_id}")
                assert poll.status_code == 200
                data = poll.json()
                if data["status"] in ("completed", "failed"):
                    final_task = data
                    break
                time.sleep(0.25)

            assert final_task is not None, f"Task {task_id} timed out"
            assert final_task["status"] == "completed", final_task
            assert final_task["progress"] == 100.0
            out_path = Path(final_task["output_path"])
            assert out_path.exists() and out_path.stat().st_size > 1000
            assert _has_audio_stream(ffmpeg_bin, out_path) is expect_audio

        events = client.get("/api/audit/events", params={"event_type": "mosaic_export"}).json()
        assert events["total"] == 2
