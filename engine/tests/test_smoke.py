"""Phase 2 smoke & unit tests for Prism Shield vision engine, SQLite DB, and shield state machine."""

from __future__ import annotations

import base64
import platform
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from engine.config import AppSettings, detect_onnx_providers, get_models_dir
from engine.db import Database
from engine.main import create_app
from engine.services.shield_engine import ShieldEngine
from engine.vision.blur import apply_privacy_mask, expand_and_clip_bbox
from engine.vision.camera import AdaptiveCamera, _normalize_bgr_frame
from engine.vision.detector import FaceDetection, PersonDetection, PersonFaceDetector, is_partial_face
from engine.vision.quality import assess_face_quality, enhance_for_detection
from engine.vision.recognizer import FaceRecognizer
from engine.vision.tracker import AntiFlickerTracker, Track, TrackDetection


@pytest.fixture()
def temp_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    data_dir = tmp_path / "prism_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("PRISM_SHIELD_DATA_DIR", str(data_dir))
    monkeypatch.setenv("PRISM_SHIELD_DISABLE_CAMERA", "1")
    return data_dir


def test_darwin_x86_64_forces_cpu_provider() -> None:
    providers = detect_onnx_providers()
    if platform.system() == "Darwin" and platform.machine().lower() in ("x86_64", "amd64"):
        assert providers == ["CPUExecutionProvider"]
    else:
        assert "CPUExecutionProvider" in providers


def test_onnx_provider_respects_enable_gpu_flag() -> None:
    providers_cpu = detect_onnx_providers(enable_gpu=False)
    if platform.system() in ("Windows", "Linux"):
        assert providers_cpu == ["CPUExecutionProvider"]
    providers_gpu = detect_onnx_providers(enable_gpu=True)
    assert "CPUExecutionProvider" in providers_gpu
    if platform.system() == "Windows":
        import onnxruntime as ort

        if "DmlExecutionProvider" in ort.get_available_providers():
            assert providers_gpu[0] == "DmlExecutionProvider"


def test_sqlite_four_tables_crud_cooldown_burn_and_csv(temp_env: Path) -> None:
    db = Database(temp_env / "test.db")
    try:
        # 1. Identities CRUD + normalized 128-dim vector
        vec = np.linspace(0.1, 1.0, 128, dtype=np.float32)
        created = db.create_identity("机主测试", "owner", vec, note="primary owner")
        assert created["name"] == "机主测试"
        assert created["role_type"] == "owner"
        assert created["enabled"] is True

        meta, mat = db.get_enabled_embeddings()
        assert len(meta) == 1
        assert mat.shape == (1, 128)
        assert abs(float(np.linalg.norm(mat[0])) - 1.0) < 1e-4

        updated = db.update_identity(created["id"], role_type="trusted", enabled=False)
        assert updated is not None
        assert updated["role_type"] == "trusted"
        assert updated["enabled"] is False
        meta_after, mat_after = db.get_enabled_embeddings()
        assert len(meta_after) == 0 and mat_after.shape[0] == 0

        # 2. Recognition logs 10-second cooldown
        assert db.log_recognition(created["id"], "机主测试", "trusted", 0.85, "camera", 10.0, now_monotonic=100.0) is True
        assert db.log_recognition(created["id"], "机主测试", "trusted", 0.88, "camera", 10.0, now_monotonic=105.0) is False
        assert db.log_recognition(created["id"], "机主测试", "trusted", 0.89, "camera", 10.0, now_monotonic=111.0) is True
        assert len(db.list_recognition_logs()) == 2

        # 3. Privacy events + 24h auto-burn
        old_snap = temp_env / "alerts" / "old_alert.jpg"
        old_snap.parent.mkdir(parents=True, exist_ok=True)
        old_snap.write_bytes(b"fake-jpg-old")
        new_snap = temp_env / "alerts" / "new_alert.jpg"
        new_snap.write_bytes(b"fake-jpg-new")

        old_ts = (datetime.now(timezone.utc) - timedelta(hours=30)).isoformat()
        new_ts = datetime.now(timezone.utc).isoformat()
        db.create_privacy_event("peeking_l2", 1, "switched_to:VSCode", str(old_snap), created_at=old_ts)
        db.create_privacy_event("blacklist_alert", 2, "disguise_overlay", str(new_snap), created_at=new_ts)

        purged = db.purge_expired_snapshots(max_age_hours=24)
        assert purged == 1
        assert not old_snap.exists()
        assert new_snap.exists()

        # 4. UTF-8-SIG CSV export
        csv_bytes = db.export_events_csv()
        assert csv_bytes.startswith(b"\xef\xbb\xbf")
        csv_text = csv_bytes.decode("utf-8-sig")
        assert "peeking_l2" in csv_text
        assert "blacklist_alert" in csv_text

        # 5. Settings persistence
        s = db.update_settings({"shield_level": "L3", "debounce_frames": 4, "blur_style": "pixelate"})
        assert s.shield_level == "L3"
        assert s.debounce_frames == 4
        assert s.blur_style == "pixelate"

        assert db.delete_identity(created["id"]) is True
        assert db.get_identity(created["id"]) is None
    finally:
        db.close()


def test_delete_single_privacy_event_and_snapshot(temp_env: Path) -> None:
    db = Database(temp_env / "test_delete_event.db")
    try:
        alerts_dir = temp_env / "alerts"
        alerts_dir.mkdir(parents=True, exist_ok=True)
        snap = alerts_dir / "single_alert.jpg"
        snap.write_bytes(b"fake-jpg-single")

        ev = db.create_privacy_event("peeking_l1", 2, "edge_glow_alert", str(snap))
        eid = int(ev["event_id"])
        assert snap.exists()

        assert db.delete_privacy_event(eid) is True
        assert not snap.exists()
        assert db.delete_privacy_event(eid) is False

        items, total = db.list_privacy_events()
        assert total == 0
        assert items == []
    finally:
        db.close()


def test_models_load_and_run_inference() -> None:
    models_dir = get_models_dir()
    assert (models_dir / "face_detection_yunet.onnx").exists()
    assert (models_dir / "face_recognition_sface.onnx").exists()
    assert (models_dir / "yolo26n.onnx").exists()

    detector = PersonFaceDetector(models_dir)
    recognizer = FaceRecognizer(models_dir)
    assert detector.yolo_ready is True
    assert detector.is_ready is True
    assert recognizer.is_ready is True

    blank = np.zeros((480, 640, 3), dtype=np.uint8)
    persons = detector.detect_persons(blank)
    faces = detector.detect_faces(blank)
    assert isinstance(persons, list)
    assert isinstance(faces, list)


