"""Football data service: cached provider calls + normalization.

Raw provider responses are cached; normalization happens on read, so changing
the output shape never requires invalidating the cache. The frontend only sees
the normalized shapes below and never talks to a provider directly.
"""

from __future__ import annotations

import asyncio
import logging
import os
import time
import unicodedata
from collections.abc import Iterable
from datetime import date, datetime, timedelta, timezone
from typing import Any

from app.services.api_cache import ApiCache, CacheResult, ttl_seconds
from app.services.player_photos import wikipedia_photos
from app.services.providers import (
    ApiFootballProvider,
    FootballDataProvider,
    HighlightlyProvider,
    ProviderError,
    ProviderNotFound,
    ProviderRateLimited,
    TheSportsDbProvider,
)

logger = logging.getLogger(__name__)

# Competitions available on the football-data.org free tier.
INTERNATIONAL_COMPETITIONS = {"WC", "EC"}
FEATURED_TEAM_ID = int(os.getenv("FEATURED_TEAM_ID", "81"))  # FC Barcelona
# Leagues whose clubs are offered as favourites at signup.
CATALOG_LEAGUES = ("PD", "PL", "BL1", "SA", "FL1")

STATUS_MAP = {
    "SCHEDULED": "scheduled",
    "TIMED": "scheduled",
    "IN_PLAY": "live",
    "PAUSED": "halftime",
    "EXTRA_TIME": "live",
    "PENALTY_SHOOTOUT": "live",
    "FINISHED": "finished",
    "AWARDED": "finished",
    "POSTPONED": "postponed",
    "SUSPENDED": "suspended",
    "CANCELLED": "cancelled",
}

# Provider-side filters. football-data.org only accepts: TIMED, SCHEDULED, LIVE,
# IN_PLAY, PAUSED, FINISHED, POSTPONED, SUSPENDED, CANCELLED.
STATUS_FILTERS = {
    "scheduled": "SCHEDULED,TIMED",
    "live": "IN_PLAY,PAUSED",
    "finished": "FINISHED",
    "postponed": "POSTPONED,SUSPENDED,CANCELLED",
}

# Local filters over normalized statuses (see STATUS_MAP).
_STATUS_GROUPS = {
    "scheduled": {"scheduled"},
    "live": {"live", "halftime"},
    "finished": {"finished"},
    "postponed": {"postponed", "suspended", "cancelled"},
}

POSITION_GROUPS = {
    "goalkeeper": "GK",
    "defence": "DEF",
    "defender": "DEF",
    "back": "DEF",
    "midfield": "MID",
    "midfielder": "MID",
    "offence": "ATT",
    "forward": "ATT",
    "winger": "ATT",
    "striker": "ATT",
}


# ---------------------------------------------------------------------------
# Normalizers
# ---------------------------------------------------------------------------
def _team_ref(team: dict[str, Any] | None) -> dict[str, Any] | None:
    if not team or team.get("id") is None:
        return None
    return {
        "id": team.get("id"),
        "name": team.get("name"),
        "short_name": team.get("shortName") or team.get("name"),
        "tla": team.get("tla"),
        "crest": team.get("crest"),
    }


def league_name(name: str | None) -> str | None:
    """A competition's name as people know it: football-data's own name for La Liga is "Primera Division"."""
    return "La Liga" if name == "Primera Division" else name


def _competition_ref(comp: dict[str, Any] | None) -> dict[str, Any] | None:
    if not comp:
        return None
    code = comp.get("code")
    return {
        "id": comp.get("id"),
        "code": code,
        "name": league_name(comp.get("name")),
        "type": comp.get("type"),
        "emblem": comp.get("emblem"),
        "is_international": code in INTERNATIONAL_COMPETITIONS,
    }


_SIDE = {"HOME_TEAM": "home", "AWAY_TEAM": "away", "DRAW": "draw"}


def _normalize_score(score: dict[str, Any]) -> dict[str, Any]:
    """Goals exclude penalty kicks. football-data's fullTime adds shootout kicks to
    the score (a 1-1 won 4-3 on penalties is reported as 5-4), so for shootouts the
    score is rebuilt from regular + extra time and the shootout is kept separately.
    `winner` is the match result after 90/120 minutes (a shootout game is a draw);
    `advanced` says who went through when a knockout tie needed extra time or penalties."""
    full = score.get("fullTime") or {}
    half = score.get("halfTime") or {}
    duration = score.get("duration")
    provider_winner = _SIDE.get(score.get("winner") or "")
    home, away = full.get("home"), full.get("away")
    penalties = None
    winner = provider_winner

    if duration == "PENALTY_SHOOTOUT":
        regular = score.get("regularTime") or {}
        extra = score.get("extraTime") or {}
        pens = score.get("penalties") or {}
        if regular.get("home") is not None and regular.get("away") is not None:
            home = regular["home"] + (extra.get("home") or 0)
            away = regular["away"] + (extra.get("away") or 0)
        elif pens.get("home") is not None and home is not None:
            home, away = home - pens["home"], away - pens["away"]
        penalties = {"home": pens.get("home"), "away": pens.get("away")}
        winner = "draw" if provider_winner else None

    return {
        "home": home,
        "away": away,
        "half_time": {"home": half.get("home"), "away": half.get("away")},
        "winner": winner,
        "duration": duration,
        "penalties": penalties,
        "advanced": provider_winner if duration in ("EXTRA_TIME", "PENALTY_SHOOTOUT") else None,
    }


def normalize_match(m: dict[str, Any]) -> dict[str, Any]:
    score = m.get("score") or {}
    referee = next(
        (r.get("name") for r in m.get("referees") or [] if r.get("type") == "REFEREE"),
        None,
    )
    competition = _competition_ref(m.get("competition"))
    return {
        "id": m.get("id"),
        "utc_date": m.get("utcDate"),
        "status": STATUS_MAP.get(m.get("status", ""), "scheduled"),
        "status_raw": m.get("status"),
        "matchday": m.get("matchday"),
        "stage": m.get("stage"),
        "group": m.get("group"),
        "venue": m.get("venue"),
        "competition": competition,
        "is_international": bool(competition and competition["is_international"]),
        "home_team": _team_ref(m.get("homeTeam")),
        "away_team": _team_ref(m.get("awayTeam")),
        "score": _normalize_score(score),
        "referee": referee,
        # Present for in-play matches on plans that expose it; otherwise None.
        "minute": m.get("minute"),
        "injury_time": m.get("injuryTime"),
        "last_updated": m.get("lastUpdated"),
    }


