"""The weekly email: a person's choice, the links in it, which work without signing in, and the controls for admins."""

from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from starlette.concurrency import run_in_threadpool

from app.core.rate_limit import RateLimiter
from app.core.security import forget_user, get_current_user
from app.routers.admin import verify_admin_user
from app.services import roles, weekly_choices, weekly_email, weekly_mail
from app.services.football import get_football_service
from app.services.weekly_choices import OFF, NotReady

router = APIRouter()
admin_router = APIRouter(dependencies=[Depends(verify_admin_user)])
logger = logging.getLogger(__name__)

TOKEN = re.compile(r"[0-9a-f]{64}")
WRONG_LINK = "This link doesn’t work any more. Sign in and look at your notification settings."
_saves = RateLimiter(30, 60)
_wrong = RateLimiter(10, 600)  # tokens that nobody has, for one visitor,
_wrong_all = RateLimiter(1000, 600)  # and for all together


class HideToken(logging.Filter):
    """The address of the one-click route has the token in it, and uvicorn logs every address."""

    _PATH = re.compile(rf"({re.escape(weekly_email.ONE_CLICK)})[^\s?\"]+")

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            record.args = tuple(self._PATH.sub(r"\1***", a) if isinstance(a, str) else a for a in record.args)
        return True


logging.getLogger("uvicorn.access").addFilter(HideToken())


def _unavailable(exc: Exception) -> HTTPException:
    logger.error("Weekly email: %s", type(exc).__name__)
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="The weekly email isn’t available right now. Please try again.")


# -- signed in ----------------------------------------------------------------------------------------------------
class ChoiceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    frequency: Literal["off", "weekly", "monthly"]
    place: Literal["dashboard", "welcome", "settings"] = Field(..., description="Where they chose it. A yes is saved with it.")
    time_zone: str = Field("UTC", max_length=64, description="The browser's, such as Asia/Dhaka. UTC if it isn't a real one.")


@router.get("", status_code=status.HTTP_200_OK)
def get_my_choice(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """`frequency`: off, weekly or monthly. `available`: whether to show the setting. `ask`: it is on, and they have never been asked."""
    if not weekly_email.enabled():
        return {"available": False, "ask": False, "frequency": OFF}
    try:
        mine, on = weekly_choices.choice(current_user["id"]), weekly_choices.state()["on"]
    except NotReady:
        return {"available": False, "ask": False, "frequency": OFF}
    except Exception as exc:
        raise _unavailable(exc) from exc
    frequency = mine["frequency"] if mine else OFF
    return {"available": on or frequency != OFF, "ask": on and mine is None, "frequency": frequency}


@router.put("", status_code=status.HTTP_200_OK)
def set_my_choice(body: ChoiceIn, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, str]:
    """An answer to the question, or the setting. The answer to the question is kept for good; "off" there doesn't stop what is on already."""
    if not _saves.allow(current_user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many changes at once. Try again in a minute.")
    try:
        if not weekly_email.enabled():
            raise NotReady()
        return {"frequency": weekly_choices.choose(current_user["id"], body.frequency, body.place, body.time_zone)}
    except Exception as exc:
        raise _unavailable(exc) from exc


# -- the links in the email ------------------------------------------------------------------------------------------
class LinkIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str = Field(..., max_length=200)
    what: Literal["off", "monthly", "back"]


def _visitor(request: Request) -> str:
    """Behind the host's proxy everybody has its address, so what it says about them counts."""
    said = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    return said[:64] or (request.client.host if request.client else "")


def _use(request: Request, token: str, what: str) -> str | None:
    """The frequency they have now, or None if nobody has this token. Only wrong ones count towards the limit."""
    who = _visitor(request)
    if _wrong.full(who) or _wrong_all.full(""):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many tries. Please wait a few minutes.")
    try:
        found = weekly_choices.by_link(token, what) if TOKEN.fullmatch(token) else None
    except NotReady:
        found = None
    except Exception as exc:
        raise _unavailable(exc) from exc
    if found is None:
        _wrong.allow(who)
        _wrong_all.allow("")
    return found


@router.post("/link", status_code=status.HTTP_200_OK)
def use_link(body: LinkIn, request: Request) -> dict[str, str]:
    """Stop the email, get it once a month, or turn it back on, with the token from a link in it. No sign-in. The answer to a wrong token is
    always the same, whatever the reason."""
    frequency = _use(request, body.token, body.what)
    if frequency is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=WRONG_LINK)
    return {"frequency": frequency}


@router.post("/one-click/{token}", status_code=status.HTTP_200_OK)
def one_click(token: str, request: Request) -> dict[str, bool]:
    """The "Unsubscribe" of mail programs (RFC 8058). The same answer for a wrong token."""
    _use(request, token, OFF)
    return {"ok": True}


@router.get("/one-click/{token}", status_code=status.HTTP_303_SEE_OTHER)
def one_click_page(token: str) -> RedirectResponse:
    """A mail program that opens it as a link gets our page. Opening it changes nothing here, as RFC 8058 wants."""
    link = weekly_mail.links(token).stop if TOKEN.fullmatch(token) else weekly_mail.SETTINGS
    return RedirectResponse(link, status_code=status.HTTP_303_SEE_OTHER)


# -- /admin ------------------------------------------------------------------------------------------------------------
def _next_monday(now: datetime) -> str:
    """The date of the next one at 08:00, in UTC."""
    monday = now.date() - timedelta(days=now.weekday())
    return (monday if now < datetime(monday.year, monday.month, monday.day, 8, tzinfo=timezone.utc) else monday + timedelta(days=7)).isoformat()


@admin_router.get("", status_code=status.HTTP_200_OK)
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
        raise _unavailable(exc) from exc


class SwitchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    on: StrictBool


@admin_router.put("", status_code=status.HTTP_200_OK)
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
        raise _unavailable(exc) from exc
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
        raise _unavailable(exc) from exc


def _mailer() -> weekly_email.Mailer:
    if not weekly_email.enabled():
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="BREVO_API_KEY isn’t set on the server.")
    return weekly_email.mailer(get_football_service())


@admin_router.post("/test", status_code=status.HTTP_200_OK)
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


@admin_router.get("/preview", status_code=status.HTTP_200_OK)
async def preview(time_zone: str = Query("UTC", max_length=64), admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, str]:
    """The same email as `subject` and `html`. Nothing is sent, and its links belong to nobody."""
    mail = await _made(_mailer().preview(admin, time_zone))
    return {"subject": mail.subject, "html": mail.html}