def test_normalize_bgr_frame_handles_windows_pixel_formats() -> None:
    assert _normalize_bgr_frame(None) is None
    assert _normalize_bgr_frame(np.empty((0, 0, 3), dtype=np.uint8)) is None

    bgr = np.zeros((120, 160, 3), dtype=np.uint8)
    out_bgr = _normalize_bgr_frame(bgr)
    assert out_bgr is not None and out_bgr.shape == (120, 160, 3) and out_bgr.dtype == np.uint8
    assert out_bgr.flags["C_CONTIGUOUS"]

    bgra = np.zeros((120, 160, 4), dtype=np.uint8)
    out_bgra = _normalize_bgr_frame(bgra)
    assert out_bgra is not None and out_bgra.shape == (120, 160, 3) and out_bgra.dtype == np.uint8

    gray = np.zeros((120, 160), dtype=np.uint8)
    out_gray = _normalize_bgr_frame(gray)
    assert out_gray is not None and out_gray.shape == (120, 160, 3) and out_gray.dtype == np.uint8

    yuy2 = np.zeros((120, 160, 2), dtype=np.uint8)
    out_yuy2 = _normalize_bgr_frame(yuy2)
    assert out_yuy2 is not None and out_yuy2.shape == (120, 160, 3) and out_yuy2.dtype == np.uint8


def test_adaptive_camera_state_machine() -> None:
    cam = AdaptiveCamera()
    assert cam.next_sleep_interval(0.0, 0, False, now_monotonic=0.0) == AdaptiveCamera.IDLE_INTERVAL
    assert cam.mode == "idle"
    assert cam.next_sleep_interval(0.05, 0, False, now_monotonic=1.0) == AdaptiveCamera.ACTIVE_INTERVAL
    assert cam.mode == "active"
    # Stay active inside 5s hold window
    assert cam.next_sleep_interval(0.0, 0, False, now_monotonic=4.0) == AdaptiveCamera.ACTIVE_INTERVAL
    # Drop back to idle after 5s quiet
    assert cam.next_sleep_interval(0.0, 0, False, now_monotonic=6.5) == AdaptiveCamera.IDLE_INTERVAL
    assert cam.mode == "idle"


def test_anti_flicker_tracker_5_frame_buffer() -> None:
    tracker = AntiFlickerTracker(max_lost_frames=5)
    det = TrackDetection(bbox=(100, 100, 200, 200), identity_id=None, name="陌生人", role_type="stranger", similarity=0.0)
    tracks = tracker.update([det])
    assert len(tracks) == 1
    tid = tracks[0].track_id

    for expected_lost in range(1, 6):
        tracks = tracker.update([])
        assert len(tracks) == 1
        assert tracks[0].track_id == tid
        assert tracks[0].lost_frames == expected_lost

    # Drops only after exceeding 5 lost frames
    assert tracker.update([]) == []


def test_blur_styles_and_expand() -> None:
    frame = np.full((300, 300, 3), 128, dtype=np.uint8)
    ex = expand_and_clip_bbox((100, 100, 200, 200), frame.shape, expand_ratio=0.15)
    assert ex == (85, 85, 215, 215)

    for style in ("gaussian", "pixelate", "emoji"):
        canvas = np.random.randint(0, 255, (300, 300, 3), dtype=np.uint8)
        before = canvas.copy()
        apply_privacy_mask(canvas, (80, 80, 200, 200), style=style, strength=40, expand_ratio=0.15)
        assert not np.array_equal(before, canvas)


def test_shield_engine_debounce_distance_blacklist_and_anti_comeback(temp_env: Path) -> None:
    db = Database(temp_env / "shield.db")
    try:
        engine = ShieldEngine(db)
        settings = AppSettings(
            shield_enabled=True,
            shield_level="L2",
            min_area_ratio=0.025,
            peeking_dwell_seconds=0.9,
            owner_seat_guard=True,
            anti_comeback=True,
        )
        frame_shape = (480, 640, 3)  # area = 307200
        dummy_frame = np.zeros(frame_shape, dtype=np.uint8)

        # Far-away tiny stranger (< 2.5% area) must be ignored
        far_stranger = Track(track_id=1, bbox=(10, 10, 40, 40), identity_id=None, name="陌生人", role_type="stranger", similarity=0.0)
        for t in range(5):
            d = engine.evaluate(dummy_frame, frame_shape, [far_stranger], [], settings, now_monotonic=float(t))
            assert d.trigger_event is None
            assert d.shield_state == "safe"

        # Close stationary stranger facing screen builds leaky-bucket score over ~0.9s
        close_stranger = Track(track_id=2, bbox=(100, 100, 300, 300), identity_id=None, name="陌生人", role_type="stranger", similarity=0.0, yaw_ratio=0.1)
        triggered = None
        saw_warning = False
        for step in range(12):
            d = engine.evaluate(dummy_frame, frame_shape, [close_stranger], [], settings, now_monotonic=10.0 + step * 0.1)
            if d.shield_state == "warning":
                saw_warning = True
            if d.trigger_event is not None:
                triggered = d
                break
        assert saw_warning is True
        assert triggered is not None
        assert triggered.trigger_event["level"] == "L2"
        assert engine.shield_locked is True

        # State lock prevents repeated triggers
        d4 = engine.evaluate(dummy_frame, frame_shape, [close_stranger], [], settings, now_monotonic=11.5)
        assert d4.trigger_event is None

        # Anti-comeback: 3s clear emits area_clear, but shield_locked stays True!
        c1 = engine.evaluate(dummy_frame, frame_shape, [], [], settings, now_monotonic=20.0)
        assert c1.area_clear_event is None and engine.shield_locked is True
        c2 = engine.evaluate(dummy_frame, frame_shape, [], [], settings, now_monotonic=23.2)
        assert c2.area_clear_event is not None
        assert c2.area_clear_event["type"] == "area_clear"
        assert engine.shield_locked is True

        # Manual resume unlocks
        engine.reset_lock()
        assert engine.shield_locked is False

        # Blacklist 1-frame immediate fast-path bypassing dwell & L1
        l1_settings = AppSettings(shield_enabled=True, shield_level="L1", peeking_dwell_seconds=0.9, min_area_ratio=0.025)
        boss = Track(track_id=3, bbox=(120, 100, 260, 240), identity_id=99, name="Boss", role_type="blacklist", similarity=0.81)
        db_evt = engine.evaluate(dummy_frame, frame_shape, [boss], [], l1_settings, now_monotonic=40.0)
        assert db_evt.trigger_event is not None
        assert db_evt.trigger_event["reason"] == "blacklist_detected"
        assert db_evt.trigger_event["level"] == "L2"  # escalated past L1
    finally:
        db.close()


