"""News on /admin: the switch, how the source answers, and hiding headlines. Admins only, also while it is switched off."""

from __future__ import annotations

import logging
from typing import Any, Awaitable

from fastapi import APIRouter, Depends, HTTPException, Path, status
from pydantic import BaseModel, ConfigDict, StrictBool

from app.core.security import forget_user
from app.routers.admin import verify_admin_user
from app.services import news, roles
from app.services.football import FootballService, get_football_service
from app.services.news import News

router = APIRouter(dependencies=[Depends(verify_admin_user)])
logger = logging.getLogger(__name__)


def ours(svc: FootballService = Depends(get_football_service)) -> News:
    if not news.enabled():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="There is no news in demo mode.")
    return news.news(svc)


async def _done(work: Awaitable[None], admin: dict[str, Any]) -> None:
    try:
        await work
    except roles.NotAnAdmin as exc:
        forget_user(admin["id"])
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin privileges required.") from exc
    except news.TooSoon as exc:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="It was loaded a moment ago. Wait a minute.") from exc
    except news.NoSuchHeadline as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That headline is no longer there.") from exc
    except Exception as exc:
        logger.error("Admin news error (%s)", type(exc).__name__)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="That didn’t work. Please try again in a minute.") from exc


@router.get("", status_code=status.HTTP_200_OK)
async def get_panel(admin: dict[str, Any] = Depends(verify_admin_user), svc: FootballService = Depends(get_football_service)) -> dict[str, Any]:
    """`ready`: false in demo mode, then there is nothing else. `on`, `sources` (when each last answered, how many headlines it gave, how many
    of them were left out, and the problem if the last try failed), how many are `shown`, and the `latest` 20."""
    if not news.enabled():
        return {"ready": False}
    desk = news.news(svc)
    await _done(desk.read(), admin)
    return {"ready": True, **desk.panel()}


class SwitchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    on: StrictBool


@router.put("", status_code=status.HTTP_200_OK)
async def set_news(request: SwitchIn, admin: dict[str, Any] = Depends(verify_admin_user), desk: News = Depends(ours)) -> dict[str, bool]:
    """On or off for everyone, at once. It is in the moderation log."""
    await _done(desk.switch(admin["id"], request.on), admin)
    return {"on": request.on}


@router.post("/load", status_code=status.HTTP_200_OK)
async def load_now(admin: dict[str, Any] = Depends(verify_admin_user), desk: News = Depends(ours)) -> dict[str, bool]:
    """Load the headlines now, at most once a minute. Visitors still see nothing while it is switched off."""
    await _done(desk.load_now(), admin)
    return {"loaded": True}


@router.post("/headlines/{key}/hide", status_code=status.HTTP_204_NO_CONTENT)
async def hide(key: str = Path(pattern="^[0-9a-f]{16}$"), admin: dict[str, Any] = Depends(verify_admin_user), desk: News = Depends(ours)) -> None:
    """Nobody sees this headline any more. It is in the moderation log, without its text."""
    await _done(desk.hide(admin["id"], key), admin)
