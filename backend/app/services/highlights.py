"""Homepage highlights: the featured club, the week's biggest matches and top scorers.

Public (the homepage is open to visitors), so the whole result is cached for a
few minutes and every part is built from data the cache warm-up already keeps
fresh. A part that cannot be loaded is returned as null; the page skips it.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import date, timedelta
from typing import Any

from app.services.api_cache import ttl_seconds
from app.services.football import CATALOG_LEAGUES, FEATURED_TEAM_ID, FootballService
from app.services.providers import ProviderError

logger = logging.getLogger(__name__)

BIG_MATCH_COMPETITIONS = (*CATALOG_LEAGUES, "CL")
BIG_MATCH_DAYS = 7
TOP_SCORERS = 5
TABLE_ROWS = 4
CACHE_KEY = "home:highlights"
_PARTS = ("featured", "big_matches", "top_scorers")


def table_positions(standings: dict[str, Any]) -> tuple[dict[int, int], int]:
    """Team id -> league position from the overall table, and the table size."""
    for table in standings.get("tables") or []:
        if table.get("type") in (None, "TOTAL") and table.get("rows"):
            rows = table["rows"]
            return {r["team"]["id"]: r["position"] for r in rows if r.get("team") and r.get("position")}, len(rows)
    return {}, 0


def big_matches(
    matches: list[dict[str, Any]],
    positions: dict[int, tuple[int, int, str]],
    limit: int = 3,
) -> list[dict[str, Any]]:
    """The upcoming matches between the highest-placed teams.

    `positions` maps team id -> (position, table size, league code). A team's
    strength is 1.0 for first place down to ~0 for last; the Champions League
    gets a small bonus. Teams without a known position count as mid-table-low.
    """

    def strength(team: dict[str, Any] | None) -> float:
        pos = positions.get((team or {}).get("id"))
        if not pos:
            return 0.3
        position, size, _ = pos
        return 1 - (position - 1) / max(size, 1)

    ranked = []
    for m in matches:
        code = (m.get("competition") or {}).get("code")
        if m.get("status") != "scheduled" or code not in BIG_MATCH_COMPETITIONS:
            continue
        if not (m.get("home_team") or {}).get("id") or not (m.get("away_team") or {}).get("id"):
            continue
        score = strength(m["home_team"]) + strength(m["away_team"]) + (0.3 if code == "CL" else 0)
        ranked.append((score, m["utc_date"] or "", m))
    ranked.sort(key=lambda x: (-x[0], x[1]))

    out = []
    for score, _, m in ranked[:limit]:
        def place(team: dict[str, Any]) -> dict[str, Any] | None:
            pos = positions.get(team["id"])
            return {"position": pos[0], "league": pos[2]} if pos else None

        out.append({"match": m, "home_place": place(m["home_team"]), "away_place": place(m["away_team"]), "score": round(score, 3)})
    return out


def top_scorers(lists: list[dict[str, Any]], limit: int = TOP_SCORERS) -> list[dict[str, Any]]:
    """The leading scorers across several competitions (goals, then fewer games)."""
    rows = []
    for data in lists:
        comp = data.get("competition")
        for s in data.get("scorers") or []:
            if (s.get("player") or {}).get("id"):
                rows.append({**s, "competition": comp})
    rows.sort(key=lambda s: (-(s.get("goals") or 0), s.get("played") or 99, -(s.get("assists") or 0)))
    return rows[:limit]


async def _safe(name: str, coro: Any) -> Any:
    try:
        return await coro
    except ProviderError as exc:
        logger.info("Highlights: %s unavailable (%s)", name, type(exc).__name__)
        return None


async def _add_photos(svc: FootballService, scorers: list[dict[str, Any]]) -> None:
    """Adds `photo_url` to each scorer (shared per-player photo lookup: cache, TheSportsDB, Wikipedia)."""
    players = [{**s["player"], "team": (s.get("team") or {}).get("name")} for s in scorers if (s.get("player") or {}).get("id")]
    try:
        photos = (await svc.player_photos(players))["photos"]
    except ProviderError:
        photos = {}
    for s in scorers:
        s["photo_url"] = photos.get(str((s.get("player") or {}).get("id")))


async def _featured(svc: FootballService, standings: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    team_res = await _safe("featured team", svc.team(FEATURED_TEAM_ID))
    if not team_res:
        return None
    team = team_res["team"]
    upcoming = await _safe("featured fixtures", svc.team_matches(FEATURED_TEAM_ID, "scheduled", 1))
    recent = await _safe("featured results", svc.team_matches(FEATURED_TEAM_ID, "finished", 5))

    position = None
    for code, data in standings.items():
        pos, size = table_positions(data)
        if FEATURED_TEAM_ID in pos:
            rows = next(t["rows"] for t in data["tables"] if t.get("rows"))
            row = next(r for r in rows if r["team"]["id"] == FEATURED_TEAM_ID)
            # The top of the table, plus the featured club if it is lower down.
            shown = rows[:TABLE_ROWS] + ([row] if row["position"] > TABLE_ROWS else [])
            position = {
                "position": pos[FEATURED_TEAM_ID],
                "of": size,
                "points": row.get("points"),
                "league": code,
                "league_name": (data.get("competition") or {}).get("name"),
                "rows": [{k: r.get(k) for k in ("position", "team", "played", "points", "goal_difference")} for r in shown],
            }
            break
    return {
        "team": {k: team.get(k) for k in ("id", "name", "short_name", "tla", "crest", "venue")},
        "next_match": upcoming["matches"][0] if upcoming and upcoming.get("matches") else None,
        "last_match": recent["matches"][0] if recent and recent.get("matches") else None,
        "form": (recent or {}).get("form") or [],
        "table": position,
    }


async def build_highlights(svc: FootballService, today: date | None = None) -> dict[str, Any]:
    today = today or date.today()
    # Sequential on purpose: the free tier allows 10 calls a minute, and most of
    # these are cache hits kept warm by the background warm-up.
    standings: dict[str, dict[str, Any]] = {}
    for code in CATALOG_LEAGUES:
        data = await _safe(f"standings {code}", svc.standings(code))
        if data:
            standings[code] = data

    featured = await _featured(svc, standings)

    positions: dict[int, tuple[int, int, str]] = {}
    for code, data in standings.items():
        pos, size = table_positions(data)
        for team_id, p in pos.items():
            positions[team_id] = (p, size, code)
    upcoming = await _safe(
        "matches", svc.matches(today, today + timedelta(days=BIG_MATCH_DAYS - 1), list(BIG_MATCH_COMPETITIONS), "scheduled")
    )
    big = big_matches(upcoming["matches"], positions) if upcoming else None

    scorer_lists = await asyncio.gather(*(_safe(f"scorers {c}", svc.scorers(c, 10)) for c in CATALOG_LEAGUES))
    scorers = top_scorers([s for s in scorer_lists if s]) if any(scorer_lists) else None
    if scorers:
        await _add_photos(svc, scorers)

    return {"featured": featured, "big_matches": big, "top_scorers": scorers, "generated_for": today.isoformat()}


def _ttl(payload: dict[str, Any]) -> int:
    if not all(payload.get(k) is not None for k in _PARTS):
        return ttl_seconds(minutes=2)
    # Photos missing (TheSportsDB is often rate-limited): try again sooner.
    if any(not s.get("photo_url") for s in payload["top_scorers"]):
        return ttl_seconds(minutes=5)
    return ttl_seconds(minutes=15)


async def home_highlights(svc: FootballService) -> dict[str, Any]:
    res = await svc.cache.get_or_fetch(CACHE_KEY, "fifa-iq", _ttl, lambda: build_highlights(svc))
    return res.payload