def test_fastapi_endpoints_smoke(temp_env: Path) -> None:
    app = create_app(start_camera=False)
    with TestClient(app) as client:
        r = client.get("/api/health")
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "ok"
        if platform.system() == "Darwin" and platform.machine().lower() in ("x86_64", "amd64"):
            assert body["provider"] in ("CoreMLExecutionProvider", "CPUExecutionProvider")
            assert "CPUExecutionProvider" in body["providers"]

        # Settings roundtrip
        rs = client.get("/api/settings")
        assert rs.status_code == 200
        rp = client.patch("/api/settings", json={"shield_level": "L3", "target_app": "Safari"})
        assert rp.status_code == 200
        assert rp.json()["shield_level"] == "L3"
        assert rp.json()["target_app"] == "Safari"

        # Manual resume
        rr = client.post("/api/shield/resume")
        assert rr.status_code == 200
        assert rr.json()["shield_locked"] is False

        # Identity enroll rejects image with no face cleanly (422)
        blank = np.zeros((240, 240, 3), dtype=np.uint8)
        _, jpg = cv2.imencode(".jpg", blank)
        b64 = base64.b64encode(jpg.tobytes()).decode("ascii")
        re_resp = client.post(
            "/api/identities/enroll",
            json={"name": "Empty", "role_type": "owner", "frames_base64": [b64]},
        )
        assert re_resp.status_code == 422

        # Audit CSV export returns UTF-8-SIG
        rc = client.get("/api/audit/export-csv")
        assert rc.status_code == 200
        assert rc.content.startswith(b"\xef\xbb\xbf")

        # WebSocket telemetry
        with client.websocket_connect("/ws/events") as ws:
            msg = ws.receive_json()
            assert msg["type"] == "telemetry"
            assert "fps" in msg and "shield_state" in msg


def test_is_partial_face_detection() -> None:
    frame_shape = (480, 640, 3)
    full_lm = np.array([[280, 200], [340, 200], [310, 240], [285, 280], [335, 280]], dtype=np.float32)
    full_face = FaceDetection(bbox=(250, 140, 370, 310), confidence=0.9, landmarks=full_lm, raw_row=np.zeros(15, dtype=np.float32))
    assert is_partial_face(full_face, frame_shape) is False

    # Bottom-edge clipped half-face
    clipped_lm = np.array([[280, 410], [340, 410], [310, 450], [285, 476], [335, 476]], dtype=np.float32)
    clipped_face = FaceDetection(bbox=(250, 360, 370, 478), confidence=0.8, landmarks=clipped_lm, raw_row=np.zeros(15, dtype=np.float32))
    assert is_partial_face(clipped_face, frame_shape) is True

    # Compressed aspect ratio (bh/bw < 0.75)
    squashed_face = FaceDetection(bbox=(250, 200, 410, 290), confidence=0.8, landmarks=full_lm, raw_row=np.zeros(15, dtype=np.float32))
    assert is_partial_face(squashed_face, frame_shape) is True


def test_tracker_partial_face_continuity_and_hysteresis() -> None:
    tracker = AntiFlickerTracker(max_lost_frames=5)
    owner_det = TrackDetection(
        bbox=(200, 180, 360, 360),
        identity_id=1,
        name="机主",
        role_type="owner",
        similarity=0.72,
        is_partial=False,
    )
    tracks = tracker.update([owner_det], maintain_threshold=0.26, now_monotonic=10.0)
    assert len(tracks) == 1 and tracks[0].role_type == "owner"

    # Leaning down: clipped half-face overlapping owner -> MUST stay owner (held)
    partial_owner = TrackDetection(
        bbox=(200, 280, 360, 476),
        identity_id=None,
        name="陌生人",
        role_type="stranger",
        similarity=0.12,
        is_partial=True,
    )
    tracks = tracker.update([partial_owner], maintain_threshold=0.26, now_monotonic=10.2)
    assert len(tracks) == 1
    assert tracks[0].role_type == "owner"
    assert tracks[0].identity_held is True

    # Distinct nearby full-face stranger MUST immediately be classified as stranger
    distinct_stranger = TrackDetection(
        bbox=(450, 160, 560, 300),
        identity_id=None,
        name="陌生人",
        role_type="stranger",
        similarity=0.10,
        is_partial=False,
    )
    tracks = tracker.update([partial_owner, distinct_stranger], maintain_threshold=0.26, now_monotonic=10.4)
    roles = sorted(t.role_type for t in tracks)
    assert roles == ["owner", "stranger"]

    # Full-face replacement on owner track demotes after 4 consecutive low-sim frames
    replacement = TrackDetection(
        bbox=(200, 280, 360, 476),
        identity_id=None,
        name="陌生人",
        role_type="stranger",
        similarity=0.10,
        is_partial=False,
    )
    for frame_i in range(3):
        tracks = tracker.update([replacement], maintain_threshold=0.26, now_monotonic=11.0 + frame_i * 0.1)
        assert tracks[0].role_type == "owner"
    tracks = tracker.update([replacement], maintain_threshold=0.26, now_monotonic=11.4)
    assert tracks[0].role_type == "stranger"

    # Test spatial memory respawn: fresh tracker sees owner, loses track, then partial face appears below
    tracker2 = AntiFlickerTracker(max_lost_frames=5)
    tracker2.update([owner_det], maintain_threshold=0.26, now_monotonic=20.0)
    for i in range(6):
        tracker2.update([], maintain_threshold=0.26, now_monotonic=20.1 + i * 0.1)
    assert tracker2.tracks == []
    respawned = tracker2.update([partial_owner], maintain_threshold=0.26, now_monotonic=21.0)
    assert len(respawned) == 1
    assert respawned[0].role_type == "owner"
    assert respawned[0].identity_held is True


