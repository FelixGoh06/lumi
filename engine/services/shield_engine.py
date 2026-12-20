"""Commercial-grade Peeking Intent Engine: owner seat anchor, passerby velocity/pose filter, leaky-bucket threat."""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from engine.config import AppSettings, EventType, get_alerts_dir
from engine.db import Database
from engine.vision.detector import PersonDetection
from engine.vision.tracker import Track, compute_iou

logger = logging.getLogger(__name__)


@dataclass
class _ExtraBodyState:
    body_id: int
    bbox: tuple[int, int, int, int]
    first_seen_ts: float
    last_seen_ts: float
    pos_history: list[tuple[float, float]] = field(default_factory=list)
    area_history: list[tuple[float, float]] = field(default_factory=list)

    def update(self, bbox: tuple[int, int, int, int], now: float, frame_w: float, frame_h: float) -> None:
        self.bbox = bbox
        self.last_seen_ts = now
        cx_norm = ((bbox[0] + bbox[2]) * 0.5) / max(1.0, frame_w)
        area_ratio = float(max(0, bbox[2] - bbox[0]) * max(0, bbox[3] - bbox[1])) / max(1.0, frame_w * frame_h)
        self.pos_history.append((now, cx_norm))
        self.area_history.append((now, area_ratio))
        self.pos_history = [p for p in self.pos_history if (now - p[0]) <= 1.2]
        self.area_history = [a for a in self.area_history if (now - a[0]) <= 1.5]

    def horizontal_speed(self, now: float) -> float:
        pts = [p for p in self.pos_history if (now - p[0]) <= 1.2]
        if len(pts) < 2:
            return 0.0
        dt = pts[-1][0] - pts[0][0]
        if dt < 0.15:
            return 0.0
        return abs(pts[-1][1] - pts[0][1]) / dt

    def is_approaching(self, now: float) -> bool:
        pts = [a for a in self.area_history if (now - a[0]) <= 1.5]
        if len(pts) < 2:
            return False
        dt = pts[-1][0] - pts[0][0]
        if dt < 0.4 or pts[0][1] <= 1e-6:
            return False
        return (pts[-1][1] / pts[0][1]) >= 1.15


@dataclass
class ShieldDecision:
    shield_state: str  # safe | warning | triggered
    trigger_event: dict[str, Any] | None = None
    area_clear_event: dict[str, Any] | None = None
    stranger_count: int = 0
    blacklist_detected: bool = False
    unmatched_persons: list[PersonDetection] = field(default_factory=list)
    passing_persons: list[PersonDetection] = field(default_factory=list)
    threat_score: float = 0.0
    owner_seated: bool = False


