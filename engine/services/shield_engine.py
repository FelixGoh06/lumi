"""Commercial-grade Peeking Intent Engine: owner seat anchor, passerby velocity/pose filter, leaky-bucket threat."""

from __future__ import annotations

import logging
import math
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
    stationary_anchor: tuple[float, float] | None = None
    stationary_since: float = 0.0
    is_static_seat: bool = False

    def update(self, bbox: tuple[int, int, int, int], now: float, frame_w: float, frame_h: float) -> None:
        self.bbox = bbox
        self.last_seen_ts = now
        cx_norm = ((bbox[0] + bbox[2]) * 0.5) / max(1.0, frame_w)
        cy_norm = ((bbox[1] + bbox[3]) * 0.5) / max(1.0, frame_h)
        area_ratio = float(max(0, bbox[2] - bbox[0]) * max(0, bbox[3] - bbox[1])) / max(1.0, frame_w * frame_h)
        self.pos_history.append((now, cx_norm))
        self.area_history.append((now, area_ratio))
        self.pos_history = [p for p in self.pos_history if (now - p[0]) <= 1.2]
        self.area_history = [a for a in self.area_history if (now - a[0]) <= 1.5]
        if self.stationary_anchor is None:
            self.stationary_anchor = (cx_norm, cy_norm)
            self.stationary_since = now
        else:
            drift = math.hypot(cx_norm - self.stationary_anchor[0], cy_norm - self.stationary_anchor[1])
            if drift > 0.045 or self.is_approaching(now):
                self.stationary_anchor = (cx_norm, cy_norm)
                self.stationary_since = now
                self.is_static_seat = False

    def stationary_seconds(self, now: float) -> float:
        return max(0.0, now - self.stationary_since)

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
    away_lock_event: dict[str, Any] | None = None
    stranger_count: int = 0
    blacklist_detected: bool = False
    unmatched_persons: list[PersonDetection] = field(default_factory=list)
    passing_persons: list[PersonDetection] = field(default_factory=list)
    background_persons: list[PersonDetection] = field(default_factory=list)
    threat_score: float = 0.0
    owner_seated: bool = False
    seated_owner_name: str = ""
    threat_direction: str = "none"  # none | left | right | both