def test_shield_engine_owner_body_hold_vs_second_person(temp_env: Path) -> None:
    db = Database(temp_env / "body_hold.db")
    try:
        engine = ShieldEngine(db)
        settings = AppSettings(
            shield_enabled=True,
            shield_level="L2",
            min_area_ratio=0.025,
            peeking_dwell_seconds=0.9,
            owner_seat_guard=True,
        )
        frame_shape = (480, 640, 3)
        dummy_frame = np.zeros(frame_shape, dtype=np.uint8)

        owner_face = Track(track_id=1, bbox=(220, 180, 380, 360), identity_id=1, name="机主", role_type="owner", similarity=0.70)
        owner_body = PersonDetection(bbox=(120, 150, 500, 478), confidence=0.85)

        # Frame 1: owner face + body -> seat anchored, zero unmatched_persons, safe
        d0 = engine.evaluate(dummy_frame, frame_shape, [owner_face], [owner_body], settings, now_monotonic=10.0)
        assert d0.shield_state == "safe"
        assert d0.owner_seated is True
        assert d0.unmatched_persons == []

        # Owner looks down / half-head for 30 full seconds (no 6s timeout!) -> 0 threat, NO false trigger
        for i in range(60):
            t = 10.5 + i * 0.5
            d_duck = engine.evaluate(dummy_frame, frame_shape, [], [owner_body], settings, now_monotonic=t)
            assert d_duck.shield_state == "safe"
            assert d_duck.trigger_event is None
            assert d_duck.unmatched_persons == []
            assert d_duck.threat_score == 0.0

        # Second person peeking & lingering behind owner -> triggers after dwell (~1.05s)
        peeker_body = PersonDetection(bbox=(480, 120, 630, 460), confidence=0.82)
        dt = None
        for i in range(10):
            d = engine.evaluate(dummy_frame, frame_shape, [owner_face], [owner_body, peeker_body], settings, now_monotonic=45.0 + i * 0.2)
            assert len(d.unmatched_persons) == 1
            if d.trigger_event is not None:
                dt = d
                break
        assert dt is not None
        assert dt.shield_state == "triggered"
    finally:
        db.close()


def test_passerby_horizontal_walk_ignored_and_owner_leave_detected(temp_env: Path) -> None:
    db = Database(temp_env / "intent.db")
    try:
        engine = ShieldEngine(db)
        settings = AppSettings(
            shield_enabled=True,
            shield_level="L2",
            min_area_ratio=0.025,
            peeking_dwell_seconds=0.9,
            owner_seat_guard=True,
        )
        frame_shape = (480, 640, 3)
        dummy_frame = np.zeros(frame_shape, dtype=np.uint8)

        # Anchor owner first
        owner_face = Track(track_id=1, bbox=(220, 180, 380, 360), identity_id=1, name="机主", role_type="owner", similarity=0.75)
        engine.evaluate(dummy_frame, frame_shape, [owner_face], [], settings, now_monotonic=1.0)

        # Passerby walking quickly left-to-right across background (side profile)
        passer_tracker = AntiFlickerTracker(max_lost_frames=5)
        for i in range(8):
            t = 2.0 + i * 0.1
            x1 = 40 + i * 45  # ~0.7 screen widths / sec
            det = TrackDetection(
                bbox=(x1, 120, x1 + 110, 260),
                identity_id=None,
                name="陌生人",
                role_type="stranger",
                similarity=0.12,
                yaw_ratio=0.52,
            )
            p_tracks = passer_tracker.update([det], now_monotonic=t, frame_shape=frame_shape)
            d = engine.evaluate(dummy_frame, frame_shape, [owner_face, *p_tracks], [], settings, now_monotonic=t)
            assert d.trigger_event is None
            assert d.threat_score == 0.0
            assert p_tracks[0].intent_label == "passing"

        # Single partial half-face while owner is seated stays exempt
        half_owner = Track(
            track_id=9,
            bbox=(220, 300, 380, 476),
            identity_id=None,
            name="陌生人",
            role_type="stranger",
            similarity=0.15,
            is_partial=True,
            is_low_quality=True,
        )
        d_half = engine.evaluate(dummy_frame, frame_shape, [half_owner], [], settings, now_monotonic=4.0)
        assert d_half.threat_score == 0.0
        assert half_owner.intent_label == "owner_seated"

        # Owner leaves desk completely for 5 seconds => anchor released
        engine.evaluate(dummy_frame, frame_shape, [], [], settings, now_monotonic=5.0)
        d_gone = engine.evaluate(dummy_frame, frame_shape, [], [], settings, now_monotonic=10.0)
        assert d_gone.owner_seated is False

        # Full-face stranger sits down and faces screen => triggers!
        stranger_face = Track(
            track_id=20,
            bbox=(210, 170, 390, 370),
            identity_id=None,
            name="陌生人",
            role_type="stranger",
            similarity=0.11,
            is_partial=False,
            is_low_quality=False,
            yaw_ratio=0.08,
        )
        d_trig = None
        for i in range(8):
            d = engine.evaluate(dummy_frame, frame_shape, [stranger_face], [], settings, now_monotonic=11.0 + i * 0.2)
            if d.trigger_event is not None:
                d_trig = d
                break
        assert d_trig is not None
        assert d_trig.shield_state == "triggered"
    finally:
        db.close()


def test_corner_half_exposed_peeker_detected_alongside_owner(temp_env: Path) -> None:
    db = Database(temp_env / "corner_peeker.db")
    try:
        engine = ShieldEngine(db)
        settings = AppSettings(
            shield_enabled=True,
            shield_level="L2",
            min_area_ratio=0.025,
            peeking_dwell_seconds=0.9,
            owner_seat_guard=True,
        )
        frame_shape = (344, 457, 3)  # same aspect/size as real webcam crop
        dummy_frame = np.zeros(frame_shape, dtype=np.uint8)

        owner_face = Track(
            track_id=1,
            bbox=(221, 152, 354, 337),
            identity_id=1,
            name="机主",
            role_type="owner",
            similarity=0.70,
        )
        corner_peeker = Track(
            track_id=2,
            bbox=(0, 282, 37, 344),  # ~1.46% area, bottom-left corner partial face
            identity_id=None,
            name="陌生人",
            role_type="stranger",
            similarity=0.14,
            is_partial=True,
            yaw_ratio=0.13,
        )

        # Corner half-exposed face alongside seated owner MUST build threat and trigger
        triggered = None
        for i in range(8):
            d = engine.evaluate(dummy_frame, frame_shape, [owner_face, corner_peeker], [], settings, now_monotonic=1.0 + i * 0.2)
            assert corner_peeker.intent_label in ("watching", "peeking")
            if d.trigger_event is not None:
                triggered = d
                break
        assert triggered is not None
        assert triggered.shield_state == "triggered"
    finally:
        db.close()


