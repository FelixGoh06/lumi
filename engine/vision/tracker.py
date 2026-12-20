"""Lightweight IoU tracker with velocity prediction, identity continuity, partial-face holding, and 5-frame buffer."""

from __future__ import annotations

import time
from dataclasses import dataclass, field


def compute_iou(box_a: tuple[int, int, int, int], box_b: tuple[int, int, int, int]) -> float:
    ax1, ay1, ax2, ay2 = box_a
    bx1, by1, bx2, by2 = box_b
    inter_x1 = max(ax1, bx1)
    inter_y1 = max(ay1, by1)
    inter_x2 = min(ax2, bx2)
    inter_y2 = min(ay2, by2)
    inter_w = max(0, inter_x2 - inter_x1)
    inter_h = max(0, inter_y2 - inter_y1)
    inter_area = float(inter_w * inter_h)
    if inter_area <= 0.0:
        return 0.0
    area_a = float(max(1, (ax2 - ax1) * (ay2 - ay1)))
    area_b = float(max(1, (bx2 - bx1) * (by2 - by1)))
    return inter_area / (area_a + area_b - inter_area)


def _boxes_spatially_close(
    recent_box: tuple[int, int, int, int],
    partial_box: tuple[int, int, int, int],
) -> bool:
    """Check if a newly spawned partial face overlaps or sits directly below a recent owner face."""
    rx1, ry1, rx2, ry2 = recent_box
    px1, py1, px2, py2 = partial_box
    rw = max(1.0, float(rx2 - rx1))
    rh = max(1.0, float(ry2 - ry1))
    rcx = (rx1 + rx2) * 0.5
    pcx = (px1 + px2) * 0.5

    # Horizontal proximity within 0.8x face width
    if abs(pcx - rcx) > 0.8 * rw:
        return False

    # Vertical overlap or adjacency (e.g., leaning downward toward the bottom edge)
    expanded_ry1 = ry1 - int(round(0.35 * rh))
    expanded_ry2 = ry2 + int(round(0.65 * rh))
    expanded_rx1 = rx1 - int(round(0.3 * rw))
    expanded_rx2 = rx2 + int(round(0.3 * rw))
    return compute_iou((expanded_rx1, expanded_ry1, expanded_rx2, expanded_ry2), partial_box) > 0.05


@dataclass
class TrackDetection:
    bbox: tuple[int, int, int, int]
    identity_id: int | None
    name: str
    role_type: str  # owner | trusted | blacklist | stranger
    similarity: float
    is_partial: bool = False
    is_low_quality: bool = False
    reuse_identity: bool = False
    yaw_ratio: float = 0.0


