"""The matches people chose "Notify me" for (match_watches, supabase_live_alerts.sql): at most 20 each, on every device.

What is saved about a match comes from the football data, never from the browser. The notifier follows moved kick-offs and drops matches
that are over; one that is never played goes 7 days after its kick-off.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any, Awaitable, Callable

from starlette.concurrency import run_in_threadpool

from app.database import supabase
from app.services import match_alerts
from app.services.football import FootballService
from app.services.providers import ProviderError, ProviderNotFound

logger = logging.getLogger(__name__)

LIMIT = 20  # match_watch_add in the database refuses more
KEEP = timedelta(days=7)
CHECKS = 5  # old ones looked up in a day


class ListFull(Exception):
    pass


class MatchOver(Exception):
    pass


def _name(team: dict[str, Any] | None) -> str:
    return (team or {}).get("short_name") or (team or {}).get("name") or "TBD"


def mine(user_id: str) -> list[dict[str, Any]]:
    columns = "match_id, kickoff, home, away, competition"
    rows = supabase.table("match_watches").select(columns).eq("user_id", user_id).order("kickoff").order("match_id").execute().data
    return [{"id": r["match_id"], **{k: r[k] for k in ("kickoff", "home", "away", "competition")}} for r in rows]


async def add(svc: FootballService, user_id: str, match_id: int) -> dict[str, Any]:
    """Raises ListFull, MatchOver, or a ProviderError if the football data doesn't answer or doesn't know the match."""
    match = svc.cached_match(match_id) or await svc.match(match_id)
    if match["status"] == "finished":
        raise MatchOver()
    row = {"kickoff": match["utc_date"], "home": _name(match["home_team"]), "away": _name(match["away_team"]), "competition": (match["competition"] or {}).get("name")}
    new = {"viewer": user_id, "match": match_id, "starts": row["kickoff"], "home_name": row["home"], "away_name": row["away"], "competition_name": row["competition"]}
    if not await run_in_threadpool(lambda: supabase.rpc("match_watch_add", new).execute().data):
        raise ListFull()
    return {"id": match_id, **row}


def remove(user_id: str, match_id: int) -> None:
    supabase.table("match_watches").delete().eq("user_id", user_id).eq("match_id", match_id).execute()


def follow(matches: list[dict[str, Any]]) -> None:
    """New kick-off times and names, for everyone who waits for one of these matches. Raises match_alerts.NotReady."""
    rows = [
        {"match_id": m["id"], "kickoff": m["utc_date"], "home": _name(m["home_team"]), "away": _name(m["away_team"]), "competition": (m["competition"] or {}).get("name")}
        for m in matches
    ]
    match_alerts._rpc("match_watches_follow", {"matches": rows})


def _drop(match_id: int, before: datetime) -> None:
    supabase.table("match_watches").delete().eq("match_id", match_id).lt("kickoff", before.isoformat()).execute()


async def drop_old(svc: FootballService, now: datetime, pause: Callable[[], Awaitable[None]]) -> None:
    """Once a day. Those with a kick-off more than 7 days ago go, unless the football data has a new date for the match by now."""
    limit = (now - KEEP).isoformat()

    def old() -> list[int]:
        rows = supabase.table("match_watches").select("match_id").lt("kickoff", limit).order("match_id").limit(1000).execute().data
        return sorted({r["match_id"] for r in rows})[:CHECKS]

    for match_id in await run_in_threadpool(old):
        await pause()
        try:
            match, stale = await svc.match_now(match_id)
        except ProviderNotFound:
            match, stale = None, False
        except ProviderError:
            continue  # tomorrow
        if match and not stale and match["status"] != "finished" and match["utc_date"] and datetime.fromisoformat(match["utc_date"]) >= now - KEEP:
            await run_in_threadpool(follow, [match])
        else:
            before = now - KEEP * (2 if stale else 1)  # an old copy, because it doesn't answer or doesn't know the match any more: wait for longer
            await run_in_threadpool(_drop, match_id, before)