def is_national_team(team: dict[str, Any], nationality: str | None) -> bool:
    """True for a national-team entry (named after the country, or only in international competitions)."""
    if not team:
        return False
    if nationality and normalize_name(team.get("name")) == normalize_name(nationality):
        return True
    codes = {c.get("code") for c in team.get("runningCompetitions") or []}
    # No competitions listed at all says nothing either way: keep it as the club.
    return bool(codes) and not codes - INTERNATIONAL_COMPETITIONS


def position_group(position: str | None, section: str | None = None) -> str | None:
    for raw in (position, section):
        if not raw:
            continue
        lowered = raw.lower()
        for needle, group in POSITION_GROUPS.items():
            if needle in lowered:
                return group
    return None


def _age(dob: str | None) -> int | None:
    if not dob:
        return None
    try:
        born = date.fromisoformat(dob[:10])
    except ValueError:
        return None
    today = datetime.now(timezone.utc).date()
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


def normalize_name(name: str | None) -> str:
    if not name:
        return ""
    decomposed = unicodedata.normalize("NFKD", name)
    return "".join(c for c in decomposed if not unicodedata.combining(c)).lower().strip()


def normalize_player_ref(p: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": p.get("id"),
        "name": p.get("name"),
        "position": p.get("position") or p.get("section"),
        "position_group": position_group(p.get("position"), p.get("section")),
        "nationality": p.get("nationality"),
        "date_of_birth": p.get("dateOfBirth"),
        "age": _age(p.get("dateOfBirth")),
        "shirt_number": p.get("shirtNumber"),
    }


def club_record(matches: list[dict[str, Any]], team_id: int) -> dict[str, Any] | None:
    """A club's record from finished (normalized) competition matches: results, goals and clean sheets."""
    rec = {"played": 0, "won": 0, "drawn": 0, "lost": 0, "goals_for": 0, "goals_against": 0, "clean_sheets": 0}
    for m in matches:
        if m.get("status") != "finished":
            continue
        home, away = (m.get("home_team") or {}).get("id"), (m.get("away_team") or {}).get("id")
        if team_id not in (home, away):
            continue
        score = m.get("score") or {}
        if score.get("home") is None or score.get("away") is None:
            continue
        ours, theirs = (score["home"], score["away"]) if team_id == home else (score["away"], score["home"])
        rec["played"] += 1
        rec["goals_for"] += ours
        rec["goals_against"] += theirs
        rec["clean_sheets"] += theirs == 0
        rec["won" if ours > theirs else "lost" if ours < theirs else "drawn"] += 1
    return rec if rec["played"] else None


def normalize_team(t: dict[str, Any]) -> dict[str, Any]:
    area = t.get("area") or {}
    coach = t.get("coach") or {}
    competitions = [_competition_ref(c) for c in t.get("runningCompetitions") or []]
    return {
        **(_team_ref(t) or {}),
        "venue": t.get("venue"),
        "founded": t.get("founded"),
        "club_colors": t.get("clubColors"),
        "website": t.get("website"),
        "address": t.get("address"),
        "area": {"name": area.get("name"), "code": area.get("code"), "flag": area.get("flag")},
        "coach": {"name": coach.get("name"), "nationality": coach.get("nationality")} if coach.get("name") else None,
        "competitions": [c for c in competitions if c],
        # football-data.org national teams sit in an area of the same name (e.g. "Spain").
        "is_national_team": bool(t.get("name")) and area.get("name") == t.get("name"),
        "squad": [normalize_player_ref(p) for p in t.get("squad") or []],
    }


def normalize_standings(payload: dict[str, Any]) -> dict[str, Any]:
    tables = []
    for block in payload.get("standings") or []:
        tables.append(
            {
                "type": block.get("type"),
                "stage": block.get("stage"),
                "group": block.get("group"),
                "rows": [
                    {
                        "position": r.get("position"),
                        "team": _team_ref(r.get("team")),
                        "played": r.get("playedGames"),
                        "won": r.get("won"),
                        "draw": r.get("draw"),
                        "lost": r.get("lost"),
                        "points": r.get("points"),
                        "goals_for": r.get("goalsFor"),
                        "goals_against": r.get("goalsAgainst"),
                        "goal_difference": r.get("goalDifference"),
                        "form": r.get("form"),
                    }
                    for r in block.get("table") or []
                ],
            }
        )
    season = payload.get("season") or {}
    return {
        "competition": _competition_ref(payload.get("competition")),
        "season": {
            "start_date": season.get("startDate"),
            "end_date": season.get("endDate"),
            "current_matchday": season.get("currentMatchday"),
        },
        "tables": tables,
    }


def normalize_scorer(s: dict[str, Any]) -> dict[str, Any]:
    return {
        "player": normalize_player_ref(s.get("player") or {}),
        "team": _team_ref(s.get("team")),
        "played": s.get("playedMatches"),
        "goals": s.get("goals") or 0,
        "assists": s.get("assists") or 0,
        "penalties": s.get("penalties") or 0,
    }


def team_form(matches: list[dict[str, Any]], team_id: int) -> list[str]:
    """W/D/L for the given team from normalized finished matches, most recent first."""
    form = []
    for m in matches:
        winner = m["score"]["winner"]
        if m["status"] != "finished" or winner is None:
            continue
        if winner == "draw":
            form.append("D")
            continue
        home = (m.get("home_team") or {}).get("id") == team_id
        form.append("W" if (winner == "home") == home else "L")
    return form


def head_to_head_summary(matches: list[dict[str, Any]], home_id: int, away_id: int) -> dict[str, Any]:
    """Compute H2H totals ourselves; the free tier returns zeroed aggregates."""
    wins = {home_id: 0, away_id: 0}
    draws = goals = 0
    for m in matches:
        if m["status"] != "finished":
            continue
        s = m["score"]
        goals += (s["home"] or 0) + (s["away"] or 0)
        if s["winner"] == "draw":
            draws += 1
        elif s["winner"] in ("home", "away"):
            winner_team = m["home_team"] if s["winner"] == "home" else m["away_team"]
            if winner_team and winner_team["id"] in wins:
                wins[winner_team["id"]] += 1
    return {
        "matches": len(matches),
        "home_team_wins": wins[home_id],
        "away_team_wins": wins[away_id],
        "draws": draws,
        "total_goals": goals,
    }


def _pick_tsdb_player(candidates: list[dict[str, Any]], name: str, team_name: str | None, nationality: str | None) -> dict[str, Any] | None:
    soccer = [p for p in candidates if (p.get("strSport") or "Soccer") == "Soccer"]
    target = normalize_name(name)
    exact = [p for p in soccer if normalize_name(p.get("strPlayer")) == target] or soccer
    if not exact:
        return None

    def score(p: dict[str, Any]) -> int:
        s = 0
        team = normalize_name(p.get("strTeam"))
        if team_name and team and (team in normalize_name(team_name) or normalize_name(team_name) in team):
            s += 2
        if nationality and normalize_name(p.get("strNationality")) == normalize_name(nationality):
            s += 1
        return s

    best = max(exact, key=score)
    # Require some corroboration when the name was not an exact match.
    if normalize_name(best.get("strPlayer")) != target and score(best) == 0:
        return None
    return best