@dataclass
class Track:
    track_id: int
    bbox: tuple[int, int, int, int]
    identity_id: int | None
    name: str
    role_type: str
    similarity: float
    lost_frames: int = 0
    vx: float = 0.0
    vy: float = 0.0
    seen_frames: int = 1
    confirmed_identity_id: int | None = None
    confirmed_name: str = ""
    confirmed_role: str = "stranger"
    confirmed_similarity: float = 0.0
    low_sim_streak: int = 0
    is_partial: bool = False
    is_low_quality: bool = False
    identity_held: bool = False
    yaw_ratio: float = 0.0
    first_seen_ts: float = 0.0
    intent_label: str = "safe"  # safe | owner_seated | passing | watching | peeking | blacklist
    pos_history: list[tuple[float, float]] = field(default_factory=list)
    area_history: list[tuple[float, float]] = field(default_factory=list)
    sim_history: list[float] = field(default_factory=list)
    history: list[tuple[int, int, int, int]] = field(default_factory=list)

    def __post_init__(self) -> None:
        if self.role_type in ("owner", "trusted") and self.confirmed_role == "stranger":
            self.confirmed_identity_id = self.identity_id
            self.confirmed_name = self.name
            self.confirmed_role = self.role_type
            self.confirmed_similarity = self.similarity

    def predict(self) -> tuple[int, int, int, int]:
        x1, y1, x2, y2 = self.bbox
        dx = int(round(self.vx * 0.6))
        dy = int(round(self.vy * 0.6))
        return (x1 + dx, y1 + dy, x2 + dx, y2 + dy)

    def record_kinematics(self, now: float, frame_shape: tuple[int, ...]) -> None:
        h, w = frame_shape[:2]
        fw = max(1.0, float(w))
        fh = max(1.0, float(h))
        if self.first_seen_ts <= 0.0:
            self.first_seen_ts = now
        cx_norm = ((self.bbox[0] + self.bbox[2]) * 0.5) / fw
        area_ratio = float(max(0, self.bbox[2] - self.bbox[0]) * max(0, self.bbox[3] - self.bbox[1])) / (fw * fh)
        self.pos_history.append((now, cx_norm))
        self.area_history.append((now, area_ratio))
        self.pos_history = [p for p in self.pos_history if (now - p[0]) <= 1.2]
        self.area_history = [a for a in self.area_history if (now - a[0]) <= 1.5]

    def dwell_seconds(self, now: float) -> float:
        if self.first_seen_ts <= 0.0:
            return 0.0
        return max(0.0, now - self.first_seen_ts)

    def horizontal_speed(self, now: float) -> float:
        """Return horizontal speed in normalized screen-widths/sec across history span >= 0.15s."""
        pts = [p for p in self.pos_history if (now - p[0]) <= 1.2]
        if len(pts) < 2:
            return 0.0
        dt = pts[-1][0] - pts[0][0]
        if dt < 0.15:
            return 0.0
        return abs(pts[-1][1] - pts[0][1]) / dt

    def is_approaching(self, now: float) -> bool:
        """Return True when bounding box area expanded >= 15% over the last 0.4-1.5s."""
        pts = [a for a in self.area_history if (now - a[0]) <= 1.5]
        if len(pts) < 2:
            return False
        dt = pts[-1][0] - pts[0][0]
        if dt < 0.4 or pts[0][1] <= 1e-6:
            return False
        return (pts[-1][1] / pts[0][1]) >= 1.15

    def _push_sim(self, val: float) -> float:
        self.sim_history.append(float(val))
        if len(self.sim_history) > 5:
            self.sim_history.pop(0)
        return sum(self.sim_history) / float(len(self.sim_history))

    def update(self, det: TrackDetection, maintain_threshold: float = 0.26) -> None:
        ox = (self.bbox[0] + self.bbox[2]) * 0.5
        oy = (self.bbox[1] + self.bbox[3]) * 0.5
        nx = (det.bbox[0] + det.bbox[2]) * 0.5
        ny = (det.bbox[1] + det.bbox[3]) * 0.5
        self.vx = 0.5 * self.vx + 0.5 * (nx - ox)
        self.vy = 0.5 * self.vy + 0.5 * (ny - oy)
        self.bbox = det.bbox
        self.is_partial = det.is_partial
        self.is_low_quality = det.is_low_quality
        self.yaw_ratio = det.yaw_ratio
        self.lost_frames = 0
        self.seen_frames += 1

        # Smart ArcFace cadence: keep confirmed identity on intermediate frames without re-inferring
        if det.reuse_identity and self.confirmed_role in ("owner", "trusted"):
            self.identity_id = self.confirmed_identity_id
            self.name = self.confirmed_name
            self.role_type = self.confirmed_role
            self.identity_held = False
            return

        # Blacklist ALWAYS takes immediate priority (never suppressed)
        if det.role_type == "blacklist":
            self.identity_id = det.identity_id
            self.name = det.name
            self.role_type = "blacklist"
            self.similarity = det.similarity
            self.confirmed_identity_id = det.identity_id
            self.confirmed_name = det.name
            self.confirmed_role = "blacklist"
            self.confirmed_similarity = det.similarity
            self.low_sim_streak = 0
            self.identity_held = False
            self.sim_history = [float(det.similarity)]
            return

        if det.role_type in ("owner", "trusted"):
            self.identity_id = det.identity_id
            self.name = det.name
            self.role_type = det.role_type
            self.similarity = self._push_sim(det.similarity)
            self.confirmed_identity_id = det.identity_id
            self.confirmed_name = det.name
            self.confirmed_role = det.role_type
            self.confirmed_similarity = max(self.confirmed_similarity * 0.5, self.similarity)
            self.low_sim_streak = 0
            self.identity_held = False
            return

        # Incoming detection is "stranger"
        if self.confirmed_role in ("owner", "trusted"):
            if det.is_partial or det.is_low_quality:
                # Edge-clipped, blurred, or extreme-yaw frame: hold confirmed whitelist role
                self.identity_id = self.confirmed_identity_id
                self.name = self.confirmed_name
                self.role_type = self.confirmed_role
                self.similarity = det.similarity
                self.low_sim_streak = 0
                self.identity_held = True
                return

            if det.similarity >= maintain_threshold:
                # Hysteresis band: hold confirmed identity on borderline frames
                self.identity_id = self.confirmed_identity_id
                self.name = self.confirmed_name
                self.role_type = self.confirmed_role
                self.similarity = self._push_sim(det.similarity)
                self.low_sim_streak = 0
                self.identity_held = True
                return

            # Full unclipped face with low similarity: require 4 consecutive frames before demoting
            self.low_sim_streak += 1
            if self.low_sim_streak < 4:
                self.identity_id = self.confirmed_identity_id
                self.name = self.confirmed_name
                self.role_type = self.confirmed_role
                self.similarity = det.similarity
                self.identity_held = True
                return

            # Demote track to stranger
            self.confirmed_identity_id = None
            self.confirmed_name = ""
            self.confirmed_role = "stranger"
            self.confirmed_similarity = 0.0
            self.low_sim_streak = 0
            self.sim_history.clear()

        self.identity_id = det.identity_id
        self.name = det.name
        self.role_type = det.role_type
        self.similarity = self._push_sim(det.similarity)
        self.identity_held = False

    def to_dict(self) -> dict[str, object]:
        return {
            "track_id": self.track_id,
            "identity_id": self.identity_id,
            "name": self.name,
            "role_type": self.role_type,
            "similarity": round(float(self.similarity), 4),
            "bbox": list(self.bbox),
            "lost_frames": self.lost_frames,
            "is_partial": self.is_partial,
            "identity_held": self.identity_held,
            "yaw_ratio": round(float(self.yaw_ratio), 3),
            "intent_label": self.intent_label,
        }