def test_quality_gate_and_backlight_enhancement() -> None:
    # Dark frame triggers CLAHE enhancement and returns same shape
    dark = np.full((240, 320, 3), 35, dtype=np.uint8)
    enh = enhance_for_detection(dark)
    assert enh.shape == dark.shape
    assert float(np.mean(enh)) >= float(np.mean(dark))

    # Bright well-lit frame passes through untouched
    bright = np.full((240, 320, 3), 140, dtype=np.uint8)
    assert enhance_for_detection(bright) is bright

    # Sharp frontal face vs blurred & extreme yaw
    sharp_frame = np.full((480, 640, 3), 130, dtype=np.uint8)
    cv2.rectangle(sharp_frame, (260, 160), (360, 290), (220, 220, 220), 2)
    cv2.circle(sharp_frame, (290, 210), 6, (40, 40, 40), -1)
    cv2.circle(sharp_frame, (330, 210), 6, (40, 40, 40), -1)
    cv2.line(sharp_frame, (285, 255), (335, 255), (30, 30, 30), 2)

    frontal_lm = np.array([[290, 210], [330, 210], [310, 235], [292, 260], [328, 260]], dtype=np.float32)
    frontal_face = FaceDetection(bbox=(250, 150, 370, 300), confidence=0.9, landmarks=frontal_lm, raw_row=np.zeros(15, dtype=np.float32))
    q_sharp = assess_face_quality(sharp_frame, frontal_face)
    assert q_sharp.is_blurry is False
    assert q_sharp.is_extreme_pose is False

    blurry_frame = np.full((480, 640, 3), 128, dtype=np.uint8)
    q_blur = assess_face_quality(blurry_frame, frontal_face)
    assert q_blur.is_blurry is True
    assert q_blur.is_low_quality is True

    yaw_lm = np.array([[290, 210], [330, 210], [350, 235], [292, 260], [328, 260]], dtype=np.float32)
    yaw_face = FaceDetection(bbox=(250, 150, 370, 300), confidence=0.9, landmarks=yaw_lm, raw_row=np.zeros(15, dtype=np.float32))
    q_yaw = assess_face_quality(sharp_frame, yaw_face)
    assert q_yaw.is_extreme_pose is True
    assert q_yaw.signed_yaw > 0.5


def test_purge_low_quality_migrated_templates(temp_env: Path) -> None:
    db = Database(temp_env / "purge_tpl.db")
    try:
        # Legacy 128D identity gets a poisoned low-quality 512D template attached
        v128 = np.zeros(128, dtype=np.float32)
        v128[0] = 1.0
        ident = db.create_identity("Legacy", "owner", v128)
        v512_bad = np.zeros(512, dtype=np.float32)
        v512_bad[0] = 1.0
        db.add_identity_templates(ident["id"], [v512_bad], [0.265])
        assert db.get_identity_template_count(ident["id"], 512) == 1

        removed = db.purge_low_quality_migrated_templates(min_quality=0.35)
        assert removed == 1
        assert db.get_identity_template_count(ident["id"], 512) == 0
    finally:
        db.close()


def test_multi_template_gallery_and_dim_isolation(temp_env: Path) -> None:
    db = Database(temp_env / "multi_tpl.db")
    try:
        # Create a 512D identity with 2 orthogonal templates
        v1 = np.zeros(512, dtype=np.float32)
        v1[0] = 1.0
        v2 = np.zeros(512, dtype=np.float32)
        v2[1] = 1.0
        created = db.create_identity("多角度机主", "owner", v1, embeddings=[v1, v2], qualities=[0.9, 0.8])
        assert created["embedding_dim"] == 512
        assert created["template_count"] == 2

        # Add a legacy 128D identity (must stay isolated from 512D query)
        v_legacy = np.zeros(128, dtype=np.float32)
        v_legacy[0] = 1.0
        legacy = db.create_identity("旧版成员", "trusted", v_legacy)
        assert legacy["embedding_dim"] == 128

        meta_512, mat_512 = db.get_enabled_embeddings(expected_dim=512)
        assert mat_512.shape == (2, 512)
        assert all(m["id"] == created["id"] for m in meta_512)

        # Query matching template #2 gives cosine similarity 1.0 (not diluted by averaging)
        recognizer = FaceRecognizer(get_models_dir())
        if recognizer.embedding_dim == 512:
            m = recognizer.match_embedding(v2, db, threshold=0.40)
            assert m.identity_id == created["id"]
            assert m.similarity > 0.99

        meta_128, mat_128 = db.get_enabled_embeddings(expected_dim=128)
        assert mat_128.shape == (1, 128)
        assert meta_128[0]["id"] == legacy["id"]
    finally:
        db.close()


