"""The weekly email on /admin: the switch, the numbers, a test to the admin's own address, and the preview. Admins only."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from app.core.security import forget_user
from app.routers.admin import verify_admin_user
from app.routers.weekly_email import unavailable
from app.services import roles, weekly_choices, weekly_email
from app.services.football import get_football_service
from app.services.weekly_choices import NotReady

router = APIRouter(dependencies=[Depends(verify_admin_user)])


def _next_monday(now: datetime) -> str:
    """The date of the next one at 08:00, in UTC."""
    monday = now.date() - timedelta(days=now.weekday())
    return (monday if now < datetime(monday.year, monday.month, monday.day, 8, tzinfo=timezone.utc) else monday + timedelta(days=7)).isoformat()


@router.get("", status_code=status.HTTP_200_OK)
def get_weekly_email() -> dict[str, Any]:
    """Admins only. `ready`: the key is there; without it there is nothing else. `sql`: its file was run. `on`, `next` (a Monday), `problem` (why it
    stopped, and until when) and the numbers of weekly_choices.numbers()."""
    if not weekly_email.enabled():
        return {"ready": False}
    try:
        answer = {"ready": True, "sql": True, "next": _next_monday(datetime.now(timezone.utc)), **weekly_choices.state()}
        try:
            return {**answer, **weekly_choices.numbers()}
        except NotReady:
            return {**answer, "sql": False, "file": weekly_choices.SQL_FILE}
    except Exception as exc:
        raise unavailable(exc) from exc


class SwitchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    on: StrictBool


@router.put("", status_code=status.HTTP_200_OK)
def set_weekly_email(request: SwitchIn, admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, bool]:
    """On or off for everyone. Off: nobody is asked and nothing is sent. Switched on after a Monday, it starts with the next one. It is in the
    moderation log."""
    try:
        if not weekly_email.enabled():
            raise NotReady()
        weekly_choices.switch(admin["id"], request.on)
    except roles.NotAnAdmin as exc:
        forget_user(admin["id"])
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin privileges required.") from exc
    except NotReady as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=f"Run {weekly_choices.SQL_FILE} in Supabase.") from exc
    except Exception as exc:
        raise unavailable(exc) from exc
    return {"on": request.on}


class TestIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    time_zone: str = Field("UTC", max_length=64)


_NOT_SENT = {
    "wait": (status.HTTP_429_TOO_MANY_REQUESTS, "Wait a minute between two tests."),
    "full": (status.HTTP_409_CONFLICT, "All emails of the last 24 hours are used. The others stay free for sign-ups."),
    "gone": (status.HTTP_409_CONFLICT, "Your account has no confirmed email address."),
}


async def _made(work: Any) -> Any:
    """What an admin asked for, or why it can't be made."""
    try:
        return await work
    except weekly_email.NothingToSay as exc:
        detail = f"There is nothing to say about {exc}: no match last week, and none in the next 7 days. Nobody would get an email."
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail) from exc
    except weekly_email.NotNow as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="The matches can’t be loaded at the moment. Please try again in a minute.") from exc
    except NotReady as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=f"Run {weekly_choices.SQL_FILE} in Supabase.") from exc
    except Exception as exc:
        raise unavailable(exc) from exc


def _mailer() -> weekly_email.Mailer:
    if not weekly_email.enabled():
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="BREVO_API_KEY isn’t set on the server.")
    return weekly_email.mailer(get_football_service())


@router.post("/test", status_code=status.HTTP_200_OK)
async def send_test(body: TestIn, admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, str]:
    """This week's email about your favourite club, or Barça, to your own address only. Also while it is switched off. It counts towards the
    emails of 24 hours. If it arrives, a stop is over."""
    result, problem = await _made(_mailer().test(admin, body.time_zone))
    if result in _NOT_SENT:
        code, detail = _NOT_SENT[result]
        raise HTTPException(status_code=code, detail=detail)
    if result != "sent":
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"{problem} It may still arrive." if result == "unknown" else problem)
    return {"result": result}


@router.get("/preview", status_code=status.HTTP_200_OK)
async def preview(time_zone: str = Query("UTC", max_length=64), admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, str]:
    """The same email as `subject` and `html`. Nothing is sent, and its links belong to nobody."""
    mail = await _made(_mailer().preview(admin, time_zone))
    return {"subject": mail.subject, "html": mail.html}
