"""The signed-in user's notifications and notification preferences.

Notifications are created by the background notifier (app/services/notifier.py).
The backend uses the service-role key, so every query filters by the user's id.

A deleted notification is only marked (`dismissed_at`, supabase_notifications_dismissed.sql) and
never shown again. Its row stays until the notifier's clean-up, so the same event isn't sent twice.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, cast

from fastapi import APIRouter, Depends, HTTPException, Path, Query, status
from pydantic import BaseModel, Field, field_validator
from starlette.concurrency import run_in_threadpool

from app.core.security import get_current_user
from app.database import supabase
from app.services.community_invites import HELLO, MATCH_INVITE, MENTION, TALKING
from app.services.notifier import DEFAULT_PREFS

router = APIRouter()
logger = logging.getLogger(__name__)

PREFS = {**DEFAULT_PREFS, MATCH_INVITE: True, MENTION: True, TALKING: True, HELLO: True}  # Community's: the notifier doesn't send these
_COLUMNS = "id, kind, title, body, link, image, data, created_at, read_at"


class ReadIn(BaseModel):
    ids: list[int] | None = Field(default=None, max_length=200, description="Omit to mark everything read.")


class PrefsIn(BaseModel):
    prefs: dict[str, bool]

    @field_validator("prefs")
    @classmethod
    def known_kinds(cls, value: dict[str, bool]) -> dict[str, bool]:
        unknown = set(value) - set(PREFS)
        if unknown:
            raise ValueError(f"Unknown notification types: {', '.join(sorted(unknown))}")
        return value


def _db_error(exc: Exception) -> HTTPException:
    logger.error("Notifications error: %s", exc, exc_info=True)
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Notifications aren't available right now. Please try again in a moment.",
    )


def _unread_count(user_id: str) -> int:
    resp = (
        supabase.table("notifications").select("id", count="exact")
        .eq("user_id", user_id).is_("read_at", "null").is_("dismissed_at", "null").limit(1).execute()
    )
    return int(resp.count or 0)


def _list(user_id: str, limit: int, unread_only: bool) -> list[dict[str, Any]]:
    query = supabase.table("notifications").select(_COLUMNS).eq("user_id", user_id).is_("dismissed_at", "null")
    if unread_only:
        query = query.is_("read_at", "null")
    resp = query.order("created_at", desc=True).order("id", desc=True).limit(limit).execute()
    return cast(list[dict[str, Any]], resp.data or [])


def _prefs(user_id: str) -> dict[str, bool]:
    resp = supabase.table("notification_prefs").select("prefs").eq("user_id", user_id).limit(1).execute()
    saved = (resp.data or [{}])[0].get("prefs")
    saved = saved if isinstance(saved, dict) else {}
    return {**PREFS, **{k: bool(v) for k, v in saved.items() if k in PREFS}}


@router.get("/", status_code=status.HTTP_200_OK)
async def list_notifications(
    limit: int = Query(20, ge=1, le=50),
    unread_only: bool = False,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Newest first, plus the total number of unread notifications."""
    user_id = current_user["id"]
    try:
        items = await run_in_threadpool(_list, user_id, limit, unread_only)
        unread = await run_in_threadpool(_unread_count, user_id)
    except Exception as exc:
        raise _db_error(exc) from exc
    return {"notifications": items, "unread": unread}


@router.post("/read", status_code=status.HTTP_200_OK)
async def mark_read(body: ReadIn, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, int]:
    user_id = current_user["id"]
    now = datetime.now(timezone.utc).isoformat()

    def update() -> None:
        query = supabase.table("notifications").update({"read_at": now}).eq("user_id", user_id).is_("read_at", "null")
        if body.ids is not None:
            if not body.ids:
                return
            query = query.in_("id", body.ids)
        query.execute()

    try:
        await run_in_threadpool(update)
        unread = await run_in_threadpool(_unread_count, user_id)
    except Exception as exc:
        raise _db_error(exc) from exc
    return {"unread": unread}


@router.delete("/{notification_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_notification(
    notification_id: int = Path(..., ge=1),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> None:
    now = datetime.now(timezone.utc).isoformat()
    # Also read: likes and replies are added to an unread notification, and must start a new one after this.
    dismissed = {"dismissed_at": now, "read_at": now}
    try:
        await run_in_threadpool(
            lambda: supabase.table("notifications").update(dismissed)
            .eq("user_id", current_user["id"]).eq("id", notification_id).execute()
        )
    except Exception as exc:
        raise _db_error(exc) from exc


@router.get("/preferences", status_code=status.HTTP_200_OK)
async def get_preferences(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    try:
        prefs = await run_in_threadpool(_prefs, current_user["id"])
    except Exception as exc:
        raise _db_error(exc) from exc
    return {"prefs": prefs}


@router.put("/preferences", status_code=status.HTTP_200_OK)
async def update_preferences(body: PrefsIn, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    user_id = current_user["id"]
    try:
        current = await run_in_threadpool(_prefs, user_id)
        merged = {**current, **body.prefs}
        await run_in_threadpool(
            lambda: supabase.table("notification_prefs").upsert(
                {"user_id": user_id, "prefs": merged, "updated_at": datetime.now(timezone.utc).isoformat()},
                on_conflict="user_id",
            ).execute()
        )
    except Exception as exc:
        raise _db_error(exc) from exc
    return {"prefs": merged}


@router.post("/test", status_code=status.HTTP_201_CREATED)
async def send_test(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """A notification to check that the bell and browser pop-ups work."""
    now = datetime.now(timezone.utc)
    row = {
        "user_id": current_user["id"],
        "kind": "system",
        "title": "Notifications are working",
        "body": "You'll get updates here about the clubs, national teams and players you follow.",
        "link": "/notifications",
        "data": {},
        "dedupe_key": f"test:{now.timestamp()}",
    }
    try:
        resp = await run_in_threadpool(lambda: supabase.table("notifications").insert(row).execute())
    except Exception as exc:
        raise _db_error(exc) from exc
    saved = (resp.data or [row])[0]
    return {k: saved.get(k) for k in ("id", "kind", "title", "body", "link", "image", "data", "created_at", "read_at")}