class ShieldEngine:
    """Evaluates per-frame tracks and persons using intent-aware onlooker scoring."""

    SNAPSHOT_COOLDOWN_SECONDS = 10.0
    AREA_CLEAR_HOLD_SECONDS = 3.0
    OWNER_LEAVE_SECONDS = 4.5
    PASSING_SPEED_THRESHOLD = 0.22  # screen widths / sec
    FACING_YAW_THRESHOLD = 0.42
    CLOSE_LOOM_BODY_RATIO = 0.14  # looming right behind shoulder triggers even without visible face
    STATIC_SEAT_SECONDS = 3.5     # stationary faceless body promoted to background neighbor seat
    DECAY_RATE_PER_SEC = 120.0
    WARNING_SCORE_THRESHOLD = 45.0

    def __init__(self, db: Database) -> None:
        self.db = db
        self.shield_locked = False
        self.area_clear_notified = False
        self._rearmed_after_clear = False
        self._clear_since_ts: float | None = None
        self._last_snapshot_ts = -999.0
        self._shield_state = "safe"

        # Foreground owner seat anchor (prevents slouching/half-head false alarms)
        self._owner_seated = False
        self._last_owner_name = ""
        self._last_owner_body_bbox: tuple[int, int, int, int] | None = None
        self._last_owner_face_bbox: tuple[int, int, int, int] | None = None
        self._scene_empty_since: float | None = None
        self._had_presence_since_lock = False
        self._away_locked = False

        # Leaky-bucket intent score (0..100) & directional radar
        self._threat_score = 0.0
        self._threat_direction = "none"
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

    @property
    def threat_direction(self) -> str:
        return self._threat_direction

    def reset_lock(self) -> None:
        """Called explicitly by user resume hotkey, setting changes, or /api/shield/resume."""
        self.shield_locked = False
        self.area_clear_notified = False
        self._rearmed_after_clear = False
        self._clear_since_ts = None
        self._threat_score = 0.0
        self._threat_direction = "none"
        self._away_locked = False
        self._shield_state = "safe"

    @staticmethod
    def _compute_direction(x_centers_norm: list[float]) -> str:
        if not x_centers_norm:
            return "none"
        has_left = any(cx < 0.42 for cx in x_centers_norm)
        has_right = any(cx > 0.58 for cx in x_centers_norm)
        has_center = any(0.42 <= cx <= 0.58 for cx in x_centers_norm)
        if has_center or (has_left and has_right):
            return "both"
        if has_left:
            return "left"
        return "right"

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
        # Prune stale extra body tracks (> 1.5s unseen, or > 4.0s for confirmed static neighbor seats)
        self._extra_bodies = [
            b for b in self._extra_bodies if (now - b.last_seen_ts) <= (4.0 if b.is_static_seat else 1.5)
        ]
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
            self._threat_direction = "none"
            self._clear_since_ts = None
            if not self.shield_locked:
                self._shield_state = "safe"
            return ShieldDecision(
                shield_state=self._shield_state,
                threat_score=round(self._threat_score, 1),
                owner_seated=self._owner_seated,
                seated_owner_name=self._last_owner_name,
                threat_direction="none",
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
                if track.name and track.name != "陌生人":
                    self._last_owner_name = track.name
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

        # Track whether the scene is genuinely empty to release the owner seat anchor and power away auto-lock
        away_lock_event: dict[str, Any] | None = None
        if not active_tracks and not close_persons:
            if self._scene_empty_since is None:
                self._scene_empty_since = now
            else:
                empty_dur = now - self._scene_empty_since
                if empty_dur >= self.OWNER_LEAVE_SECONDS:
                    self._owner_seated = False
                    self._last_owner_name = ""
                    self._last_owner_body_bbox = None
                    self._last_owner_face_bbox = None
                if (
                    settings.away_auto_lock
                    and self._had_presence_since_lock
                    and not self._away_locked
                    and empty_dur >= float(settings.away_lock_seconds)
                ):
                    self._away_locked = True
                    self.db.create_privacy_event(
                        event_type="peeking_l3",
                        stranger_count=0,
                        action_taken="away_auto_lock",
                        snapshot_path=None,
                    )
                    away_lock_event = {
                        "type": "away_lock",
                        "away_seconds": int(round(settings.away_lock_seconds)),
                        "timestamp": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
                    }
        else:
            self._scene_empty_since = None
            self._had_presence_since_lock = True
            self._away_locked = False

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
                # Skip bodies that already contain an active stranger/blacklist face (evaluated by face engine)
                matched_face = False
                for str_tr in stranger_tracks:
                    fcx = (str_tr.bbox[0] + str_tr.bbox[2]) * 0.5
                    fcy = (str_tr.bbox[1] + str_tr.bbox[3]) * 0.5
                    if (px1 <= fcx <= px2 and py1 <= fcy <= py2) or compute_iou(p.bbox, str_tr.bbox) > 0.05:
                        matched_face = True
                        break
                if not matched_face:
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
        threat_x_centers: list[float] = []

        for tr in stranger_tracks:
            if tr.role_type == "blacklist":
                threat_x_centers.append(((tr.bbox[0] + tr.bbox[2]) * 0.5) / fw)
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
            threat_x_centers.append(((tr.bbox[0] + tr.bbox[2]) * 0.5) / fw)
            max_threat_rate = max(max_threat_rate, rate)
            tr.intent_label = "peeking" if (self._threat_score + rate * dt) >= self.WARNING_SCORE_THRESHOLD else "watching"

        # Evaluate extra YOLO person bodies meeting min_area_ratio (catches corner heads/shoulders)
        significant_extras = [p for p in extra_candidate_bodies if self._bbox_area_ratio(p.bbox, frame_area) >= min_ratio]
        tracked_extras = self._update_extra_bodies(significant_extras, now, fw, fh)
        linger_persons: list[PersonDetection] = []
        passing_persons: list[PersonDetection] = []
        background_persons: list[PersonDetection] = []

        for p, body_state in tracked_extras:
            vx_norm = body_state.horizontal_speed(now)
            approaching = body_state.is_approaching(now)
            if vx_norm >= self.PASSING_SPEED_THRESHOLD and not approaching:
                passing_persons.append(p)
                continue
            area_ratio = self._bbox_area_ratio(p.bbox, frame_area)
            is_close_looming = area_ratio >= self.CLOSE_LOOM_BODY_RATIO
            if not approaching and not is_close_looming and body_state.stationary_seconds(now) >= self.STATIC_SEAT_SECONDS:
                body_state.is_static_seat = True
            if settings.ignore_back_of_head and not approaching and not is_close_looming:
                background_persons.append(p)
                continue
            linger_persons.append(p)
            active_peeker_count += 1
            threat_x_centers.append(((p.bbox[0] + p.bbox[2]) * 0.5) / fw)
            max_threat_rate = max(max_threat_rate, base_rate * (1.2 if approaching else 0.85))

        threat_direction = self._compute_direction(threat_x_centers)
        self._threat_direction = threat_direction

        # Blacklist 1-frame immediate fast-path (bypasses dwell & L1)
        if blacklist_hit:
            self._threat_score = 100.0
            self._clear_since_ts = None
            self.area_clear_notified = False
            if self.shield_locked and not self._rearmed_after_clear:
                self._shield_state = "triggered"
                return ShieldDecision(
                    shield_state="triggered",
                    away_lock_event=away_lock_event,
                    stranger_count=max(1, active_peeker_count),
                    blacklist_detected=True,
                    unmatched_persons=linger_persons,
                    passing_persons=passing_persons,
                    background_persons=background_persons,
                    threat_score=100.0,
                    owner_seated=self._owner_seated,
                    seated_owner_name=self._last_owner_name,
                    threat_direction=threat_direction,
                )

            target_level = "L3" if settings.shield_level == "L3" else "L2"
            self.shield_locked = True
            self.area_clear_notified = False
            self._rearmed_after_clear = False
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
                "direction": threat_direction,
                "stranger_count": max(1, active_peeker_count),
                "action_taken": action_taken,
                "snapshot_path": snapshot_path,
                "snapshot_url": f"/api/media/alerts/{Path(snapshot_path).name}" if snapshot_path else None,
                "timestamp": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
            }
            return ShieldDecision(
                shield_state="triggered",
                trigger_event=trigger,
                away_lock_event=away_lock_event,
                stranger_count=max(1, active_peeker_count),
                blacklist_detected=True,
                unmatched_persons=linger_persons,
                passing_persons=passing_persons,
                background_persons=background_persons,
                threat_score=100.0,
                owner_seated=self._owner_seated,
                seated_owner_name=self._last_owner_name,
                threat_direction=threat_direction,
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
                    not self.area_clear_notified
                    and (now - self._clear_since_ts) >= self.AREA_CLEAR_HOLD_SECONDS
                ):
                    if settings.anti_comeback:
                        # Keep shield_locked=True (never auto-switch back), but re-arm for any new peeking
                        self.area_clear_notified = True
                        self._rearmed_after_clear = True
                        self._threat_score = 0.0
                        self._shield_state = "safe"
                        area_clear_evt = {
                            "type": "area_clear",
                            "shield_locked": True,
                            "message": "偷窥者已离开，护盾已重新待命（请按快捷键手动恢复原窗口）",
                            "timestamp": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
                        }
                    else:
                        self.reset_lock()
                        area_clear_evt = {
                            "type": "area_clear",
                            "shield_locked": False,
                            "message": "偷窥者已离开，护盾已自动恢复值守",
                            "timestamp": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
                        }
                    return ShieldDecision(
                        shield_state="safe",
                        area_clear_event=area_clear_evt,
                        away_lock_event=away_lock_event,
                        stranger_count=0,
                        passing_persons=passing_persons,
                        background_persons=background_persons,
                        threat_score=round(self._threat_score, 1),
                        owner_seated=self._owner_seated,
                        seated_owner_name=self._last_owner_name,
                        threat_direction="none",
                    )
            else:
                self._shield_state = "warning" if self._threat_score >= self.WARNING_SCORE_THRESHOLD else "safe"

            return ShieldDecision(
                shield_state=self._shield_state,
                away_lock_event=away_lock_event,
                stranger_count=0,
                passing_persons=passing_persons,
                background_persons=background_persons,
                threat_score=round(self._threat_score, 1),
                owner_seated=self._owner_seated,
                seated_owner_name=self._last_owner_name,
                threat_direction="none",
            )

        # Threat present
        if self.shield_locked and not self._rearmed_after_clear:
            self._shield_state = "triggered"
            return ShieldDecision(
                shield_state="triggered",
                away_lock_event=away_lock_event,
                stranger_count=max(1, active_peeker_count),
                unmatched_persons=linger_persons,
                passing_persons=passing_persons,
                background_persons=background_persons,
                threat_score=round(self._threat_score, 1),
                owner_seated=self._owner_seated,
                seated_owner_name=self._last_owner_name,
                threat_direction=threat_direction,
            )

        if self._threat_score < 100.0:
            self._shield_state = "warning" if self._threat_score >= self.WARNING_SCORE_THRESHOLD else "safe"
            return ShieldDecision(
                shield_state=self._shield_state,
                away_lock_event=away_lock_event,
                stranger_count=active_peeker_count,
                unmatched_persons=linger_persons,
                passing_persons=passing_persons,
                background_persons=background_persons,
                threat_score=round(self._threat_score, 1),
                owner_seated=self._owner_seated,
                seated_owner_name=self._last_owner_name,
                threat_direction=threat_direction,
            )

        # Threshold reached (100 pts) => fire shield_trigger
        if clear_frontal_stranger and len(whitelist_tracks) == 0:
            # Clear unclipped stranger replaced owner in seat
            self._owner_seated = False
            self._last_owner_name = ""
            self._last_owner_body_bbox = None

        target_level = settings.shield_level
        event_map: dict[str, EventType] = {
            "L1": "peeking_l1",
            "L2": "peeking_l2",
            "L3": "peeking_l3",
        }
        event_type = event_map.get(target_level, "peeking_l2")
        self.shield_locked = True
        self.area_clear_notified = False
        self._rearmed_after_clear = False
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
            "direction": threat_direction,
            "stranger_count": max(1, active_peeker_count),
            "action_taken": action_taken,
            "snapshot_path": snapshot_path,
            "snapshot_url": f"/api/media/alerts/{Path(snapshot_path).name}" if snapshot_path else None,
            "timestamp": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        }
        return ShieldDecision(
            shield_state="triggered",
            trigger_event=trigger,
            away_lock_event=away_lock_event,
            stranger_count=max(1, active_peeker_count),
            unmatched_persons=linger_persons,
            passing_persons=passing_persons,
            background_persons=background_persons,
            threat_score=100.0,
            owner_seated=self._owner_seated,
            seated_owner_name=self._last_owner_name,
            threat_direction=threat_direction,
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