def test_windows_noconsole_stdio_and_uvicorn_config(
    temp_env: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import logging
    import sys
    import uvicorn
    import engine.main as engine_main

    root_logger = logging.getLogger()
    orig_handlers = list(root_logger.handlers)
    monkeypatch.setattr(sys, "stdout", None)
    monkeypatch.setattr(sys, "stderr", None)
    log_path = engine_main._ensure_stdio_streams()
    try:
        assert sys.stdout is not None and callable(getattr(sys.stdout, "isatty", None))
        assert sys.stderr is not None and callable(getattr(sys.stderr, "isatty", None))
        if log_path is not None:
            assert log_path.name == "lumi-engine.log"
        engine_main._configure_logging(log_path)
        cfg = uvicorn.Config(
            create_app(start_camera=False),
            host="127.0.0.1",
            port=18080,
            log_level="info",
            log_config=None,
            use_colors=False,
        )
        cfg.configure_logging()
    finally:
        for h in list(root_logger.handlers):
            if h not in orig_handlers:
                root_logger.removeHandler(h)
                h.close()
        root_logger.handlers = orig_handlers
        handle = engine_main._STDIO_LOG_HANDLE
        engine_main._STDIO_LOG_HANDLE = None
        if handle is not None and not handle.closed:
            handle.close()


def test_arcface_512d_extraction_and_tta() -> None:
    models_dir = get_models_dir()
    arcface_path = models_dir / "arcface_w600k_r50.onnx"
    if not arcface_path.exists():
        pytest.skip("arcface_w600k_r50.onnx not downloaded yet")

    recognizer = FaceRecognizer(models_dir)
    assert recognizer.model_name == "arcface_w600k_r50"
    assert recognizer.embedding_dim == 512

    rng = np.random.default_rng(42)
    img = rng.integers(0, 255, (480, 640, 3), dtype=np.uint8)
    lm = np.array([[280, 200], [340, 200], [310, 240], [285, 280], [335, 280]], dtype=np.float32)
    face = FaceDetection(bbox=(250, 140, 370, 310), confidence=0.95, landmarks=lm, raw_row=np.zeros(15, dtype=np.float32))

    v_single = recognizer.extract_embedding(img, face, use_tta=False)
    v_tta = recognizer.extract_embedding(img, face, use_tta=True)
    assert v_single.shape == (512,)
    assert v_tta.shape == (512,)
    assert abs(float(np.linalg.norm(v_single)) - 1.0) < 1e-4
    assert abs(float(np.linalg.norm(v_tta)) - 1.0) < 1e-4


def test_directional_radar_left_right_both(temp_env: Path) -> None:
    db = Database(temp_env / "radar.db")
    try:
        engine = ShieldEngine(db)
        settings = AppSettings(shield_enabled=True, shield_level="L1", peeking_dwell_seconds=0.3, min_area_ratio=0.01)
        shape = (480, 640, 3)

        left_stranger = Track(
            track_id=1,
            bbox=(40, 120, 140, 240),  # cx = 90/640 = 0.14
            identity_id=None,
            name="陌生人",
            role_type="stranger",
            similarity=0.0,
            yaw_ratio=0.1,
        )
        d_left = engine.evaluate(None, shape, [left_stranger], [], settings, now_monotonic=1.0)
        assert d_left.threat_direction == "left"

        engine.reset_lock()
        right_stranger = Track(
            track_id=2,
            bbox=(500, 120, 600, 240),  # cx = 550/640 = 0.86
            identity_id=None,
            name="陌生人",
            role_type="stranger",
            similarity=0.0,
            yaw_ratio=0.1,
        )
        d_right = engine.evaluate(None, shape, [right_stranger], [], settings, now_monotonic=2.0)
        assert d_right.threat_direction == "right"

        engine.reset_lock()
        d_both = engine.evaluate(None, shape, [left_stranger, right_stranger], [], settings, now_monotonic=3.0)
        assert d_both.threat_direction == "both"
    finally:
        db.close()


def test_away_auto_lock_triggers_after_15s_empty(temp_env: Path) -> None:
    db = Database(temp_env / "away.db")
    try:
        engine = ShieldEngine(db)
        settings = AppSettings(shield_enabled=True, away_auto_lock=True, away_lock_seconds=15.0)
        shape = (480, 640, 3)

        owner_track = Track(
            track_id=10,
            bbox=(220, 120, 420, 320),
            identity_id=1,
            name="Me",
            role_type="owner",
            similarity=0.9,
        )
        d0 = engine.evaluate(None, shape, [owner_track], [], settings, now_monotonic=10.0)
        assert d0.away_lock_event is None

        # Empty scene starts counting
        d1 = engine.evaluate(None, shape, [], [], settings, now_monotonic=11.0)
        assert d1.away_lock_event is None

        # 14s empty -> not yet
        d2 = engine.evaluate(None, shape, [], [], settings, now_monotonic=25.0)
        assert d2.away_lock_event is None

        # 15s empty -> triggers once
        d3 = engine.evaluate(None, shape, [], [], settings, now_monotonic=26.1)
        assert d3.away_lock_event is not None
        assert d3.away_lock_event["type"] == "away_lock"
        assert d3.away_lock_event["away_seconds"] == 15

        # Does not fire repeatedly while still away
        d4 = engine.evaluate(None, shape, [], [], settings, now_monotonic=30.0)
        assert d4.away_lock_event is None

        # Event persisted in audit log
        events, total = db.list_privacy_events(limit=10)
        assert total == 1
        assert events[0]["action_taken"] == "away_auto_lock"
    finally:
        db.close()


def test_weekly_audit_summary_endpoint(temp_env: Path) -> None:
    app = create_app(start_camera=False)
    with TestClient(app) as client:
        db = app.state.runtime.db
        db.create_privacy_event("peeking_l2", stranger_count=1, action_taken="switched_to:Code")
        db.create_privacy_event("mosaic_export", stranger_count=4, action_taken="exported:demo.mp4 (gaussian)")

        resp = client.get("/api/audit/weekly-summary?days=7")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) == 7
        today = data[-1]
        assert today["label"] == "今天"
        assert today["peeking_count"] >= 1
        assert today["masked_count"] >= 4


def test_websocket_stays_open_and_receives_shield_trigger(temp_env: Path) -> None:
    import threading
    import time

    app = create_app(start_camera=False)
    with TestClient(app) as client:
        rt = app.state.runtime
        with client.websocket_connect("/ws/events") as ws:
            initial = ws.receive_json()
            assert initial["type"] == "telemetry"

            # Verify client responds to ping cleanly without dropping
            ws.send_text("ping")
            pong = ws.receive_json()
            assert pong["type"] == "telemetry"

            # Push a shield_trigger from a background thread (mirrors _vision_loop)
            def _push() -> None:
                time.sleep(0.05)
                rt.ws_hub.broadcast_from_thread(
                    {
                        "type": "shield_trigger",
                        "level": "L2",
                        "reason": "stranger_detected",
                        "direction": "right",
                        "stranger_count": 1,
                        "action_taken": "switched_to:Code",
                        "snapshot_path": None,
                        "snapshot_url": None,
                        "timestamp": "2026-12-21T10:50:00+08:00",
                    }
                )

            t = threading.Thread(target=_push)
            t.start()
            got_trigger = False
            for _ in range(5):
                msg = ws.receive_json()
                if msg.get("type") == "shield_trigger":
                    assert msg["level"] == "L2"
                    assert msg["direction"] == "right"
                    got_trigger = True
                    break
            t.join(timeout=2.0)
            assert got_trigger


