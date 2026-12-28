"""Fan vs AI prediction league endpoints (see services/league.py)."""

from __future__ import annotations

import asyncio
import logging
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, model_validator
from starlette.concurrency import run_in_threadpool

from app.core import rate_limit
from app.core.security import get_current_user
from app.ml.club_elo import outcome_of
from app.services import league, profiles
from app.services.football import get_football_service
from app.services.notifier import deliver_to_users, league_events
from app.services.providers import ProviderError

router = APIRouter()
logger = logging.getLogger(__name__)

PICKS_PER_MINUTE = 30
_recent_picks: dict[str, deque[float]] = defaultdict(deque)
LATE_GRADE_EVERY_SECONDS = 30
_late_grading = asyncio.Lock()
_late: dict[str, float] = {"at": float("-inf")}
_UNAVAILABLE = "The prediction league isn't available right now. Please try again in a moment."


class PickRequest(BaseModel):
    """A result pick, optionally with the exact score (which must fit the result)."""

    model_config = ConfigDict(extra="forbid")

    external_match_id: int
    pick: Literal["home", "draw", "away"] | None = None
    home_goals: int | None = Field(default=None, ge=0, le=20)
    away_goals: int | None = Field(default=None, ge=0, le=20)

    @model_validator(mode="after")
    def _consistent(self) -> "PickRequest":
        if (self.home_goals is None) != (self.away_goals is None):
            raise ValueError("Give both scores or neither.")
        if self.home_goals is not None:
            from_score = outcome_of(self.home_goals, self.away_goals)
            if self.pick not in (None, from_score):
                raise ValueError("The score doesn't match the picked result.")
            self.pick = from_score
        if self.pick is None:
            raise ValueError("Pick a result or a score.")
        return self


def _allow_pick(user_id: str) -> bool:
    """At most PICKS_PER_MINUTE pick saves per user per minute (per worker process)."""
    return rate_limit.allow(_recent_picks, user_id, PICKS_PER_MINUTE, 60)


def _unavailable(exc: Exception, step: str) -> HTTPException:
    """A friendly 503 for the user; the cause goes to the server log only."""
    logger.error("League %s failed: %r", step, exc, exc_info=exc)
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=_UNAVAILABLE)


@router.get("/fixtures", status_code=status.HTTP_200_OK)
async def league_fixtures(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Open fixtures for the next week, with your pick and the model's."""
    now = datetime.now(timezone.utc)
    today = now.date()
    try:
        data = await get_football_service().matches(
            today, today + timedelta(days=league.LOOKAHEAD_DAYS), list(league.LEAGUE_COMPETITIONS), "scheduled"
        )
    except ProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.public_message) from exc
    matches = [m for m in data["matches"] if not league.is_locked(m, now)]
    ids = [m["id"] for m in matches]
    try:
        model = await run_in_threadpool(league.ensure_model_picks, matches, now)
        mine = await run_in_threadpool(league.user_picks_for, current_user["id"], ids)
    except Exception as exc:
        raise _unavailable(exc, "fixtures") from exc
    return {
        "fixtures": [
            {
                "match": m,
                "you": league.pick_view(mine.get(m["id"])),
                "model": _model_view(model.get(m["id"])),
            }
            for m in matches
        ],
        "meta": data["meta"],
    }


def _model_view(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if row is None:
        return None
    return {
        **league.pick_view(row),
        "probabilities": {"home": row["win_prob_home"], "draw": row["draw_prob"], "away": row["win_prob_away"]},
        "explanation": row["explanation"],
        "model": row["model"],
    }


@router.post("/picks", status_code=status.HTTP_200_OK)
async def save_league_pick(request: PickRequest, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Save or change your pick. Locked at kick-off (checked here and by the database)."""
    if not _allow_pick(current_user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many picks at once. Try again in a minute.")
    try:
        match = await get_football_service().match(request.external_match_id)
    except ProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.public_message) from exc
    if (match.get("competition") or {}).get("code") not in league.LEAGUE_COMPETITIONS:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="This match is not part of the league.")
    now = datetime.now(timezone.utc)
    if league.is_locked(match, now):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Picks are locked: this match has kicked off.")
    try:
        row = await run_in_threadpool(
            league.save_pick, current_user["id"], match, request.pick, request.home_goals, request.away_goals
        )
        await run_in_threadpool(league.ensure_model_picks, [match], now)
    except league.PickLocked as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Picks are locked: this match has kicked off.") from exc
    except Exception as exc:
        raise _unavailable(exc, "pick save") from exc
    try:  # without this row (made when they first open their profile) the leaderboard hides their name
        await run_in_threadpool(profiles.get_or_create, current_user)
    except Exception as exc:
        logger.warning("League: no profile row for a player (%r)", exc)
    return {"external_match_id": match["id"], **league.pick_view(row)}


async def _grade_late(now: datetime) -> None:
    """Grade finished matches the notifier hasn't reached yet, and tell those users.
    Best effort: the notifier grades them too, so a failure here never fails the page.
    The page asks for two things at once: one of them grades, and the other waits for it."""
    async with _late_grading:
        if time.monotonic() - _late["at"] < LATE_GRADE_EVERY_SECONDS:
            return
        try:
            graded = await league.grade_late(get_football_service(), now)
            if graded:
                await run_in_threadpool(deliver_to_users, league_events(graded))
        except Exception as exc:
            logger.warning("League late grading failed: %r", exc, exc_info=exc)
        _late["at"] = time.monotonic()


@router.get("/leaderboard", status_code=status.HTTP_200_OK)
async def league_leaderboard(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Standings ranked by points per graded pick, including the FIFA-IQ model."""
    now = datetime.now(timezone.utc)
    await _grade_late(now)
    try:
        return await run_in_threadpool(league.leaderboard, current_user["id"], now)
    except Exception as exc:
        raise _unavailable(exc, "leaderboard") from exc


@router.get("/me", status_code=status.HTTP_200_OK)
async def league_me(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """You vs the model on your matches (None if it can't be loaded), and last round's matches.
    Season totals come from /leaderboard, which the page loads alongside this."""
    now = datetime.now(timezone.utc)
    uid = current_user["id"]
    await _grade_late(now)
    try:
        duel = await run_in_threadpool(league.head_to_head, uid, now)
    except Exception as exc:  # e.g. supabase_league_fairness.sql missing: the rest of the page still works
        logger.error("League head-to-head failed: %r", exc, exc_info=exc)
        duel = None
    try:
        teams = await get_football_service().saved_teams(league.LEAGUE_COMPETITIONS)
        last = await run_in_threadpool(league.last_round, uid, now, teams)
    except Exception as exc:
        raise _unavailable(exc, "last round") from exc
    return {"head_to_head": duel, "last_round": last}