_CLUB_AFFIXES = {"fc", "cf", "afc", "sc", "ac", "ssc", "as", "rc", "rcd", "ca", "cd", "ud", "sv", "vfb", "vfl", "tsg", "bv", "ogc", "losc", "1."}


def tsdb_team_queries(team: dict[str, Any]) -> list[str]:
    """Names to try on TheSportsDB's team search, best first (its search is exact-ish:
    "FC Barcelona" finds a rugby club, "Arsenal FC" a Romanian one)."""
    name = team.get("name") or ""
    core = " ".join(w for w in name.split() if w.lower().strip(".") not in _CLUB_AFFIXES and w.lower() not in _CLUB_AFFIXES)
    out = []
    for q in (core, name, team.get("short_name")):
        if q and q not in out:
            out.append(q)
    return out


def pick_tsdb_team(candidates: list[dict[str, Any]], team: dict[str, Any]) -> dict[str, Any] | None:
    """The football club among search results whose name or alternate names match ours."""
    wanted = {normalize_name(n) for n in (team.get("name"), team.get("short_name"), *tsdb_team_queries(team)) if n}
    for c in candidates:
        if (c.get("strSport") or "") != "Soccer":
            continue
        names = [c.get("strTeam"), *(c.get("strTeamAlternate") or "").split(",")]
        if any(normalize_name(n) in wanted for n in names if n and n.strip()):
            return c
    return None


def _name_tokens(name: str | None) -> set[str]:
    return {t for t in normalize_name(name).replace("-", " ").split() if len(t) > 1}


def match_squad_photo(player: dict[str, Any], candidates: list[dict[str, Any]]) -> str | None:
    """Photo for a football-data squad player from TheSportsDB players.

    The two sources disagree on names ("Álex Balde" / "Alejandro Balde", "Fermín López" /
    "Fermín") and sometimes on birth dates, so: exact name first, then a shared name
    word with the same birth date, then a shared name word with the same birth year.
    """
    target, tokens = normalize_name(player.get("name")), _name_tokens(player.get("name"))
    dob = (player.get("date_of_birth") or "")[:10]
    best, best_score = None, 0
    for c in candidates:
        if (c.get("strSport") or "Soccer") != "Soccer":
            continue
        photo = c.get("strCutout") or c.get("strThumb") or c.get("strRender")
        if not photo:
            continue
        if normalize_name(c.get("strPlayer")) == target:
            return photo
        if not tokens & _name_tokens(c.get("strPlayer")):
            continue
        born = (c.get("dateBorn") or "")[:10]
        score = 2 if dob and born == dob else 1 if dob and born[:4] == dob[:4] else 0
        if score > best_score:
            best, best_score = photo, score
    return best


def normalize_tsdb_player(p: dict[str, Any] | None) -> dict[str, Any] | None:
    if not p:
        return None
    description = (p.get("strDescriptionEN") or "").strip()
    return {
        "photo_url": p.get("strCutout") or p.get("strThumb") or p.get("strRender"),
        "height": p.get("strHeight") or None,
        "weight": p.get("strWeight") or None,
        "preferred_foot": p.get("strSide") or None,
        "birth_place": p.get("strBirthLocation") or None,
        "detailed_position": p.get("strPosition") or None,
        "description": (description[:600] + "…") if len(description) > 600 else (description or None),
    }


# ---------------------------------------------------------------------------
# Service
# ---------------------------------------------------------------------------
INDEX_SECONDS = ttl_seconds(hours=6)
INDEX_RETRY_SECONDS = ttl_seconds(minutes=5)
PHOTO_TTL = ttl_seconds(days=14)
NO_PHOTO_TTL = ttl_seconds(days=2)  # look again soon: new players get pages and photos


def photo_cache_key(player_id: str) -> str:
    return f"photo:player:v1:{player_id}"


def _match_list_ttl(payload: dict[str, Any]) -> int:
    statuses = {m.get("status") for m in payload.get("matches") or []}
    if statuses & {"IN_PLAY", "PAUSED", "EXTRA_TIME", "PENALTY_SHOOTOUT"}:
        return 60
    return ttl_seconds(minutes=5)


def _match_detail_ttl(payload: dict[str, Any]) -> int:
    if payload.get("status") in ("FINISHED", "AWARDED"):
        return ttl_seconds(days=7)
    if payload.get("status") in ("IN_PLAY", "PAUSED", "EXTRA_TIME", "PENALTY_SHOOTOUT"):
        return 60
    return ttl_seconds(minutes=10)


