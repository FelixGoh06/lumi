"""Thread-safe SQLite database layer for Prism Shield."""

from __future__ import annotations

import csv
import io
import json
import sqlite3
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import numpy as np

from engine.config import AppSettings, AppSettingsPatch, EventType, RoleType, get_alerts_dir, get_avatars_dir, get_db_path


def _now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def _l2_normalize(vec: np.ndarray) -> np.ndarray:
    arr = np.asarray(vec, dtype=np.float32).reshape(-1)
    if arr.shape[0] <= 0 or arr.shape[0] not in (128, 256, 512):
        raise ValueError(f"Unsupported embedding dimension: {arr.shape}")
    norm = float(np.linalg.norm(arr))
    if norm > 1e-8:
        arr = arr / norm
    return arr.astype(np.float32)


class Database:
    """Manages SQLite tables (4 core + multi-template identity_embeddings) with WAL concurrency."""

    MAX_TEMPLATES_PER_IDENTITY = 6

    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = Path(db_path) if db_path else get_db_path()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._last_recognition_ts: dict[str, float] = {}
        self._embedding_cache: dict[int, tuple[list[dict[str, Any]], np.ndarray]] = {}
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            cur = self._conn.cursor()
            cur.execute("PRAGMA journal_mode = WAL;")
            cur.execute("PRAGMA foreign_keys = ON;")
            cur.executescript(
                """
                CREATE TABLE IF NOT EXISTS identities (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    role_type TEXT NOT NULL CHECK(role_type IN ('owner', 'trusted', 'blacklist')),
                    enabled INTEGER NOT NULL DEFAULT 1,
                    embedding BLOB NOT NULL,
                    avatar_path TEXT,
                    note TEXT DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS recognition_logs (
                    log_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    identity_id INTEGER,
                    identity_name TEXT NOT NULL,
                    role_type TEXT NOT NULL,
                    similarity REAL NOT NULL,
                    source_type TEXT NOT NULL DEFAULT 'camera',
                    recognized_at TEXT NOT NULL,
                    FOREIGN KEY (identity_id) REFERENCES identities(id) ON DELETE SET NULL
                );

                CREATE TABLE IF NOT EXISTS privacy_events (
                    event_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_type TEXT NOT NULL CHECK(event_type IN ('peeking_l1', 'peeking_l2', 'peeking_l3', 'blacklist_alert', 'mosaic_export')),
                    stranger_count INTEGER NOT NULL DEFAULT 1,
                    action_taken TEXT NOT NULL,
                    snapshot_path TEXT,
                    handled INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS app_settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS identity_embeddings (
                    template_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    identity_id INTEGER NOT NULL,
                    dim INTEGER NOT NULL,
                    embedding BLOB NOT NULL,
                    quality REAL NOT NULL DEFAULT 1.0,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (identity_id) REFERENCES identities(id) ON DELETE CASCADE
                );
                """
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    # ------------------------------------------------------------------
    # Identities CRUD & in-memory vectorized embedding cache
    # ------------------------------------------------------------------
    def _row_to_identity(self, row: sqlite3.Row) -> dict[str, Any]:
        avatar_path = row["avatar_path"]
        avatar_url = f"/api/media/avatars/{Path(avatar_path).name}" if avatar_path else None
        ident_id = int(row["id"])
        tpl_rows = self._conn.execute(
            "SELECT dim, COUNT(*) AS cnt FROM identity_embeddings WHERE identity_id = ? GROUP BY dim ORDER BY dim DESC",
            (ident_id,),
        ).fetchall()
        if tpl_rows:
            embedding_dim = int(tpl_rows[0]["dim"])
            template_count = int(tpl_rows[0]["cnt"])
        else:
            blob = row["embedding"]
            embedding_dim = (len(blob) // 4) if blob else 0
            template_count = 1 if embedding_dim > 0 else 0
        return {
            "id": ident_id,
            "name": str(row["name"]),
            "role_type": str(row["role_type"]),
            "enabled": bool(row["enabled"]),
            "avatar_path": avatar_path,
            "avatar_url": avatar_url,
            "note": str(row["note"] or ""),
            "created_at": str(row["created_at"]),
            "embedding_dim": embedding_dim,
            "template_count": template_count,
        }

    def list_identities(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, name, role_type, enabled, embedding, avatar_path, note, created_at FROM identities ORDER BY id DESC"
            ).fetchall()
            return [self._row_to_identity(r) for r in rows]

    def get_identity(self, identity_id: int) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT id, name, role_type, enabled, embedding, avatar_path, note, created_at FROM identities WHERE id = ?",
                (identity_id,),
            ).fetchone()
            return self._row_to_identity(row) if row else None

    def create_identity(
        self,
        name: str,
        role_type: RoleType,
        embedding: np.ndarray,
        avatar_path: str | None = None,
        note: str = "",
        enabled: bool = True,
        embeddings: list[np.ndarray] | None = None,
        qualities: list[float] | None = None,
    ) -> dict[str, Any]:
        norm_vec = _l2_normalize(embedding)
        dim = int(norm_vec.shape[0])
        created_at = _now_iso()
        with self._lock:
            cur = self._conn.execute(
                """
                INSERT INTO identities (name, role_type, enabled, embedding, avatar_path, note, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (name.strip(), role_type, int(enabled), norm_vec.tobytes(), avatar_path, note.strip(), created_at),
            )
            new_id = int(cur.lastrowid)
            tpl_list = embeddings if embeddings else [norm_vec]
            q_list = qualities if qualities and len(qualities) == len(tpl_list) else [1.0] * len(tpl_list)
            for vec, q in list(zip(tpl_list, q_list))[: self.MAX_TEMPLATES_PER_IDENTITY]:
                nv = _l2_normalize(vec)
                self._conn.execute(
                    """
                    INSERT INTO identity_embeddings (identity_id, dim, embedding, quality, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (new_id, int(nv.shape[0]), nv.tobytes(), float(q), created_at),
                )
            self._conn.commit()
            self._embedding_cache.clear()
        created = self.get_identity(new_id)
        if created is None:
            raise RuntimeError("Failed to read back created identity")
        _ = dim
        return created

    def add_identity_templates(
        self,
        identity_id: int,
        embeddings: list[np.ndarray],
        qualities: list[float] | None = None,
    ) -> dict[str, Any] | None:
        if not embeddings:
            return self.get_identity(identity_id)
        now = _now_iso()
        q_list = qualities if qualities and len(qualities) == len(embeddings) else [1.0] * len(embeddings)
        with self._lock:
            row = self._conn.execute("SELECT id FROM identities WHERE id = ?", (identity_id,)).fetchone()
            if row is None:
                return None
            for vec, q in zip(embeddings, q_list):
                nv = _l2_normalize(vec)
                dim = int(nv.shape[0])
                self._conn.execute(
                    """
                    INSERT INTO identity_embeddings (identity_id, dim, embedding, quality, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (identity_id, dim, nv.tobytes(), float(q), now),
                )
                # Keep only the top MAX_TEMPLATES_PER_IDENTITY highest quality templates per dim
                overflow_rows = self._conn.execute(
                    """
                    SELECT template_id FROM identity_embeddings
                    WHERE identity_id = ? AND dim = ?
                    ORDER BY quality DESC, template_id DESC
                    LIMIT -1 OFFSET ?
                    """,
                    (identity_id, dim, self.MAX_TEMPLATES_PER_IDENTITY),
                ).fetchall()
                if overflow_rows:
                    ids = [int(r["template_id"]) for r in overflow_rows]
                    placeholders = ",".join("?" for _ in ids)
                    self._conn.execute(
                        f"DELETE FROM identity_embeddings WHERE template_id IN ({placeholders})",
                        tuple(ids),
                    )
            self._conn.commit()
            self._embedding_cache.clear()
        return self.get_identity(identity_id)

    def get_identity_template_count(self, identity_id: int, dim: int) -> int:
        with self._lock:
            row = self._conn.execute(
                "SELECT COUNT(*) FROM identity_embeddings WHERE identity_id = ? AND dim = ?",
                (identity_id, dim),
            ).fetchone()
            return int(row[0]) if row else 0

    def purge_low_quality_migrated_templates(self, min_quality: float = 0.35) -> int:
        """Remove poisoned low-quality single templates auto-migrated from clipped legacy 128D avatars."""
        with self._lock:
            cur = self._conn.execute(
                """
                DELETE FROM identity_embeddings
                WHERE quality < ?
                  AND identity_id IN (
                      SELECT id FROM identities WHERE length(embedding) = 512
                  )
                """,
                (float(min_quality),),
            )
            self._conn.commit()
            removed = cur.rowcount
            if removed:
                self._embedding_cache.clear()
            return removed

    def update_identity(
        self,
        identity_id: int,
        name: str | None = None,
        role_type: RoleType | None = None,
        enabled: bool | None = None,
        note: str | None = None,
    ) -> dict[str, Any] | None:
        fields: list[str] = []
        values: list[Any] = []
        if name is not None:
            fields.append("name = ?")
            values.append(name.strip())
        if role_type is not None:
            fields.append("role_type = ?")
            values.append(role_type)
        if enabled is not None:
            fields.append("enabled = ?")
            values.append(int(enabled))
        if note is not None:
            fields.append("note = ?")
            values.append(note.strip())

        if not fields:
            return self.get_identity(identity_id)

        values.append(identity_id)
        with self._lock:
            cur = self._conn.execute(
                f"UPDATE identities SET {', '.join(fields)} WHERE id = ?",
                tuple(values),
            )
            self._conn.commit()
            if cur.rowcount == 0:
                return None
            self._embedding_cache.clear()
        return self.get_identity(identity_id)

    def delete_identity(self, identity_id: int) -> bool:
        with self._lock:
            row = self._conn.execute(
                "SELECT avatar_path FROM identities WHERE id = ?", (identity_id,)
            ).fetchone()
            if row is None:
                return False
            avatar_path = row["avatar_path"]
            self._conn.execute("DELETE FROM identities WHERE id = ?", (identity_id,))
            self._conn.commit()
            self._embedding_cache.clear()

        if avatar_path:
            p = Path(avatar_path)
            avatars_dir = get_avatars_dir().resolve()
            try:
                if p.exists() and (p.resolve().parent == avatars_dir or p.is_file()):
                    p.unlink(missing_ok=True)
            except OSError:
                pass
        return True

    def get_enabled_embeddings(self, expected_dim: int | None = None) -> tuple[list[dict[str, Any]], np.ndarray]:
        """Return cached (metadata_list, float32[M, dim] L2-normalized multi-template matrix)."""
        dim_key = expected_dim if expected_dim is not None else 128
        with self._lock:
            cached = self._embedding_cache.get(dim_key)
            if cached is not None:
                return cached

            meta: list[dict[str, Any]] = []
            vecs: list[np.ndarray] = []

            tpl_rows = self._conn.execute(
                """
                SELECT i.id, i.name, i.role_type, e.embedding
                FROM identity_embeddings e
                JOIN identities i ON i.id = e.identity_id
                WHERE i.enabled = 1 AND e.dim = ?
                ORDER BY i.id ASC, e.quality DESC
                """,
                (dim_key,),
            ).fetchall()

            covered_ids: set[int] = set()
            for r in tpl_rows:
                blob = r["embedding"]
                if not blob or len(blob) != dim_key * 4:
                    continue
                vec = _l2_normalize(np.frombuffer(blob, dtype=np.float32))
                vecs.append(vec)
                ident_id = int(r["id"])
                covered_ids.add(ident_id)
                meta.append(
                    {
                        "id": ident_id,
                        "name": str(r["name"]),
                        "role_type": str(r["role_type"]),
                    }
                )

            # Fallback for any legacy rows stored directly in identities.embedding
            legacy_rows = self._conn.execute(
                "SELECT id, name, role_type, embedding FROM identities WHERE enabled = 1 ORDER BY id ASC"
            ).fetchall()
            for r in legacy_rows:
                ident_id = int(r["id"])
                if ident_id in covered_ids:
                    continue
                blob = r["embedding"]
                if not blob or len(blob) != dim_key * 4:
                    continue
                vec = _l2_normalize(np.frombuffer(blob, dtype=np.float32))
                vecs.append(vec)
                meta.append(
                    {
                        "id": ident_id,
                        "name": str(r["name"]),
                        "role_type": str(r["role_type"]),
                    }
                )

            matrix = np.vstack(vecs).astype(np.float32) if vecs else np.empty((0, dim_key), dtype=np.float32)
            result = (meta, matrix)
            self._embedding_cache[dim_key] = result
            return result

    # ------------------------------------------------------------------
    # Recognition logs (with 10-second per-identity cooldown)
    # ------------------------------------------------------------------
    def log_recognition(
        self,
        identity_id: int | None,
        identity_name: str,
        role_type: str,
        similarity: float,
        source_type: str = "camera",
        cooldown_seconds: float = 10.0,
        now_monotonic: float | None = None,
    ) -> bool:
        now_mono = time.monotonic() if now_monotonic is None else now_monotonic
        cache_key = f"{source_type}:{identity_id if identity_id is not None else identity_name}"
        with self._lock:
            last_ts = self._last_recognition_ts.get(cache_key)
            if last_ts is not None and (now_mono - last_ts) < cooldown_seconds:
                return False
            self._last_recognition_ts[cache_key] = now_mono
            self._conn.execute(
                """
                INSERT INTO recognition_logs
                    (identity_id, identity_name, role_type, similarity, source_type, recognized_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (identity_id, identity_name, role_type, float(similarity), source_type, _now_iso()),
            )
            self._conn.commit()
            return True

    def list_recognition_logs(self, limit: int = 100) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT log_id, identity_id, identity_name, role_type, similarity, source_type, recognized_at
                FROM recognition_logs
                ORDER BY log_id DESC
                LIMIT ?
                """,
                (max(1, min(limit, 500)),),
            ).fetchall()
            return [dict(r) for r in rows]

    # ------------------------------------------------------------------
    # Privacy events & 24h auto-burn & UTF-8-SIG CSV export
    # ------------------------------------------------------------------
    @staticmethod
    def _row_to_event(row: sqlite3.Row) -> dict[str, Any]:
        snap = row["snapshot_path"]
        snap_url = f"/api/media/alerts/{Path(snap).name}" if snap and Path(snap).exists() else None
        return {
            "event_id": int(row["event_id"]),
            "event_type": str(row["event_type"]),
            "stranger_count": int(row["stranger_count"]),
            "action_taken": str(row["action_taken"]),
            "snapshot_path": snap,
            "snapshot_url": snap_url,
            "handled": bool(row["handled"]),
            "created_at": str(row["created_at"]),
        }

    def create_privacy_event(
        self,
        event_type: EventType,
        stranger_count: int,
        action_taken: str,
        snapshot_path: str | None = None,
        handled: bool = False,
        created_at: str | None = None,
    ) -> dict[str, Any]:
        ts = created_at or _now_iso()
        with self._lock:
            cur = self._conn.execute(
                """
                INSERT INTO privacy_events
                    (event_type, stranger_count, action_taken, snapshot_path, handled, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (event_type, max(0, int(stranger_count)), action_taken, snapshot_path, int(handled), ts),
            )
            self._conn.commit()
            event_id = int(cur.lastrowid)
            row = self._conn.execute(
                "SELECT * FROM privacy_events WHERE event_id = ?", (event_id,)
            ).fetchone()
        return self._row_to_event(row)

    def list_privacy_events(
        self,
        event_type: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[dict[str, Any]], int]:
        limit = max(1, min(limit, 200))
        offset = max(0, offset)
        with self._lock:
            if event_type:
                total = int(
                    self._conn.execute(
                        "SELECT COUNT(*) FROM privacy_events WHERE event_type = ?",
                        (event_type,),
                    ).fetchone()[0]
                )
                rows = self._conn.execute(
                    """
                    SELECT * FROM privacy_events
                    WHERE event_type = ?
                    ORDER BY event_id DESC
                    LIMIT ? OFFSET ?
                    """,
                    (event_type, limit, offset),
                ).fetchall()
            else:
                total = int(self._conn.execute("SELECT COUNT(*) FROM privacy_events").fetchone()[0])
                rows = self._conn.execute(
                    """
                    SELECT * FROM privacy_events
                    ORDER BY event_id DESC
                    LIMIT ? OFFSET ?
                    """,
                    (limit, offset),
                ).fetchall()
            return [self._row_to_event(r) for r in rows], total

    def mark_event_handled(self, event_id: int, handled: bool = True) -> bool:
        with self._lock:
            cur = self._conn.execute(
                "UPDATE privacy_events SET handled = ? WHERE event_id = ?",
                (int(handled), event_id),
            )
            self._conn.commit()
            return cur.rowcount > 0

    def delete_privacy_event(self, event_id: int) -> bool:
        """Delete a single privacy event row and its snapshot file (strictly inside alerts dir)."""
        with self._lock:
            row = self._conn.execute(
                "SELECT snapshot_path FROM privacy_events WHERE event_id = ?",
                (event_id,),
            ).fetchone()
            if row is None:
                return False
            snap = row["snapshot_path"]
            self._conn.execute("DELETE FROM privacy_events WHERE event_id = ?", (event_id,))
            self._conn.commit()

        if snap:
            p = Path(snap)
            alerts_dir = get_alerts_dir().resolve()
            try:
                if p.exists() and p.resolve().parent == alerts_dir:
                    p.unlink(missing_ok=True)
            except OSError:
                pass
        return True

    def clear_privacy_events(self) -> int:
        with self._lock:
            rows = self._conn.execute(
                "SELECT snapshot_path FROM privacy_events WHERE snapshot_path IS NOT NULL"
            ).fetchall()
            cur = self._conn.execute("DELETE FROM privacy_events")
            self._conn.commit()
            deleted = cur.rowcount

        alerts_dir = get_alerts_dir().resolve()
        for r in rows:
            snap = r["snapshot_path"]
            if snap:
                p = Path(snap)
                try:
                    if p.exists() and p.resolve().parent == alerts_dir:
                        p.unlink(missing_ok=True)
                except OSError:
                    pass
        return deleted

    def purge_expired_snapshots(self, max_age_hours: int = 24) -> int:
        """Delete alert snapshot files older than max_age_hours and clear DB references."""
        cutoff = datetime.now(timezone.utc) - timedelta(hours=max_age_hours)
        purged = 0
        with self._lock:
            rows = self._conn.execute(
                "SELECT event_id, snapshot_path, created_at FROM privacy_events WHERE snapshot_path IS NOT NULL"
            ).fetchall()
            expired_ids: list[int] = []
            expired_paths: list[str] = []
            for r in rows:
                try:
                    created_dt = datetime.fromisoformat(str(r["created_at"]))
                    if created_dt.tzinfo is None:
                        created_dt = created_dt.replace(tzinfo=timezone.utc)
                    else:
                        created_dt = created_dt.astimezone(timezone.utc)
                except ValueError:
                    continue
                if created_dt < cutoff:
                    expired_ids.append(int(r["event_id"]))
                    expired_paths.append(str(r["snapshot_path"]))

            if expired_ids:
                placeholders = ",".join("?" for _ in expired_ids)
                self._conn.execute(
                    f"UPDATE privacy_events SET snapshot_path = NULL WHERE event_id IN ({placeholders})",
                    tuple(expired_ids),
                )
                self._conn.commit()

        for snap_path in expired_paths:
            p = Path(snap_path)
            try:
                if p.exists():
                    p.unlink(missing_ok=True)
                    purged += 1
            except OSError:
                pass
        return purged

    def get_dashboard_stats(self, live_masked_count: int = 0) -> dict[str, int]:
        today_prefix = datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d")
        with self._lock:
            today_blocked = int(
                self._conn.execute(
                    """
                    SELECT COUNT(*) FROM privacy_events
                    WHERE event_type IN ('peeking_l1', 'peeking_l2', 'peeking_l3', 'blacklist_alert')
                      AND created_at LIKE ?
                    """,
                    (f"{today_prefix}%",),
                ).fetchone()[0]
            )
            export_masked = int(
                self._conn.execute(
                    "SELECT COALESCE(SUM(stranger_count), 0) FROM privacy_events WHERE event_type = 'mosaic_export'"
                ).fetchone()[0]
            )
            total_identities = int(self._conn.execute("SELECT COUNT(*) FROM identities").fetchone()[0])
            enabled_identities = int(
                self._conn.execute("SELECT COUNT(*) FROM identities WHERE enabled = 1").fetchone()[0]
            )
        return {
            "today_blocked": today_blocked,
            "total_masked_people": export_masked + live_masked_count,
            "total_identities": total_identities,
            "enabled_identities": enabled_identities,
        }

    def get_weekly_audit_summary(self, days: int = 7) -> list[dict[str, Any]]:
        """Aggregate daily peeking interceptions and privacy masking counts for the last N days."""
        n_days = max(1, min(30, int(days)))
        today = datetime.now(timezone.utc).astimezone().date()
        weekdays = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
        dates = [today - timedelta(days=offset) for offset in range(n_days - 1, -1, -1)]
        start_prefix = dates[0].isoformat()

        buckets: dict[str, dict[str, int]] = {
            d.isoformat(): {"peeking_count": 0, "masked_count": 0} for d in dates
        }
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT substr(created_at, 1, 10) AS day_key,
                       event_type,
                       stranger_count
                FROM privacy_events
                WHERE substr(created_at, 1, 10) >= ?
                """,
                (start_prefix,),
            ).fetchall()

        for r in rows:
            day_key = str(r["day_key"])
            if day_key not in buckets:
                continue
            ev_type = str(r["event_type"])
            if ev_type == "mosaic_export":
                buckets[day_key]["masked_count"] += max(0, int(r["stranger_count"]))
            elif ev_type in ("peeking_l1", "peeking_l2", "peeking_l3", "blacklist_alert"):
                buckets[day_key]["peeking_count"] += 1

        summary: list[dict[str, Any]] = []
        for d in dates:
            key = d.isoformat()
            label = "今天" if d == today else weekdays[d.weekday()]
            summary.append(
                {
                    "date": key,
                    "label": label,
                    "peeking_count": buckets[key]["peeking_count"],
                    "masked_count": buckets[key]["masked_count"],
                }
            )
        return summary

    def export_events_csv(self) -> bytes:
        """Return UTF-8-SIG encoded CSV bytes for Excel compatibility."""
        events, _ = self.list_privacy_events(limit=2000, offset=0)
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["事件ID", "事件类型", "陌生人/打码人数", "执行动作", "抓拍文件", "是否已处理", "发生时间"])
        for ev in events:
            writer.writerow(
                [
                    ev["event_id"],
                    ev["event_type"],
                    ev["stranger_count"],
                    ev["action_taken"],
                    Path(ev["snapshot_path"]).name if ev["snapshot_path"] else "",
                    "是" if ev["handled"] else "否",
                    ev["created_at"],
                ]
            )
        return buf.getvalue().encode("utf-8-sig")

    # ------------------------------------------------------------------
    # App settings persistence
    # ------------------------------------------------------------------
    def get_settings(self) -> AppSettings:
        defaults = AppSettings().model_dump()
        with self._lock:
            rows = self._conn.execute("SELECT key, value FROM app_settings").fetchall()
        for r in rows:
            key = str(r["key"])
            if key in defaults:
                try:
                    defaults[key] = json.loads(str(r["value"]))
                except json.JSONDecodeError:
                    continue
        return AppSettings.model_validate(defaults)

    def update_settings(self, patch: AppSettingsPatch | dict[str, Any]) -> AppSettings:
        updates = (
            patch.model_dump(exclude_none=True)
            if isinstance(patch, AppSettingsPatch)
            else {k: v for k, v in patch.items() if v is not None}
        )
        current = self.get_settings().model_dump()
        for k, v in updates.items():
            if k in current:
                current[k] = v
        validated = AppSettings.model_validate(current)
        now = _now_iso()
        with self._lock:
            for k in updates:
                if k in AppSettings.model_fields:
                    self._conn.execute(
                        """
                        INSERT INTO app_settings (key, value, updated_at)
                        VALUES (?, ?, ?)
                        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                        """,
                        (k, json.dumps(getattr(validated, k), ensure_ascii=False), now),
                    )
            self._conn.commit()
        return validated
