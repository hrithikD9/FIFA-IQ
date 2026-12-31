"""News for everyone, also without signing in. While it is switched off, every request gets the same "not available" answer."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status

from app.services import news
from app.services.football import FootballService, get_football_service
from app.services.news import Answer, News

router = APIRouter()


def ours(svc: FootballService = Depends(get_football_service)) -> News:
    if not news.is_on():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="News isn’t available.")
    return news.news(svc)


def _send(request: Request, answer: Answer) -> Response:
    """Browsers ask each time, and get an empty 304 if nothing has changed."""
    headers = {"ETag": answer.etag, "Cache-Control": "no-cache", "Vary": "Accept-Encoding"}
    known = [tag.strip().removeprefix("W/") for tag in request.headers.get("If-None-Match", "").split(",")]
    if answer.etag.removeprefix("W/") in known:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    accepted = [part.partition(";") for part in request.headers.get("Accept-Encoding", "").lower().split(",")]
    if any(name.strip() == "gzip" and how.replace(" ", "") not in ("q=0", "q=0.0") for name, _, how in accepted):
        return Response(answer.small, media_type="application/json", headers={**headers, "Content-Encoding": "gzip"})
    return Response(answer.body, media_type="application/json", headers=headers)


@router.get("", status_code=status.HTTP_200_OK)
async def get_news(
    request: Request,
    show: Literal["all", "club", "transfers", "matches", "injuries"] = "all",
    club: int | None = None,
    page: int = Query(1, ge=1, le=100),
    desk: News = Depends(ours),
) -> Response:
    """20 headlines of the last 7 days, newest first, and whether there are `more`. Those whose age we don't know come last, with `at` null.
    `club`: the reader's favourite club; without one the answer is about the featured club. Page 1 also has `trending`."""
    return _send(request, desk.page(show, club, page))


@router.get("/home", status_code=status.HTTP_200_OK)
async def get_home(request: Request, club: int | None = None, desk: News = Depends(ours)) -> Response:
    """The homepage's tiles: up to 4 headlines each, and numbers of today from Community."""
    return _send(request, desk.home(club))


@router.get("/clubs/{club_id}", status_code=status.HTTP_200_OK)
async def get_club(request: Request, club_id: int, page: int = Query(1, ge=1, le=100), desk: News = Depends(ours)) -> Response:
    """The headlines about one club, the first with its summary."""
    return _send(request, desk.of_club(club_id, page))
