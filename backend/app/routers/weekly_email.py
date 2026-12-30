"""The weekly email: a person's choice, and the links in it, which work without signing in."""

from __future__ import annotations

import logging
import re
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, ConfigDict, Field

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.services import weekly_choices, weekly_email, weekly_mail
from app.services.weekly_choices import OFF, NotReady

router = APIRouter()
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


def unavailable(exc: Exception) -> HTTPException:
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
        raise unavailable(exc) from exc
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
        raise unavailable(exc) from exc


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
        raise unavailable(exc) from exc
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