def test_shield_rearms_after_area_clear_and_settings_change(temp_env: Path) -> None:
    db = Database(temp_env / "rearm.db")
    try:
        engine = ShieldEngine(db)
        shape = (480, 640, 3)
        stranger = Track(
            track_id=1,
            bbox=(100, 100, 300, 300),
            identity_id=None,
            name="陌生人",
            role_type="stranger",
            similarity=0.0,
            yaw_ratio=0.1,
        )

        # 1. With anti_comeback=True: first L2 trigger -> 3s clear keeps lock -> returns -> RE-TRIGGERS!
        s_anti = AppSettings(
            shield_enabled=True,
            shield_level="L2",
            anti_comeback=True,
            peeking_dwell_seconds=0.5,
            min_area_ratio=0.025,
        )
        t1 = None
        for i in range(12):
            d = engine.evaluate(None, shape, [stranger], [], s_anti, now_monotonic=1.0 + i * 0.1)
            if d.trigger_event is not None:
                t1 = d.trigger_event
                break
        assert t1 is not None and t1["level"] == "L2"
        assert engine.shield_locked is True

        # Leave for 3.2s -> area_clear fires, shield_locked remains True, but re-armed
        engine.evaluate(None, shape, [], [], s_anti, now_monotonic=5.0)
        cleared = engine.evaluate(None, shape, [], [], s_anti, now_monotonic=8.2)
        assert cleared.area_clear_event is not None
        assert cleared.area_clear_event["shield_locked"] is True
        assert engine.shield_locked is True

        # Stranger returns WITHOUT manual resume -> MUST trigger L2 again!
        t2 = None
        for i in range(12):
            d = engine.evaluate(None, shape, [stranger], [], s_anti, now_monotonic=9.0 + i * 0.1)
            if d.trigger_event is not None:
                t2 = d.trigger_event
                break
        assert t2 is not None and t2["level"] == "L2"

        # 2. With anti_comeback=False: 3s clear unlocks shield_locked=False automatically
        s_auto = AppSettings(
            shield_enabled=True,
            shield_level="L2",
            anti_comeback=False,
            peeking_dwell_seconds=0.5,
            min_area_ratio=0.025,
        )
        engine.evaluate(None, shape, [], [], s_auto, now_monotonic=15.0)
        cleared_auto = engine.evaluate(None, shape, [], [], s_auto, now_monotonic=18.2)
        assert cleared_auto.area_clear_event is not None
        assert cleared_auto.area_clear_event["shield_locked"] is False
        assert engine.shield_locked is False
    finally:
        db.close()

    # 3. PATCH /api/settings resets shield_locked when core shield settings change
    app = create_app(start_camera=False)
    with TestClient(app) as client:
        rt = app.state.runtime
        rt.shield_engine.shield_locked = True
        r = client.patch("/api/settings", json={"target_app": "Terminal"})
        assert r.status_code == 200
        assert rt.shield_engine.shield_locked is False

        rt.shield_engine.shield_locked = True
        r2 = client.patch("/api/settings", json={"shield_level": "L2"})
        assert r2.status_code == 200
        assert rt.shield_engine.shield_locked is False


def test_head_top_name_tag_overlay_and_scope_settings(temp_env: Path) -> None:
    from engine.services.shield_engine import ShieldDecision
    from engine.vision.overlay import draw_shield_overlays

    # 1. Verify PATCH /api/settings persists show_name_tags & name_tag_scope
    app = create_app(start_camera=False)
    with TestClient(app) as client:
        for scope in ("all", "listed", "whitelist", "blacklist"):
            r = client.patch("/api/settings", json={"show_name_tags": True, "name_tag_scope": scope})
            assert r.status_code == 200
            body = r.json()
            assert body["show_name_tags"] is True
            assert body["name_tag_scope"] == scope
        r_off = client.patch("/api/settings", json={"show_name_tags": False})
        assert r_off.status_code == 200
        assert r_off.json()["show_name_tags"] is False

    # 2. Verify CJK rendering and scope filtering across owner / trusted / blacklist / stranger
    owner = Track(track_id=1, bbox=(60, 140, 180, 280), identity_id=1, name="小宇", role_type="owner", similarity=0.82)
    trusted = Track(track_id=2, bbox=(220, 140, 340, 280), identity_id=2, name="小明", role_type="trusted", similarity=0.74)
    black = Track(track_id=3, bbox=(380, 140, 500, 280), identity_id=3, name="王经理", role_type="blacklist", similarity=0.79)
    stranger = Track(track_id=4, bbox=(540, 140, 660, 280), identity_id=None, name="陌生人", role_type="stranger", similarity=0.12)
    stranger.intent_label = "watching"
    tracks = [owner, trusted, black, stranger]
    decision = ShieldDecision(shield_state="warning", threat_score=65.0, owner_seated=True, seated_owner_name="小宇")

    def head_band_has_pixels(img: np.ndarray, bbox: tuple[int, int, int, int]) -> bool:
        x1, y1, x2, _ = bbox
        # Pill bottom sits at y1 - 8; exclude thickness=3 corner bracket anti-aliasing around y1
        roi = img[max(0, y1 - 44) : max(0, y1 - 8), x1:x2]
        return bool(np.any(roi > 0))

    def render(show: bool, scope: str) -> np.ndarray:
        canvas = np.zeros((480, 720, 3), dtype=np.uint8)
        s = AppSettings(show_name_tags=show, name_tag_scope=scope)  # type: ignore[arg-type]
        draw_shield_overlays(canvas, tracks, decision, s)
        return canvas

    off_img = render(False, "all")
    for tr in tracks:
        assert not head_band_has_pixels(off_img, tr.bbox)

    all_img = render(True, "all")
    for tr in tracks:
        assert head_band_has_pixels(all_img, tr.bbox)

    listed_img = render(True, "listed")
    assert head_band_has_pixels(listed_img, owner.bbox)
    assert head_band_has_pixels(listed_img, trusted.bbox)
    assert head_band_has_pixels(listed_img, black.bbox)
    assert not head_band_has_pixels(listed_img, stranger.bbox)

    wl_img = render(True, "whitelist")
    assert head_band_has_pixels(wl_img, owner.bbox)
    assert head_band_has_pixels(wl_img, trusted.bbox)
    assert not head_band_has_pixels(wl_img, black.bbox)
    assert not head_band_has_pixels(wl_img, stranger.bbox)

    bl_img = render(True, "blacklist")
    assert not head_band_has_pixels(bl_img, owner.bbox)
    assert not head_band_has_pixels(bl_img, trusted.bbox)
    assert head_band_has_pixels(bl_img, black.bbox)
    assert not head_band_has_pixels(bl_img, stranger.bbox)

    # 3. Verify ShieldEngine keeps seated_owner_name during single-person slouch guard fallback
    db = Database(temp_env / "owner_name.db")
    try:
        se = ShieldEngine(db)
        settings = AppSettings(shield_enabled=True, owner_seat_guard=True)
        shape = (480, 640, 3)
        d_seat = se.evaluate(None, shape, [owner], [], settings, now_monotonic=1.0)
        assert d_seat.owner_seated is True
        assert d_seat.seated_owner_name == "小宇"

        half_face = Track(
            track_id=9,
            bbox=(60, 260, 180, 420),
            identity_id=None,
            name="陌生人",
            role_type="stranger",
            similarity=0.10,
            is_partial=True,
            is_low_quality=True,
        )
        d_slouch = se.evaluate(None, shape, [half_face], [], settings, now_monotonic=2.0)
        assert d_slouch.seated_owner_name == "小宇"
        assert half_face.intent_label == "owner_seated"

        # After owner leaves (>= 4.5s empty), seated_owner_name clears
        se.evaluate(None, shape, [], [], settings, now_monotonic=3.0)
        d_left = se.evaluate(None, shape, [], [], settings, now_monotonic=8.0)
        assert d_left.owner_seated is False
        assert d_left.seated_owner_name == ""
    finally:
        db.close()


