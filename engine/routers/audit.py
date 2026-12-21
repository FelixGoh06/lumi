"""Audit log query, 24h snapshot purge, clear, and UTF-8-SIG CSV export router."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response

from engine.state import EngineRuntime

router = APIRouter(prefix="/api/audit", tags=["audit"])


def _get_runtime(request: Request) -> EngineRuntime:
    return request.app.state.runtime


@router.get("/events")
def list_events(
    request: Request,
    event_type: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    rt = _get_runtime(request)
    items, total = rt.db.list_privacy_events(event_type=event_type or None, limit=limit, offset=offset)
    return {"items": items, "total": total, "limit": limit, "offset": offset}


@router.get("/recognitions")
def list_recognitions(request: Request, limit: int = Query(default=50, ge=1, le=200)) -> list[dict[str, Any]]:
    return _get_runtime(request).db.list_recognition_logs(limit=limit)


@router.post("/purge-expired")
def purge_expired(request: Request) -> dict[str, int]:
    rt = _get_runtime(request)
    purged = rt.db.purge_expired_snapshots(max_age_hours=24)
    return {"purged": purged}


@router.delete("/events/{event_id}")
def delete_event(event_id: int, request: Request) -> dict[str, bool]:
    rt = _get_runtime(request)
    if not rt.db.delete_privacy_event(event_id):
        raise HTTPException(status_code=404, detail="Event not found")
    return {"deleted": True}


@router.delete("/events")
def clear_events(request: Request) -> dict[str, int]:
    rt = _get_runtime(request)
    deleted = rt.db.clear_privacy_events()
    return {"deleted": deleted}


@router.get("/weekly-summary")
def weekly_summary(request: Request, days: int = Query(default=7, ge=1, le=30)) -> list[dict[str, Any]]:
    return _get_runtime(request).db.get_weekly_audit_summary(days=days)


@router.get("/export-csv")
def export_csv(request: Request) -> Response:
    rt = _get_runtime(request)
    data = rt.db.export_events_csv()
    return Response(
        content=data,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="lumi_audit_log.csv"',
            "Cache-Control": "no-store",
        },
    )