class AntiFlickerTracker:
    """Maintains tracks across frames with 5-frame inertia and partial-face owner continuity."""

    RECENT_WHITELIST_TTL = 3.5

    def __init__(self, iou_threshold: float = 0.28, max_lost_frames: int = 5) -> None:
        self.iou_threshold = iou_threshold
        self.max_lost_frames = max(5, int(max_lost_frames))
        self._next_id = 1
        self.tracks: list[Track] = []
        # (timestamp, bbox, identity_id, name, role_type, similarity)
        self._recent_whitelist: list[tuple[float, tuple[int, int, int, int], int | None, str, str, float]] = []

    def reset(self) -> None:
        self.tracks.clear()
        self._recent_whitelist.clear()
        self._next_id = 1

    def _prune_recent(self, now: float) -> None:
        self._recent_whitelist = [
            item for item in self._recent_whitelist if (now - item[0]) <= self.RECENT_WHITELIST_TTL
        ]

    def _record_whitelist(self, now: float, track: Track) -> None:
        if track.role_type not in ("owner", "trusted") or track.lost_frames > 0:
            return
        # Update existing entry for same identity_id or append fresh
        updated = False
        new_list: list[tuple[float, tuple[int, int, int, int], int | None, str, str, float]] = []
        for item in self._recent_whitelist:
            if item[2] is not None and item[2] == track.identity_id and item[4] == track.role_type:
                new_list.append((now, track.bbox, track.identity_id, track.name, track.role_type, track.confirmed_similarity))
                updated = True
            else:
                new_list.append(item)
        if not updated:
            new_list.append((now, track.bbox, track.identity_id, track.name, track.role_type, track.confirmed_similarity))
        self._recent_whitelist = new_list

    def _find_recent_owner_match(
        self, bbox: tuple[int, int, int, int]
    ) -> tuple[int | None, str, str, float] | None:
        best: tuple[float, tuple[int | None, str, str, float]] | None = None
        for ts, rbox, ident_id, name, role, sim in self._recent_whitelist:
            if _boxes_spatially_close(rbox, bbox):
                if best is None or ts > best[0]:
                    best = (ts, (ident_id, name, role, sim))
        return best[1] if best else None

    def update(
        self,
        detections: list[TrackDetection],
        maintain_threshold: float = 0.26,
        now_monotonic: float | None = None,
        frame_shape: tuple[int, ...] = (480, 640),
    ) -> list[Track]:
        now = time.monotonic() if now_monotonic is None else now_monotonic
        self._prune_recent(now)

        # Match existing tracks with incoming detections greedily by highest IoU
        candidate_pairs: list[tuple[float, int, int]] = []
        for t_idx, track in enumerate(self.tracks):
            predicted = track.predict()
            for d_idx, det in enumerate(detections):
                iou = max(compute_iou(track.bbox, det.bbox), compute_iou(predicted, det.bbox))
                min_iou = 0.15 if det.is_partial and track.confirmed_role in ("owner", "trusted") else self.iou_threshold
                if iou >= min_iou:
                    candidate_pairs.append((iou, t_idx, d_idx))

        candidate_pairs.sort(key=lambda item: item[0], reverse=True)
        matched_tracks: set[int] = set()
        matched_dets: set[int] = set()

        for _, t_idx, d_idx in candidate_pairs:
            if t_idx in matched_tracks or d_idx in matched_dets:
                continue
            matched_tracks.add(t_idx)
            matched_dets.add(d_idx)
            self.tracks[t_idx].update(detections[d_idx], maintain_threshold=maintain_threshold)

        # Increment lost_frames on unmatched tracks and keep within inertia window
        alive_tracks: list[Track] = []
        for t_idx, track in enumerate(self.tracks):
            if t_idx in matched_tracks:
                alive_tracks.append(track)
            else:
                track.lost_frames += 1
                if track.lost_frames <= self.max_lost_frames:
                    track.bbox = track.predict()
                    alive_tracks.append(track)

        # Spawn new tracks for unmatched detections
        for d_idx, det in enumerate(detections):
            if d_idx in matched_dets:
                continue

            if det.is_partial and det.role_type == "stranger":
                recent = self._find_recent_owner_match(det.bbox)
                if recent is not None:
                    ident_id, name, role, sim = recent
                    alive_tracks.append(
                        Track(
                            track_id=self._next_id,
                            bbox=det.bbox,
                            identity_id=ident_id,
                            name=name,
                            role_type=role,
                            similarity=det.similarity,
                            confirmed_identity_id=ident_id,
                            confirmed_name=name,
                            confirmed_role=role,
                            confirmed_similarity=sim,
                            is_partial=True,
                            identity_held=True,
                        )
                    )
                    self._next_id += 1
                    continue

            alive_tracks.append(
                Track(
                    track_id=self._next_id,
                    bbox=det.bbox,
                    identity_id=det.identity_id,
                    name=det.name,
                    role_type=det.role_type,
                    similarity=det.similarity,
                    is_partial=det.is_partial,
                    is_low_quality=det.is_low_quality,
                    yaw_ratio=det.yaw_ratio,
                    first_seen_ts=now,
                )
            )
            self._next_id += 1

        self.tracks = alive_tracks
        for tr in self.tracks:
            if tr.lost_frames == 0:
                tr.record_kinematics(now, frame_shape)
            if not tr.identity_held:
                self._record_whitelist(now, tr)
        return list(self.tracks)