class ShieldEngine:
    """Evaluates per-frame tracks and persons using intent-aware onlooker scoring."""

    SNAPSHOT_COOLDOWN_SECONDS = 10.0
    AREA_CLEAR_HOLD_SECONDS = 3.0
    OWNER_LEAVE_SECONDS = 4.5
    PASSING_SPEED_THRESHOLD = 0.22  # screen widths / sec
    FACING_YAW_THRESHOLD = 0.42
    DECAY_RATE_PER_SEC = 120.0
    WARNING_SCORE_THRESHOLD = 45.0

    def __init__(self, db: Database) -> None:
        self.db = db
        self.shield_locked = False
        self.area_clear_notified = False
        self._clear_since_ts: float | None = None
        self._last_snapshot_ts = -999.0
        self._shield_state = "safe"

        # Foreground owner seat anchor (prevents slouching/half-head false alarms)
        self._owner_seated = False
        self._last_owner_body_bbox: tuple[int, int, int, int] | None = None
        self._last_owner_face_bbox: tuple[int, int, int, int] | None = None
        self._scene_empty_since: float | None = None

        # Leaky-bucket intent score (0..100)
        self._threat_score = 0.0
        self._last_eval_ts: float | None = None

        # Lightweight extra body kinematics tracker
        self._extra_bodies: list[_ExtraBodyState] = []
        self._next_body_id = 1

    @property
    def shield_state(self) -> str:
        return self._shield_state

    @property
    def owner_seated(self) -> bool:
        return self._owner_seated

    @property
    def threat_score(self) -> float:
        return self._threat_score

    def reset_lock(self) -> None:
        """Called explicitly by user resume hotkey or /api/shield/resume."""
        self.shield_locked = False
        self.area_clear_notified = False
        self._clear_since_ts = None
        self._threat_score = 0.0
        self._shield_state = "safe"

    def _save_snapshot(self, frame: np.ndarray | None, now_mono: float) -> str | None:
        if frame is None or (now_mono - self._last_snapshot_ts) < self.SNAPSHOT_COOLDOWN_SECONDS:
            return None
        self._last_snapshot_ts = now_mono
        ts = datetime.now(timezone.utc).astimezone().strftime("%Y%m%d_%H%M%S_%f")[:19]
        dest = get_alerts_dir() / f"alert_{ts}.jpg"
        cv2.imwrite(str(dest), frame, [cv2.IMWRITE_JPEG_QUALITY, 82])
        return str(dest)

    @staticmethod
    def _bbox_area_ratio(bbox: tuple[int, int, int, int], frame_area: float) -> float:
        x1, y1, x2, y2 = bbox
        area = float(max(0, x2 - x1) * max(0, y2 - y1))
        return area / max(1.0, frame_area)

    def _update_extra_bodies(
        self,
        bodies: list[PersonDetection],
        now: float,
        frame_w: float,
        frame_h: float,
    ) -> list[tuple[PersonDetection, _ExtraBodyState]]:
        # Prune stale extra body tracks (> 1.5s unseen)
        self._extra_bodies = [b for b in self._extra_bodies if (now - b.last_seen_ts) <= 1.5]
        matched: list[tuple[PersonDetection, _ExtraBodyState]] = []
        used_state_ids: set[int] = set()

        for p in bodies:
            best_state: _ExtraBodyState | None = None
            best_iou = 0.0
            for st in self._extra_bodies:
                if st.body_id in used_state_ids:
                    continue
                iou = compute_iou(st.bbox, p.bbox)
                if iou >= 0.25 and iou > best_iou:
                    best_iou = iou
                    best_state = st

            if best_state is None:
                best_state = _ExtraBodyState(
                    body_id=self._next_body_id,
                    bbox=p.bbox,
                    first_seen_ts=now,
                    last_seen_ts=now,
                )
                self._next_body_id += 1
                self._extra_bodies.append(best_state)
            best_state.update(p.bbox, now, frame_w, frame_h)
            used_state_ids.add(best_state.body_id)
            matched.append((p, best_state))
        return matched

    def evaluate(
        self,
        frame: np.ndarray | None,
        frame_shape: tuple[int, ...],
        tracks: list[Track],
        persons: list[PersonDetection],
        settings: AppSettings,
        now_monotonic: float | None = None,
    ) -> ShieldDecision:
        now = time.monotonic() if now_monotonic is None else now_monotonic
        if self._last_eval_ts is None:
            dt = 0.06
        else:
            dt = max(0.02, min(0.5, now - self._last_eval_ts))
        self._last_eval_ts = now

        if not settings.shield_enabled:
            self._threat_score = max(0.0, self._threat_score - self.DECAY_RATE_PER_SEC * dt)
            self._clear_since_ts = None
            if not self.shield_locked:
                self._shield_state = "safe"
            return ShieldDecision(
                shield_state=self._shield_state,
                threat_score=round(self._threat_score, 1),
                owner_seated=self._owner_seated,
            )

        h, w = frame_shape[:2]
        fw = float(max(1, w))
        fh = float(max(1, h))
        frame_area = fw * fh
        min_ratio = settings.min_area_ratio
        face_min_ratio = min_ratio * 0.40  # Catch smaller/corner half-faces (>=1.0% at default 2.5%)
        base_rate = 100.0 / max(0.3, float(settings.peeking_dwell_seconds))

        active_tracks = [t for t in tracks if t.lost_frames == 0]
        close_persons = [p for p in persons if self._bbox_area_ratio(p.bbox, frame_area) >= min_ratio]

        # Classify active faces
        whitelist_tracks: list[Track] = []
        stranger_tracks: list[Track] = []
        blacklist_hit = False
        clear_frontal_stranger = False

        for track in active_tracks:
            ratio = self._bbox_area_ratio(track.bbox, frame_area)
            if track.role_type in ("owner", "trusted"):
                track.intent_label = "owner_seated"
                whitelist_tracks.append(track)
                self._owner_seated = True
                self._last_owner_face_bbox = track.bbox
            elif track.role_type == "blacklist":
                if ratio >= face_min_ratio * 0.5:
                    track.intent_label = "blacklist"
                    blacklist_hit = True
                    stranger_tracks.append(track)
            elif track.role_type == "stranger":
                if ratio >= face_min_ratio:
                    stranger_tracks.append(track)
                    if (
                        not track.is_partial
                        and not track.is_low_quality
                        and track.yaw_ratio <= 0.38
                    ):
                        clear_frontal_stranger = True
                else:
                    track.intent_label = "passing"

        # Track whether the scene is genuinely empty to release the owner seat anchor
        if not active_tracks and not close_persons:
            if self._scene_empty_since is None:
                self._scene_empty_since = now
            elif (now - self._scene_empty_since) >= self.OWNER_LEAVE_SECONDS:
                self._owner_seated = False
                self._last_owner_body_bbox = None
                self._last_owner_face_bbox = None
        else:
            self._scene_empty_since = None

        # Match YOLO person boxes against owner/whitelist faces or seat anchor
        owner_matched_bodies = 0
        extra_candidate_bodies: list[PersonDetection] = []
        for p in close_persons:
            px1, py1, px2, py2 = p.bbox
            is_owner_body = False
            for wtr in whitelist_tracks:
                fcx = (wtr.bbox[0] + wtr.bbox[2]) * 0.5
                fcy = (wtr.bbox[1] + wtr.bbox[3]) * 0.5
                if (px1 <= fcx <= px2 and py1 <= fcy <= py2) or compute_iou(p.bbox, wtr.bbox) > 0.05:
                    is_owner_body = True
                    self._last_owner_body_bbox = p.bbox
                    break
            if is_owner_body:
                owner_matched_bodies += 1
            else:
                extra_candidate_bodies.append(p)

        # Layer 1: Foreground owner seat anchor (single person slouching/half-head => 0 threat!)
        single_person_slouch_guard = (
            settings.owner_seat_guard
            and self._owner_seated
            and not blacklist_hit
            and not clear_frontal_stranger
            and len(active_tracks) <= 1
            and len(close_persons) <= 1
        )
        if single_person_slouch_guard:
            # Hold single foreground body as the seated owner regardless of duration
            if len(extra_candidate_bodies) == 1:
                self._last_owner_body_bbox = extra_candidate_bodies[0].bbox
                extra_candidate_bodies = []
            for str_tr in stranger_tracks:
                # Partial or low-quality single face belonging to the seated owner
                str_tr.intent_label = "owner_seated"
            stranger_tracks = []
        elif (
            settings.owner_seat_guard
            and self._owner_seated
            and len(extra_candidate_bodies) >= 1
            and len(whitelist_tracks) == 0
            and self._last_owner_body_bbox is not None
        ):
            # When owner ducks out of frame AND a 2nd person appears, only exempt the body overlapping the owner's seat
            best_idx = -1
            best_iou = 0.0
            for idx, p in enumerate(extra_candidate_bodies):
                iou = compute_iou(p.bbox, self._last_owner_body_bbox)
                if iou >= 0.30 and iou > best_iou:
                    best_iou = iou
                    best_idx = idx
            if best_idx >= 0:
                self._last_owner_body_bbox = extra_candidate_bodies[best_idx].bbox
                extra_candidate_bodies.pop(best_idx)

        # Layer 2: Evaluate intent (passing vs watching/peeking) on remaining non-whitelist faces & extra bodies
        max_threat_rate = 0.0
        active_peeker_count = 0

        for tr in stranger_tracks:
            if tr.role_type == "blacklist":
                continue
            area_ratio = self._bbox_area_ratio(tr.bbox, frame_area)
            vx_norm = tr.horizontal_speed(now)
            approaching = tr.is_approaching(now)
            facing = tr.yaw_ratio <= self.FACING_YAW_THRESHOLD
            dwell = tr.dwell_seconds(now)

            # Horizontal passerby not stopping or approaching => ignore as PASSING
            if vx_norm >= self.PASSING_SPEED_THRESHOLD and not approaching and (not facing or dwell < 0.7):
                tr.intent_label = "passing"
                continue

            # Far-away side-profile head not approaching => ignore as PASSING
            if not facing and area_ratio < min_ratio * 2.5 and not approaching:
                tr.intent_label = "passing"
                continue

            if approaching:
                rate = base_rate * 1.35
            elif facing and vx_norm < self.PASSING_SPEED_THRESHOLD:
                rate = base_rate
            elif not facing and area_ratio >= min_ratio * 2.5 and vx_norm < 0.15:
                rate = base_rate * 0.6
            else:
                tr.intent_label = "passing"
                continue

            active_peeker_count += 1
            max_threat_rate = max(max_threat_rate, rate)
            tr.intent_label = "peeking" if (self._threat_score + rate * dt) >= self.WARNING_SCORE_THRESHOLD else "watching"

        # Evaluate extra YOLO person bodies meeting min_area_ratio (catches corner heads/shoulders)
        significant_extras = [p for p in extra_candidate_bodies if self._bbox_area_ratio(p.bbox, frame_area) >= min_ratio]
        tracked_extras = self._update_extra_bodies(significant_extras, now, fw, fh)
        linger_persons: list[PersonDetection] = []
        passing_persons: list[PersonDetection] = []

        for p, body_state in tracked_extras:
            vx_norm = body_state.horizontal_speed(now)
            approaching = body_state.is_approaching(now)
            if vx_norm >= self.PASSING_SPEED_THRESHOLD and not approaching:
                passing_persons.append(p)
                continue
            linger_persons.append(p)
            active_peeker_count += 1
            max_threat_rate = max(max_threat_rate, base_rate * (1.2 if approaching else 0.85))

        # Blacklist 1-frame immediate fast-path (bypasses dwell & L1)
        if blacklist_hit:
            self._threat_score = 100.0
            self._clear_since_ts = None
            self.area_clear_notified = False
            if self.shield_locked:
                self._shield_state = "triggered"
                return ShieldDecision(
                    shield_state="triggered",
                    stranger_count=max(1, active_peeker_count),
                    blacklist_detected=True,
                    unmatched_persons=linger_persons,
                    passing_persons=passing_persons,
                    threat_score=100.0,
                    owner_seated=self._owner_seated,
                )

            target_level = "L3" if settings.shield_level == "L3" else "L2"
            self.shield_locked = True
            self._shield_state = "triggered"
            snapshot_path = self._save_snapshot(frame, now)
            action_taken = self._describe_action(target_level, settings)
            self.db.create_privacy_event(
                event_type="blacklist_alert",
                stranger_count=max(1, active_peeker_count),
                action_taken=action_taken,
                snapshot_path=snapshot_path,
            )
            trigger = {
                "type": "shield_trigger",
                "level": target_level,
                "reason": "blacklist_detected",
                "stranger_count": max(1, active_peeker_count),
                "action_taken": action_taken,
                "snapshot_path": snapshot_path,
                "snapshot_url": f"/api/media/alerts/{Path(snapshot_path).name}" if snapshot_path else None,
                "timestamp": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
            }
            return ShieldDecision(
                shield_state="triggered",
                trigger_event=trigger,
                stranger_count=max(1, active_peeker_count),
                blacklist_detected=True,
                unmatched_persons=linger_persons,
                passing_persons=passing_persons,
                threat_score=100.0,
                owner_seated=self._owner_seated,
            )

        # Layer 3: Leaky-bucket threat score integration
        if max_threat_rate > 0.0:
            self._clear_since_ts = None
            self.area_clear_notified = False
            self._threat_score = min(100.0, self._threat_score + max_threat_rate * dt)
        else:
            self._threat_score = max(0.0, self._threat_score - self.DECAY_RATE_PER_SEC * dt)
            if self.shield_locked:
                if self._clear_since_ts is None:
                    self._clear_since_ts = now
                elif (
                    settings.anti_comeback
                    and not self.area_clear_notified
                    and (now - self._clear_since_ts) >= self.AREA_CLEAR_HOLD_SECONDS
                ):
                    self.area_clear_notified = True
                    self._shield_state = "safe"
                    area_clear_evt = {
                        "type": "area_clear",
                        "shield_locked": True,
                        "message": "偷窥者已离开，请按快捷键手动恢复原窗口",
                        "timestamp": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
                    }
                    return ShieldDecision(
                        shield_state="safe",
                        area_clear_event=area_clear_evt,
                        stranger_count=0,
                        passing_persons=passing_persons,
                        threat_score=round(self._threat_score, 1),
                        owner_seated=self._owner_seated,
                    )
            else:
                self._shield_state = "warning" if self._threat_score >= self.WARNING_SCORE_THRESHOLD else "safe"

            return ShieldDecision(
                shield_state=self._shield_state,
                stranger_count=0,
                passing_persons=passing_persons,
                threat_score=round(self._threat_score, 1),
                owner_seated=self._owner_seated,
            )

        # Threat present
        if self.shield_locked:
            self._shield_state = "triggered"
            return ShieldDecision(
                shield_state="triggered",
                stranger_count=max(1, active_peeker_count),
                unmatched_persons=linger_persons,
                passing_persons=passing_persons,
                threat_score=round(self._threat_score, 1),
                owner_seated=self._owner_seated,
            )

        if self._threat_score < 100.0:
            self._shield_state = "warning" if self._threat_score >= self.WARNING_SCORE_THRESHOLD else "safe"
            return ShieldDecision(
                shield_state=self._shield_state,
                stranger_count=active_peeker_count,
                unmatched_persons=linger_persons,
                passing_persons=passing_persons,
                threat_score=round(self._threat_score, 1),
                owner_seated=self._owner_seated,
            )

        # Threshold reached (100 pts) => fire shield_trigger
        if clear_frontal_stranger and len(whitelist_tracks) == 0:
            # Clear unclipped stranger replaced owner in seat
            self._owner_seated = False
            self._last_owner_body_bbox = None

        target_level = settings.shield_level
        event_map: dict[str, EventType] = {
            "L1": "peeking_l1",
            "L2": "peeking_l2",
            "L3": "peeking_l3",
        }
        event_type = event_map.get(target_level, "peeking_l2")
        self.shield_locked = True
        self._shield_state = "triggered"
        snapshot_path = self._save_snapshot(frame, now)
        action_taken = self._describe_action(target_level, settings)
        self.db.create_privacy_event(
            event_type=event_type,
            stranger_count=max(1, active_peeker_count),
            action_taken=action_taken,
            snapshot_path=snapshot_path,
        )
        trigger = {
            "type": "shield_trigger",
            "level": target_level,
            "reason": "stranger_detected",
            "stranger_count": max(1, active_peeker_count),
            "action_taken": action_taken,
            "snapshot_path": snapshot_path,
            "snapshot_url": f"/api/media/alerts/{Path(snapshot_path).name}" if snapshot_path else None,
            "timestamp": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        }
        return ShieldDecision(
            shield_state="triggered",
            trigger_event=trigger,
            stranger_count=max(1, active_peeker_count),
            unmatched_persons=linger_persons,
            passing_persons=passing_persons,
            threat_score=100.0,
            owner_seated=self._owner_seated,
        )

    @staticmethod
    def _describe_action(level: str, settings: AppSettings) -> str:
        if level == "L1":
            return "edge_glow_alert"
        if level == "L3":
            base = "screen_lock" if settings.l3_mode == "lock" else "disguise_overlay"
        else:
            base = f"switched_to:{settings.target_app}"
        extras: list[str] = []
        if settings.mute_audio:
            extras.append("muted")
        if settings.pause_media:
            extras.append("media_paused")
        return " + ".join([base, *extras])