def test_ignore_back_of_head_and_static_neighbor_seat(temp_env: Path) -> None:
    # 1. PATCH /api/settings persists ignore_back_of_head
    app = create_app(start_camera=False)
    with TestClient(app) as client:
        r_false = client.patch("/api/settings", json={"ignore_back_of_head": False})
        assert r_false.status_code == 200
        assert r_false.json()["ignore_back_of_head"] is False
        r_true = client.patch("/api/settings", json={"ignore_back_of_head": True})
        assert r_true.status_code == 200
        assert r_true.json()["ignore_back_of_head"] is True

    db = Database(temp_env / "back_of_head.db")
    try:
        se = ShieldEngine(db)
        shape = (480, 640, 3)
        owner = Track(track_id=1, bbox=(220, 140, 420, 340), identity_id=1, name="小宇", role_type="owner", similarity=0.80)
        owner_body = PersonDetection(bbox=(160, 120, 480, 478), confidence=0.88)
        # Stationary faceless neighbor sitting in bottom-left corner (~4.5% area)
        neighbor_back = PersonDetection(bbox=(0, 310, 82, 478), confidence=0.82)

        s_ignore = AppSettings(
            shield_enabled=True,
            shield_level="L2",
            min_area_ratio=0.025,
            peeking_dwell_seconds=0.9,
            owner_seat_guard=True,
            ignore_back_of_head=True,
        )

        # Hold stationary faceless back-of-head for 6 seconds -> zero alerts, classified as background
        for i in range(13):
            d = se.evaluate(
                None,
                shape,
                [owner],
                [owner_body, neighbor_back],
                s_ignore,
                now_monotonic=1.0 + i * 0.5,
            )
            assert d.unmatched_persons == []
            assert len(d.background_persons) == 1
            assert d.threat_score == 0.0
            assert d.shield_state == "safe"
            assert d.trigger_event is None

        # Neighbor turns head toward screen (face track appears) -> immediately builds threat and triggers!
        neighbor_face = Track(
            track_id=5,
            bbox=(12, 325, 76, 405),
            identity_id=None,
            name="陌生人",
            role_type="stranger",
            similarity=0.12,
            yaw_ratio=0.12,
        )
        triggered = None
        for i in range(10):
            d_turn = se.evaluate(
                None,
                shape,
                [owner, neighbor_face],
                [owner_body, neighbor_back],
                s_ignore,
                now_monotonic=10.0 + i * 0.2,
            )
            # Deduped against neighbor_face (not counted twice as unmatched_persons)
            assert d_turn.unmatched_persons == []
            if d_turn.trigger_event is not None:
                triggered = d_turn
                break
        assert triggered is not None
        assert triggered.shield_state == "triggered"

        # Reset and test faceless person approaching from behind -> STILL triggers even with ignore_back_of_head=True
        se.reset_lock()
        approaching_boxes = [
            PersonDetection(bbox=(480, 260, 560, 420), confidence=0.80),  # ~4.1%
            PersonDetection(bbox=(470, 240, 575, 435), confidence=0.82),  # ~6.7%
            PersonDetection(bbox=(455, 220, 590, 450), confidence=0.85),  # ~10.1%
        ]
        seen_approach = False
        for idx, box in enumerate(approaching_boxes):
            d_app = se.evaluate(
                None,
                shape,
                [owner],
                [owner_body, box],
                s_ignore,
                now_monotonic=20.0 + idx * 0.5,
            )
            if len(d_app.unmatched_persons) == 1 and d_app.threat_score > 0.0:
                seen_approach = True
        assert seen_approach is True

        # With ignore_back_of_head=False, stationary faceless body enters unmatched_persons as before
        se.reset_lock()
        s_strict = AppSettings(
            shield_enabled=True,
            shield_level="L2",
            min_area_ratio=0.025,
            peeking_dwell_seconds=0.9,
            owner_seat_guard=True,
            ignore_back_of_head=False,
        )
        d_strict = se.evaluate(
            None,
            shape,
            [owner],
            [owner_body, neighbor_back],
            s_strict,
            now_monotonic=30.0,
        )
        assert len(d_strict.unmatched_persons) == 1
        assert d_strict.background_persons == []
        assert d_strict.threat_score > 0.0
    finally:
        db.close()
