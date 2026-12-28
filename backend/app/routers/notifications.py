"""The signed-in user's notifications and notification preferences.

Notifications are created by the background notifier (app/services/notifier.py).
The backend uses the service-role key, so every query filters by the user's id.

A deleted notification is only marked (`dismissed_at`, supabase_notifications_dismissed.sql) and
never shown again. Its row stays until the notifier's clean-up, so the same event isn't sent twice.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Annotated, Any, cast

from fastapi import APIRouter, Depends, HTTPException, Path, Query, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from starlette.concurrency import run_in_threadpool

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.database import supabase
from app.routers.admin import verify_moderator
from app.services import match_watches, push_devices, push_sender, web_push
from app.services.community_invites import HELLO, MATCH_INVITE, MENTION, TALKING
from app.services.football import FootballService, get_football_service
from app.services.notifier import DEFAULT_PREFS
from app.services.providers import ProviderError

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
    rows = cast(list[dict[str, Any]], resp.data or [])
    # Kick-offs saved in 2026 end with a note about late scores. They are gone after 60 days, then this can go too.
    return [{**r, "body": re.sub(r"( · live now) \(.*\)$", r"\1", r["body"] or "")} if r["kind"] == "match_reminder" else r for r in rows]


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


# -- "Notify me" matches ------------------------------------------------------------------------
MatchId = Annotated[int, Path(ge=1, lt=2**63)]


@router.get("/matches", status_code=status.HTTP_200_OK)
def list_my_matches(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """The matches this person chose "Notify me" for, by kick-off."""
    try:
        return {"matches": match_watches.mine(current_user["id"]), "limit": match_watches.LIMIT}
    except Exception as exc:
        raise _db_error(exc) from exc


@router.put("/matches/{match_id}", status_code=status.HTTP_200_OK)
async def add_my_match(
    match_id: MatchId, current_user: dict[str, Any] = Depends(get_current_user), svc: FootballService = Depends(get_football_service)
) -> dict[str, Any]:
    """Alerts about a match: 1 hour and 15 minutes before kick-off, at kick-off, for goals and at full time. What is saved about it comes from
    the football data. 409 with 20 matches already, 410 if it is over, 404 if there is no such match."""
    try:
        return {"match": await match_watches.add(svc, current_user["id"], match_id)}
    except match_watches.ListFull as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, f"You can get alerts for up to {match_watches.LIMIT} matches. Turn one off first.") from exc
    except match_watches.MatchOver as exc:
        raise HTTPException(status.HTTP_410_GONE, "This match is over.") from exc
    except ProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.public_message) from exc
    except Exception as exc:
        raise _db_error(exc) from exc


@router.delete("/matches/{match_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_my_match(match_id: MatchId, current_user: dict[str, Any] = Depends(get_current_user)) -> None:
    try:
        match_watches.remove(current_user["id"], match_id)
    except Exception as exc:
        raise _db_error(exc) from exc


@router.post("/test", status_code=status.HTTP_201_CREATED)
async def send_test(current_user: dict[str, Any] = Depends(verify_moderator)) -> dict[str, Any]:
    """A notification to check that the bell and browser pop-ups work. For moderators and admins."""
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


# -- phones and computers (Web Push) -----------------------------------------------------------------------------------
DeviceId = Annotated[int, Path(ge=1, lt=2**63)]
_adds, _tests = RateLimiter(30, 60), RateLimiter(5, 60)


class PushKeysIn(BaseModel):
    p256dh: str = Field(..., max_length=200)
    auth: str = Field(..., max_length=100)


class DeviceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    endpoint: str = Field(..., max_length=2000, description="The address that the browser gives for this device.")
    keys: PushKeysIn
    device: str = Field(..., max_length=60, description='What it is, for the list: "Chrome on Android".')


class DeviceOffIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    endpoint: str = Field(..., max_length=2000)


def _push_error(exc: Exception) -> HTTPException:
    if isinstance(exc, push_devices.NotReady):
        return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Notifications on devices aren’t ready yet.")
    logger.error("Push error: %s", type(exc).__name__)  # not its text: it could have an address in it
    return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "That didn’t work right now. Please try again in a moment.")


@router.get("/devices", status_code=status.HTTP_200_OK)
def list_my_devices(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """This person's devices, the latest first, never their addresses. `key`: what a browser needs to turn itself on, or null while
    notifications on devices aren't set up. `on`: whether an admin has them switched on for everyone, `ask`: whether the page may ask people to
    turn them on."""
    ours = web_push.keys()
    try:
        devices, settings = push_devices.mine(current_user["id"]), push_devices.settings()
    except push_devices.NotReady:
        return {"key": None, "on": True, "ask": True, "devices": []}
    except Exception as exc:
        raise _push_error(exc) from exc
    return {"key": ours.public if ours else None, "on": settings["on"], "ask": settings["ask"], "devices": devices}


@router.post("/devices", status_code=status.HTTP_201_CREATED)
def add_my_device(body: DeviceIn, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, int]:
    """Turn a device on for this person, or bring it up to date. It is then off for whoever used it before. Only addresses of the push
    services of Google, Apple, Mozilla and Microsoft (422 otherwise). With more than 10, the one unused for longest goes."""
    if web_push.keys() is None:
        raise _push_error(push_devices.NotReady())
    if not _adds.allow(current_user["id"]):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many tries. Please wait a minute.")
    try:
        return {"id": push_devices.add(current_user["id"], body.endpoint, body.keys.p256dh, body.keys.auth, body.device)}
    except web_push.BadDevice as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "This browser uses a push service that we don’t know.") from exc
    except Exception as exc:
        raise _push_error(exc) from exc


@router.post("/devices/off", status_code=status.HTTP_200_OK)
def turn_my_device_off(body: DeviceOffIn, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, bool]:
    """The device that asks, by its address: when it is turned off, and when its person signs out. `removed`: false if it wasn't in the list
    any more."""
    try:
        return {"removed": push_devices.remove(current_user["id"], address=body.endpoint)}
    except push_devices.NotReady:
        return {"removed": False}
    except Exception as exc:
        raise _push_error(exc) from exc


@router.post("/devices/all-off", status_code=status.HTTP_204_NO_CONTENT)
def remove_my_devices(current_user: dict[str, Any] = Depends(get_current_user)) -> None:
    """All of them: for signing out everywhere."""
    try:
        push_devices.remove(current_user["id"])
    except push_devices.NotReady:
        return
    except Exception as exc:
        raise _push_error(exc) from exc


@router.delete("/devices/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_my_device(device_id: DeviceId, current_user: dict[str, Any] = Depends(get_current_user)) -> None:
    try:
        push_devices.remove(current_user["id"], device_id)
    except Exception as exc:
        raise _push_error(exc) from exc


@router.post("/devices/{device_id}/test", status_code=status.HTTP_204_NO_CONTENT)
async def test_my_device(device_id: DeviceId, current_user: dict[str, Any] = Depends(verify_moderator)) -> None:
    """For moderators and admins: a notification for this device only, also while they are switched off for everyone. 502 with the reason if its push service
    doesn't take it, 410 if there is no such device any more."""
    if not _tests.allow(current_user["id"]):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Please wait a minute before the next test.")
    sender = push_sender.sender()
    try:
        device = await run_in_threadpool(push_devices.one, current_user["id"], device_id)
        if sender is None:
            raise push_devices.NotReady()
    except Exception as exc:
        raise _push_error(exc) from exc
    result, problem = await sender.send(device, push_sender.TEST, 600, True) if device else ("gone", None)
    if result == "gone":
        raise HTTPException(status.HTTP_410_GONE, "This device can’t be reached any more. Turn its notifications on again.")
    if result == "failed":
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, problem)