class FootballService:
    def __init__(
        self,
        cache: ApiCache,
        fd: FootballDataProvider,
        tsdb: TheSportsDbProvider,
        hl: HighlightlyProvider | None = None,
        af: ApiFootballProvider | None = None,
    ) -> None:
        self.cache = cache
        self.fd = fd
        self.tsdb = tsdb
        self.hl = hl
        self.af = af  # only the live watcher asks it: live_events.py
        self._index: list[dict[str, Any]] = []
        self._index_teams: dict[int, list[dict[str, Any]]] = {}
        self._index_at = 0.0
        self._index_lock = asyncio.Lock()
        self._saved_teams: dict[str, dict[str, Any]] = {}
        self._saved_teams_until = 0.0

    @staticmethod
    def _fd_key(path: str, params: dict[str, Any] | None = None) -> str:
        query = "&".join(f"{k}={v}" for k, v in sorted((params or {}).items()) if v is not None)
        return f"fd:{path}?{query}"

    async def _fd(self, path: str, ttl: Any, params: dict[str, Any] | None = None, remember: bool = True) -> CacheResult:
        key = self._fd_key(path, params)
        return await self.cache.get_or_fetch(key, self.fd.name, ttl, lambda: self.fd.get(path, params), remember=remember)

    @staticmethod
    def _tsdb_key(path: str, params: dict[str, Any]) -> str:
        query = "&".join(f"{k}={v}" for k, v in sorted(params.items()))
        return f"tsdb:{path}?{query}"

    async def _tsdb(self, path: str, params: dict[str, Any]) -> CacheResult:
        key = self._tsdb_key(path, params)
        return await self.cache.get_or_fetch(key, self.tsdb.name, ttl_seconds(days=7), lambda: self.tsdb.get(path, params))

    async def _hl(self, path: str, ttl: Any, params: dict[str, Any] | None = None) -> CacheResult:
        assert self.hl is not None
        query = "&".join(f"{k}={v}" for k, v in sorted((params or {}).items()) if v is not None)
        key = f"hl:{path}?{query}"
        return await self.cache.get_or_fetch(key, self.hl.name, ttl, lambda: self.hl.get(path, params))

    @staticmethod
    def _meta(*results: CacheResult) -> dict[str, Any]:
        oldest = min(r.fetched_at for r in results)
        return {
            "fetched_at": datetime.fromtimestamp(oldest, tz=timezone.utc).isoformat(),
            "stale": any(r.stale for r in results),
            "source": "football-data.org",
        }

    # -- competitions -------------------------------------------------------
    async def competitions(self) -> dict[str, Any]:
        res = await self._fd("competitions", ttl_seconds(hours=24))
        comps = []
        for c in res.payload.get("competitions") or []:
            ref = _competition_ref(c) or {}
            season = c.get("currentSeason") or {}
            ref["area"] = (c.get("area") or {}).get("name")
            ref["current_season"] = {
                "start_date": season.get("startDate"),
                "end_date": season.get("endDate"),
                "current_matchday": season.get("currentMatchday"),
            }
            comps.append(ref)
        return {"competitions": comps, "featured_team_id": FEATURED_TEAM_ID, "meta": self._meta(res)}

    async def standings(self, code: str) -> dict[str, Any]:
        res = await self._fd(f"competitions/{code}/standings", ttl_seconds(minutes=30))
        return {**normalize_standings(res.payload), "meta": self._meta(res)}

    async def scorers(self, code: str, limit: int) -> dict[str, Any]:
        res = await self._fd(f"competitions/{code}/scorers", ttl_seconds(hours=1), {"limit": limit})
        return {
            "competition": _competition_ref(res.payload.get("competition")),
            "scorers": [normalize_scorer(s) for s in res.payload.get("scorers") or []],
            "meta": self._meta(res),
        }

    # -- matches ------------------------------------------------------------
    async def matches(
        self,
        date_from: date,
        date_to: date,
        competitions: list[str] | None,
        status: str | None,
    ) -> dict[str, Any]:
        # football-data.org treats dateTo as exclusive; our API's date_to is inclusive.
        params = {
            "dateFrom": date_from.isoformat(),
            "dateTo": (date_to + timedelta(days=1)).isoformat(),
            "competitions": ",".join(competitions) if competitions else None,
            "status": STATUS_FILTERS.get(status) if status else None,
        }
        res = await self._fd("matches", _match_list_ttl, params)
        matches = [normalize_match(m) for m in res.payload.get("matches") or []]
        matches.sort(key=lambda m: m["utc_date"] or "")
        return {"matches": matches, "meta": self._meta(res)}

    async def live(self) -> dict[str, Any]:
        res = await self._fd("matches", 60, {"status": STATUS_FILTERS["live"]})
        matches = [normalize_match(m) for m in res.payload.get("matches") or []]
        return {
            "matches": matches,
            "meta": {**self._meta(res), "delayed": True, "note": "Scores can be a few minutes late."},
        }

    async def match(self, match_id: int) -> dict[str, Any]:
        """One normalized match, without head-to-head (used for grading)."""
        return (await self.match_now(match_id))[0]

    async def match_now(self, match_id: int) -> tuple[dict[str, Any], bool]:
        """The same, and whether it is stale: an old copy, because the provider didn't answer."""
        res = await self._fd(f"matches/{match_id}", _match_detail_ttl)
        return normalize_match(res.payload), res.stale

    def cached_match(self, match_id: int) -> dict[str, Any] | None:
        """From the lists of matches that pages were just shown, without a request. None if it isn't in one."""
        for entry in self.cache.remembered("fd:matches?"):
            for m in entry.payload.get("matches") or []:
                if m.get("id") == match_id:
                    return normalize_match(m)
        return None

    async def cached_match_name(self, match_id: int) -> str | None:
        """ "Barça vs Sevilla", without ever asking the provider: None if the match isn't in the cache."""
        cached = await self.cache.peek(self._fd_key(f"matches/{match_id}"))
        if cached is None:
            return None
        match = normalize_match(cached.payload)
        home, away = ((match.get(side) or {}).get("short_name") or (match.get(side) or {}).get("name") for side in ("home_team", "away_team"))
        return f"{home} vs {away}" if home and away else None

    async def saved_teams(self, codes: Iterable[str]) -> dict[str, dict[str, Any]]:
        """Teams of these competitions (short name, code and crest) by their full name, from the team lists that sign-up and the
        player search have loaded before, however old. Never asks the provider: a team that isn't there is missing."""
        if time.time() < self._saved_teams_until:
            return self._saved_teams
        teams: dict[str, dict[str, Any]] = {}
        complete = True
        for code in codes:  # one at a time: squads are in these lists too
            payload = await self.cache.saved(self._fd_key(f"competitions/{code}/teams"))
            found = {t["name"]: _team_ref(t) for t in (payload or {}).get("teams") or [] if t.get("name") and t.get("id") is not None}
            teams |= found
            complete = complete and bool(found)
        self._saved_teams = teams
        self._saved_teams_until = time.time() + (ttl_seconds(hours=24) if complete else ttl_seconds(minutes=10))
        return teams

    async def national_teams(self) -> dict[str, dict[str, Any]]:
        """Official name, code and flag of national teams, keyed by lower-case name.

        Built from the World Cup and European Championship team lists (both on the
        free tier). A competition that fails to load is skipped.
        """
        teams: dict[str, dict[str, Any]] = {}
        for code in ("EC", "WC"):  # WC last, so it wins for teams in both
            try:
                res = await self._fd(f"competitions/{code}/teams", ttl_seconds(hours=24))
            except ProviderError as exc:
                logger.info("National teams for %s unavailable: %s", code, type(exc).__name__)
                continue
            for t in res.payload.get("teams") or []:
                if t.get("name"):
                    teams[t["name"].strip().lower()] = {
                        "id": t.get("id"),
                        "name": t["name"],
                        "tla": t.get("tla"),
                        "crest": t.get("crest"),
                    }
        return teams

    async def onboarding_catalog(self) -> list[dict[str, Any]]:
        """Clubs from the top five leagues plus national teams, for picking favourites.

        Rows are shaped like the legacy teams table (id, name, league, flag_url,
        logo_url) so the signup page can use them directly. Clubs are ordered
        featured club first, then by league and name; national teams follow.
        A league that fails to load is skipped.
        """
        clubs: list[tuple[int, dict[str, Any]]] = []
        for order, code in enumerate(CATALOG_LEAGUES):
            try:
                res = await self._fd(f"competitions/{code}/teams", ttl_seconds(hours=24))
            except ProviderError as exc:
                logger.info("Catalog clubs for %s unavailable: %s", code, type(exc).__name__)
                continue
            league = league_name((res.payload.get("competition") or {}).get("name")) or code
            clubs += [(order, row) for row in self._club_rows(res.payload, league)]
        clubs.sort(key=lambda item: (item[1]["id"] != FEATURED_TEAM_ID, item[0], item[1]["name"]))
        nationals = [
            {
                "id": t["id"],
                "name": t["name"],
                "short_name": t["name"],
                "tla": t["tla"],
                "league": "International",
                "flag_url": t["crest"],
                "logo_url": None,
                "club_colors": None,
            }
            for t in sorted((await self.national_teams()).values(), key=lambda t: t["name"])
            if t.get("id") is not None
        ]
        return [row for _, row in clubs] + nationals

    @staticmethod
    def _club_rows(payload: dict[str, Any], league: str) -> list[dict[str, Any]]:
        return [
            {
                "id": t["id"],
                "name": t["name"],
                "short_name": t.get("shortName"),
                "tla": t.get("tla"),
                "league": league,
                "flag_url": None,
                "logo_url": t.get("crest"),
                "club_colors": t.get("clubColors"),
            }
            for t in payload.get("teams") or []
            if t.get("id") is not None and t.get("name")
        ]

    async def champions_league_clubs(self) -> list[dict[str, Any]]:
        """Every club in this season's Champions League, as in onboarding_catalog. Squads are in it too, so not kept in memory."""
        res = await self._fd("competitions/CL/teams", ttl_seconds(hours=24), remember=False)
        return self._club_rows(res.payload, "Champions League")

    async def catalog_squad(self, team_id: int) -> list[dict[str, Any]]:
        """Squad of a sign-up catalogue club (for suggesting players to follow).

        Only clubs in the catalogue are served, so this public endpoint cannot be
        used to page through the provider. Raises ProviderNotFound otherwise.
        """
        clubs = {row["id"] for row in await self.onboarding_catalog() if row["league"] != "International"}
        if team_id not in clubs:
            raise ProviderNotFound()
        team = normalize_team((await self._fd(f"teams/{team_id}", ttl_seconds(hours=24))).payload)
        order = {"GK": 0, "DEF": 1, "MID": 2, "ATT": 3}
        players = [
            {k: p[k] for k in ("id", "name", "position", "position_group", "nationality")}
            for p in team["squad"]
            if p.get("id") is not None
        ]
        return sorted(players, key=lambda p: (order.get(p["position_group"], 4), p["name"]))

    async def _season(self, code: str, remember: bool) -> CacheResult:
        def ttl(payload: dict[str, Any]) -> int:
            done = all(m.get("status") in ("FINISHED", "AWARDED") for m in payload.get("matches") or [])
            return ttl_seconds(hours=24) if done else ttl_seconds(minutes=10)

        return await self._fd(f"competitions/{code}/matches", ttl, remember=remember)

    async def competition_matches(self, code: str, remember: bool = True) -> list[dict[str, Any]]:
        """All matches of a competition's current season, oldest first. `remember=False`:
        not kept in this process's memory (club Elo reads each season once a day)."""
        res = await self._season(code, remember)
        matches = [normalize_match(m) for m in res.payload.get("matches") or []]
        matches.sort(key=lambda m: m["utc_date"] or "")
        return matches

    async def season_since(self, code: str, start: str) -> dict[str, Any]:
        """The matches of a competition's current season from a day on, oldest first. The list isn't kept in memory."""
        res = await self._season(code, remember=False)
        matches = [normalize_match(m) for m in res.payload.get("matches") or [] if (m.get("utcDate") or "") >= start]
        return {"matches": sorted(matches, key=lambda m: m["utc_date"]), "meta": self._meta(res)}

    async def club_colours(self, code: str) -> dict[str, Any]:
        """The colours of a competition's clubs as football-data writes them, by club, from the list that sign-up loads too."""
        res = await self._fd(f"competitions/{code}/teams", ttl_seconds(hours=24), remember=False)
        return {"colours": {t["id"]: t.get("clubColors") for t in res.payload.get("teams") or [] if t.get("id") is not None}, "meta": self._meta(res)}

    async def saved_events(self, match: dict[str, Any]) -> list[dict[str, Any]]:
        """Goals and cards of a finished match, if someone has opened its scorecard and they are saved. Never asks a provider."""
        from app.services.match_details import HL_LEAGUES, find_highlightly_match, link_events_to_lineups, normalize_events, normalize_lineups

        league = HL_LEAGUES.get((match.get("competition") or {}).get("code") or "")
        if not league:
            return []
        query = "&".join(f"{k}={v}" for k, v in sorted({"date": match["utc_date"][:10], "leagueName": league, "timezone": "UTC"}.items()))
        listing = await self.cache.saved(f"hl:matches?{query}")
        found = find_highlightly_match(match, (listing or {}).get("data") or [])
        if not found:
            return []
        hl_match, swapped = found
        payload = await self.cache.saved(f"hl:events/{hl_match['id']}?")
        events = normalize_events(payload or [], (hl_match.get("homeTeam") or {}).get("id"), swapped)
        if events:
            link_events_to_lineups(events, normalize_lineups(await self.cache.saved(f"hl:lineups/{hl_match['id']}?"), swapped))
        return events

    async def season_matches(self, code: str, season: int) -> list[dict[str, Any]]:
        """Finished matches of a past season (season = its start year), oldest first. Only
        club Elo reads these, once a day: kept in the shared cache, not in this process."""
        res = await self._fd(
            f"competitions/{code}/matches", ttl_seconds(days=30), {"season": season, "status": "FINISHED"}, remember=False
        )
        matches = [normalize_match(m) for m in res.payload.get("matches") or []]
        matches.sort(key=lambda m: m["utc_date"] or "")
        return matches

    async def match_detail(self, match_id: int) -> dict[str, Any]:
        res = await self._fd(f"matches/{match_id}", _match_detail_ttl)
        match = normalize_match(res.payload)

        h2h = None
        try:
            h2h_res = await self._fd(f"matches/{match_id}/head2head", ttl_seconds(hours=12), {"limit": 10})
            # The provider's list includes this match (and can include later
            # ones); only earlier meetings count as head-to-head history.
            h2h_matches = [
                normalize_match(m)
                for m in h2h_res.payload.get("matches") or []
                if m.get("id") != match_id and (m.get("utcDate") or "") < (match["utc_date"] or "")
            ]
            h2h_matches.sort(key=lambda m: m["utc_date"] or "", reverse=True)
            home_id = (match["home_team"] or {}).get("id")
            away_id = (match["away_team"] or {}).get("id")
            if home_id and away_id:
                h2h = {
                    "summary": head_to_head_summary(h2h_matches, home_id, away_id),
                    "matches": h2h_matches,
                }
        except ProviderError as exc:
            logger.info("Head-to-head unavailable for match %s: %s", match_id, type(exc).__name__)

        return {
            "match": match,
            "head_to_head": h2h,
            "meta": {
                **self._meta(res),
                # Scorers, cards, substitutions and lineups come from /details.
                "unavailable": ["match_statistics"],
            },
        }

    async def _link_lineup_players(self, lineups: dict[str, Any] | None, match: dict[str, Any]) -> None:
        """football-data ids for lineup players (for photos and links); skipped if the index is unavailable."""
        from app.services.player_index import link_lineups

        if not lineups:
            return
        try:
            await self.player_index()
        except ProviderError:
            return
        squads = {side: self._index_teams.get((match.get(f"{side}_team") or {}).get("id"), []) for side in ("home", "away")}
        link_lineups(lineups, squads)

    async def match_details(self, match_id: int) -> dict[str, Any]:
        """Goal scorers, cards, substitutions and lineups (Highlightly) for a scorecard.

        Returns `available: False` with a `reason` when there is nothing to show:
        not_configured, not_started, not_covered, not_found, daily_limit, unavailable.
        """
        from app.services.match_details import (
            HL_LEAGUES,
            find_highlightly_match,
            link_events_to_lineups,
            normalize_events,
            normalize_lineups,
        )

        res = await self._fd(f"matches/{match_id}", _match_detail_ttl)
        match = normalize_match(res.payload)
        out: dict[str, Any] = {"match_id": match_id, "available": False, "reason": None, "events": [], "lineups": None, "source": "Highlightly"}
        status = match.get("status")
        league = HL_LEAGUES.get((match.get("competition") or {}).get("code") or "")
        kickoff = match.get("utc_date") or ""
        if self.hl is None or not self.hl.configured:
            return {**out, "reason": "not_configured"}
        if status not in ("finished", "live", "halftime"):
            return {**out, "reason": "not_started"}
        if not league or not kickoff:
            return {**out, "reason": "not_covered"}

        finished = status == "finished"
        day = kickoff[:10]
        past_day = day < datetime.now(timezone.utc).date().isoformat()
        # Finished matches never change; live ones are refreshed sparingly (daily
        # quota). An empty answer just after full time is retried within the hour,
        # and so are, on that day, events that don't have every goal yet.
        def lineups_ttl(payload: Any) -> int:
            if not payload:
                return ttl_seconds(minutes=30 if finished else 3)
            return ttl_seconds(days=30) if finished else ttl_seconds(hours=3)  # they don't change once it has kicked off

        def events_ttl(payload: Any) -> int:
            if not finished:
                return ttl_seconds(minutes=3)
            goals = sum(e["type"] in ("goal", "penalty_goal", "own_goal") for e in normalize_events(payload or [], None, False))
            complete = past_day or goals >= (match["score"]["home"] or 0) + (match["score"]["away"] or 0)
            return ttl_seconds(days=30) if payload and complete else ttl_seconds(minutes=30)

        try:
            listing = await self._hl(
                "matches",
                ttl_seconds(days=30) if past_day else ttl_seconds(minutes=10),
                {"date": day, "leagueName": league, "timezone": "UTC"},
            )
            found = find_highlightly_match(match, (listing.payload or {}).get("data") or [])
            if not found:
                return {**out, "reason": "not_found"}
            hl_match, swapped = found
            hl_id = hl_match["id"]
            events_res, lineups_res = await asyncio.gather(
                self._hl(f"events/{hl_id}", events_ttl),
                self._hl(f"lineups/{hl_id}", lineups_ttl),
                return_exceptions=True,
            )
        except ProviderRateLimited:
            return {**out, "reason": "daily_limit"}
        except ProviderError as exc:
            logger.info("Match details unavailable for %s: %s", match_id, type(exc).__name__)
            return {**out, "reason": "unavailable"}

        for r in (events_res, lineups_res):
            if isinstance(r, BaseException) and not isinstance(r, ProviderError):
                raise r
        if isinstance(events_res, ProviderRateLimited) and isinstance(lineups_res, ProviderRateLimited):
            return {**out, "reason": "daily_limit"}
        hl_home_id = (hl_match.get("homeTeam") or {}).get("id")
        events = [] if isinstance(events_res, BaseException) else normalize_events(events_res.payload or [], hl_home_id, swapped)
        lineups = None if isinstance(lineups_res, BaseException) else normalize_lineups(lineups_res.payload, swapped)
        link_events_to_lineups(events, lineups)
        await self._link_lineup_players(lineups, match)
        if not events and not lineups:
            return {**out, "reason": "unavailable"}
        return {**out, "available": True, "events": events, "lineups": lineups, "live": not finished}

    # -- teams --------------------------------------------------------------
    async def team(self, team_id: int) -> dict[str, Any]:
        res = await self._fd(f"teams/{team_id}", ttl_seconds(hours=24))
        team = normalize_team(res.payload)
        team["is_featured"] = team_id == FEATURED_TEAM_ID
        return {"team": team, "meta": self._meta(res)}

    async def team_matches(self, team_id: int, status: str | None, limit: int) -> dict[str, Any]:
        # The provider's `limit` combined with status filters returns unreliable
        # ordering, so fetch the team's whole season once (one cached call serves
        # both fixtures and results) and filter/sort/slice locally.
        res = await self._fd(f"teams/{team_id}/matches", _match_list_ttl)
        matches = [normalize_match(m) for m in res.payload.get("matches") or []]
        if status:
            matches = [m for m in matches if m["status"] in _STATUS_GROUPS[status]]
        newest_first = status in ("finished", "postponed")
        matches.sort(key=lambda m: m["utc_date"] or "", reverse=newest_first)
        matches = matches[:limit]
        return {
            "matches": matches,
            "form": team_form(matches, team_id) if status == "finished" else None,
            "meta": self._meta(res),
        }

    # -- players ------------------------------------------------------------
    async def _player_enrichment(self, name: str, team_name: str | None, nationality: str | None) -> dict[str, Any] | None:
        try:
            res = await self._tsdb("searchplayers.php", {"p": name})
        except ProviderError as exc:
            logger.info("TheSportsDB lookup failed for %s: %s", name, type(exc).__name__)
            return None
        candidates = (res.payload or {}).get("player") or []
        picked = _pick_tsdb_player(candidates, name, team_name, nationality)
        if not picked:
            return None

        # Search results are summaries; the by-id lookup adds height, weight,
        # preferred foot, birthplace and biography. Fall back to the summary.
        detail = None
        if picked.get("idPlayer"):
            try:
                res = await self._tsdb("lookupplayer.php", {"id": picked["idPlayer"]})
                found = (res.payload or {}).get("players") or (res.payload or {}).get("player") or []
                detail = found[0] if found else None
            except ProviderError as exc:
                logger.info("TheSportsDB detail lookup failed for %s: %s", name, type(exc).__name__)
        return normalize_tsdb_player({**picked, **(detail or {})})

    async def player_photo(self, player: dict[str, Any], team_name: str | None) -> str | None:
        """One player's photo from TheSportsDB (a single cached search). Raises ProviderError."""
        res = await self._tsdb("searchplayers.php", {"p": player["name"]})
        candidates = (res.payload or {}).get("player") or []
        picked = _pick_tsdb_player(candidates, player["name"], team_name, player.get("nationality"))
        photo = (normalize_tsdb_player(picked) or {}).get("photo_url") if picked else None
        return photo or match_squad_photo(player, candidates)

    async def player_index(self) -> list[dict[str, Any]]:
        """Club and national-team players from the cached competition team lists (rebuilt every few hours)."""
        from app.services.player_index import CLUB_COMPETITIONS, NATIONAL_COMPETITIONS, add_competition, by_team

        def fresh() -> bool:
            # A failed build (nothing loaded) is not retried for a few minutes either.
            return time.time() - self._index_at < (INDEX_SECONDS if self._index else INDEX_RETRY_SECONDS)

        if self._index_at and fresh():
            return self._index
        async with self._index_lock:
            if self._index_at and fresh():
                return self._index
            # One competition at a time: each team list (squads included) is dropped once added.
            players: dict[int, dict[str, Any]] = {}
            loaded = 0
            for code in (*CLUB_COMPETITIONS, *NATIONAL_COMPETITIONS):
                try:
                    payload = (await self._fd(f"competitions/{code}/teams", ttl_seconds(hours=24), remember=False)).payload
                except ProviderError as exc:
                    logger.info("Player index: %s unavailable (%s)", code, type(exc).__name__)
                    continue
                add_competition(players, code, payload)
                loaded += 1
            index = list(players.values())
            complete = loaded == len(CLUB_COMPETITIONS) + len(NATIONAL_COMPETITIONS)
            if index:
                self._index, self._index_teams = index, by_team(index)
            # A partial index (some competitions failed) is rebuilt after a few minutes.
            self._index_at = time.time() - (0 if complete or not index else INDEX_SECONDS - INDEX_RETRY_SECONDS)
            return self._index

    async def search_players(self, query: str, limit: int = 8) -> dict[str, Any]:
        """Players whose name matches, with club and national team. Raises ProviderError if nothing could load."""
        from app.services.player_index import search_index

        index = await self.player_index()
        if not index:
            raise ProviderError()
        return {"players": search_index(index, query, limit), "indexed": len(index)}

    async def squad_photos(self, team_id: int, max_searches: int = 30) -> dict[str, Any]:
        """Player photo URLs for a club squad, keyed by football-data player id.

        TheSportsDB's whole-team list (cut-out photos, capped at 10 players on the
        free key) goes first; everyone else goes through `player_photos`
        (cache, Wikipedia, then TheSportsDB searches). `pending` > 0: ask again later.
        """
        team = (await self.team(team_id))["team"]
        squad = [p for p in team.get("squad") or [] if p.get("id") and p.get("name")]
        photos: dict[str, str] = {}

        roster: list[dict[str, Any]] = []
        try:
            for query in tsdb_team_queries(team):
                res = await self._tsdb("searchteams.php", {"t": query})
                found = pick_tsdb_team((res.payload or {}).get("teams") or [], team)
                if found:
                    res = await self._tsdb("lookup_all_players.php", {"id": found["idTeam"]})
                    roster = (res.payload or {}).get("player") or []
                    break
        except ProviderError as exc:
            logger.info("TheSportsDB roster unavailable for team %s: %s", team_id, type(exc).__name__)

        for p in squad:
            photo = match_squad_photo(p, roster)
            if photo:
                photos[str(p["id"])] = photo

        rest = [{**p, "team": team.get("name")} for p in squad if str(p["id"]) not in photos]
        found = await self.player_photos(rest, max_searches=max_searches) if rest else {"photos": {}, "pending": 0}
        return {"photos": {**photos, **found["photos"]}, "pending": found["pending"]}

    def _tsdb_photo(self, payload: dict[str, Any] | None, player: dict[str, Any]) -> str | None:
        candidates = (payload or {}).get("player") or []
        picked = _pick_tsdb_player(candidates, player["name"], player.get("team"), player.get("nationality"))
        photo = (normalize_tsdb_player(picked) or {}).get("photo_url") if picked else None
        return photo or match_squad_photo(player, candidates)

    async def player_photos(self, players: list[dict[str, Any]], max_searches: int = 20) -> dict[str, Any]:
        """Photo URLs by player id for any list of players ({id, name, team?, nationality?, date_of_birth?}).

        In order: our own per-player cache; a TheSportsDB search we already have
        cached (free); Wikipedia (one request for the whole list); then fresh
        TheSportsDB searches, a few at a time until the rate limit. Each answer is
        cached per player, so a photo found once shows everywhere. `pending` counts
        players skipped because of the rate limit (ask again later).
        """
        unique = list({str(p["id"]): p for p in players if p.get("id") is not None and p.get("name")}.values())
        photos: dict[str, str | None] = {}

        async def save(pid: str, url: str | None, source: str) -> None:
            photos[pid] = url
            ttl = PHOTO_TTL if url else NO_PHOTO_TTL
            await self.cache.put(photo_cache_key(pid), source, {"url": url}, ttl)

        cached = await asyncio.gather(*(self.cache.peek(photo_cache_key(str(p["id"]))) for p in unique))
        todo = []
        for p, hit in zip(unique, cached, strict=True):
            if hit is not None:
                photos[str(p["id"])] = (hit.payload or {}).get("url")
            else:
                todo.append(p)

        # TheSportsDB searches already in the cache cost nothing.
        searches = await asyncio.gather(*(self.cache.peek(self._tsdb_key("searchplayers.php", {"p": p["name"]})) for p in todo))
        rest, tsdb_searched = [], set()
        for p, hit in zip(todo, searches, strict=True):
            url = self._tsdb_photo(hit.payload, p) if hit else None
            if url:
                await save(str(p["id"]), url, self.tsdb.name)
            else:
                rest.append(p)
                if hit:
                    tsdb_searched.add(str(p["id"]))

        wiki: dict[str, str | None] = {}
        wiki_ok = True
        if rest:
            try:
                wiki = await wikipedia_photos([{**p, "key": str(p["id"])} for p in rest])
            except ProviderError:
                wiki_ok = False
                logger.info("Wikipedia player photos unavailable")
        missing = []
        for p in rest:
            pid = str(p["id"])
            if wiki.get(pid):
                await save(pid, wiki[pid], "wikipedia")
            elif wiki_ok and pid in tsdb_searched:
                await save(pid, None, "wikipedia")  # both sources already say no
            else:
                missing.append(p)

        limited = False
        sem = asyncio.Semaphore(2)  # gentle on the shared free key (~30 requests/min)

        async def search(p: dict[str, Any]) -> None:
            nonlocal limited
            async with sem:
                if limited:
                    return
                try:
                    res = await self._tsdb("searchplayers.php", {"p": p["name"]})
                except ProviderRateLimited:
                    limited = True
                    return
                except ProviderError:
                    return
            url = self._tsdb_photo(res.payload, p)
            if url or wiki_ok:  # no photo anywhere: remember that for a while
                await save(str(p["id"]), url, self.tsdb.name)

        await asyncio.gather(*(search(p) for p in missing[:max_searches]))
        pending = sum(1 for p in missing if str(p["id"]) not in photos)
        return {"photos": {k: v for k, v in photos.items() if v}, "pending": pending if limited or len(missing) > max_searches else 0}

    async def _scorers_100(self, code: str) -> list[dict[str, Any]]:
        res = await self._fd(f"competitions/{code}/scorers", ttl_seconds(hours=1), {"limit": 100})
        return res.payload.get("scorers") or []

    async def _player_season_stats(self, player_id: int, competitions: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Goals/assists from each competition's scorers list (the only per-player stats on the free tier)."""

        async def one(comp: dict[str, Any]) -> dict[str, Any] | None:
            code = comp.get("code")
            if not code:
                return None
            try:
                scorers = await self._scorers_100(code)
            except ProviderError:
                return None
            for s in scorers:
                if (s.get("player") or {}).get("id") == player_id:
                    return {"competition": comp, **{k: v for k, v in normalize_scorer(s).items() if k not in ("player", "team")}}
            return None

        results = await asyncio.gather(*(one(c) for c in competitions))
        return [r for r in results if r]

    async def _club_league_record(self, team_id: int | None, league: dict[str, Any] | None) -> dict[str, Any] | None:
        """The club's league season so far (shared, cached fixture list): context for defenders and keepers."""
        if not team_id or not league:
            return None
        try:
            record = club_record(await self.competition_matches(league["code"]), team_id)
        except ProviderError:
            return None
        return {"competition": league, **record} if record else None

    async def _club_from_hint(self, player_id: int, team_id: int) -> dict[str, Any] | None:
        """The linking page's club, if the player is in its squad (raw provider team)."""
        try:
            res = await self._fd(f"teams/{team_id}", ttl_seconds(hours=24))
        except ProviderError:
            return None
        team = res.payload or {}
        return team if any(p.get("id") == player_id for p in team.get("squad") or []) else None

    async def _club_from_scorers(self, player_id: int) -> dict[str, Any] | None:
        """The player's club from the top leagues' and Champions League scorers lists."""
        for code in (*CATALOG_LEAGUES, "CL"):
            try:
                scorers = await self._scorers_100(code)
            except ProviderError:
                continue
            for s in scorers:
                if (s.get("player") or {}).get("id") == player_id and (s.get("team") or {}).get("id"):
                    try:
                        return (await self._fd(f"teams/{s['team']['id']}", ttl_seconds(hours=24))).payload
                    except ProviderError:
                        return {**s["team"], "runningCompetitions": [s.get("competition")] if s.get("competition") else []}
        return None

    async def player(self, player_id: int, team_hint: int | None = None) -> dict[str, Any]:
        res = await self._fd(f"persons/{player_id}", ttl_seconds(hours=24))
        p = res.payload
        current_team = p.get("currentTeam") or {}
        contract = current_team.get("contract") or {}

        # Since the World Cup the provider lists some players' national team as
        # their current team (no league or Champions League there), so their
        # club comes from the page that linked here, or from the scorers lists.
        national = is_national_team(current_team, p.get("nationality"))
        club = None if national else current_team
        if national:
            if team_hint:
                club = await self._club_from_hint(player_id, team_hint)
            if not club:
                club = await self._club_from_scorers(player_id)
            contract = {}  # the national-team entry carries no club contract

        club = club or {}
        competitions = [
            c
            for c in (_competition_ref(c) for c in club.get("runningCompetitions") or [])
            if c and c["code"] not in INTERNATIONAL_COMPETITIONS
        ]

        league = next((c for c in competitions if c.get("type") == "LEAGUE"), None)
        enrichment, stats, record = await asyncio.gather(
            self._player_enrichment(p.get("name") or "", club.get("name") or current_team.get("name"), p.get("nationality")),
            self._player_season_stats(player_id, competitions),
            self._club_league_record(club.get("id"), league),
        )

        if not (enrichment or {}).get("photo_url"):
            ref = {"id": player_id, "name": p.get("name") or "", "team": club.get("name"), "nationality": p.get("nationality"),
                   "date_of_birth": p.get("dateOfBirth")}  # fmt: skip
            photo = (await self.player_photos([ref], max_searches=0))["photos"].get(str(player_id))
            if photo:
                enrichment = {**(enrichment or {}), "photo_url": photo}

        return {
            "player": {
                **normalize_player_ref(p),
                "first_name": p.get("firstName"),
                "last_name": p.get("lastName"),
                "current_team": _team_ref(club) if club else None,
                "national_team": _team_ref(current_team) if national else None,
                "contract": {"start": contract.get("start"), "until": contract.get("until")} if contract else None,
                "profile": enrichment,
            },
            "season_stats": stats,
            "club_record": record,
            "meta": {
                **self._meta(res),
                "stats_note": "Goals/assists come from competition top-scorer tables; players outside them show no stats.",
            },
        }


_service: FootballService | None = None


def get_football_service() -> FootballService:
    """FastAPI dependency returning the process-wide service."""
    global _service
    if _service is None:
        from app.database import supabase
        from app.services.api_cache import SupabaseStore
        from app.services.providers import supabase_request_logger

        log = supabase_request_logger(supabase)
        _service = FootballService(
            cache=ApiCache(SupabaseStore(supabase)),
            fd=FootballDataProvider(request_logger=log),
            tsdb=TheSportsDbProvider(request_logger=log),
            hl=HighlightlyProvider(request_logger=log),
            af=ApiFootballProvider(request_logger=log),
        )
    return _service


async def close_football_service() -> None:
    if _service is not None:
        await _service.fd.aclose()
        await _service.tsdb.aclose()
        if _service.hl is not None:
            await _service.hl.aclose()
        if _service.af is not None:
            await _service.af.aclose()
