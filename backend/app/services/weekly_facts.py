"""What the weekly email says: only facts from the lists of matches, tables and scorers per competition that the app caches anyway, never a request
per club. A part without data is left out."""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from starlette.concurrency import run_in_threadpool

from app.database import supabase
from app.services import league, weekly_choices
from app.services.football import CATALOG_LEAGUES, FootballService
from app.services.match_details import _name_match
from app.services.notifier import LEAGUE_NAMES, SCORER_LIMIT, _name, competition_name, in_league
from app.services.paging import chunks
from app.services.providers import ProviderError
from app.services.settled_table import settled

logger = logging.getLogger(__name__)

KEEP = 3600  # seconds that a loaded competition is good for: on a Monday it is 08:00 somewhere every hour, and matches end meanwhile
TOO_OLD = 12 * 3600  # an older copy, used because the provider doesn't answer, could miss a result
SPACING = 12  # seconds after a real request to football-data: at most 5 a minute of its 10, the rest is for live scores and notifications
NEXT = 2
SOON = timedelta(days=7)
NIGHT = timedelta(hours=6)  # a match that starts before 06:00 on Monday still belongs to the week before: it is over at 08:00
CHAMPIONS_LEAGUE = "CL"
CODES = {name: code for code, name in LEAGUE_NAMES.items()} | {"Primera Division": "PD"}


class NotNow(Exception):
    """The matches can't be loaded, or only an old copy."""


# -- competitions ---------------------------------------------------------------------------------------------------
@dataclass
class Competition:
    at: float
    matches: list[dict[str, Any]]
    table: list[dict[str, Any]] = field(default_factory=list)
    scorers: list[dict[str, Any]] = field(default_factory=list)
    colours: dict[int, str | None] = field(default_factory=dict)


class Competitions:
    """Loaded once for all their clubs, one after the other."""

    def __init__(self, svc: FootballService) -> None:
        self.svc = svc
        self.hurry = False  # an admin waits for the answer: a few requests at once
        self._kept: dict[str, Competition] = {}
        self._open: tuple[float, list[dict[str, Any]]] = (float("-inf"), [])
        self._lock = asyncio.Lock()

    async def _load(self, load: Any) -> dict[str, Any] | None:
        """None if there is only an old copy. Waits after a load that has really asked the provider. Raises ProviderError."""
        began = time.time()
        result = await load
        at = datetime.fromisoformat(result["meta"]["fetched_at"]).timestamp()
        if at >= began and not self.hurry:
            await asyncio.sleep(SPACING)
        return None if result["meta"]["stale"] and time.time() - at > TOO_OLD else result

    async def _part(self, what: str, load: Any) -> dict[str, Any]:
        """Something the email can do without. Empty if they can't be loaded: the email goes without."""
        try:
            return await self._load(load) or {}
        except ProviderError as exc:
            logger.info("Weekly email: no %s (%s)", what, type(exc).__name__)
            return {}

    @staticmethod
    async def _settled(code: str, season: dict[str, Any], table: dict[str, Any]) -> bool:
        """Not a table from the middle of a match. When the last one was over is what the notifier has saved."""
        try:
            quiet = await run_in_threadpool(_quiet, code)
        except Exception as exc:  # then a table has to be loaded longer after the last kick-off
            logger.info("Weekly email: not known when the last match of %s was over (%s)", code, type(exc).__name__)
            quiet = None
        seen, loaded = (datetime.fromisoformat(answer["meta"]["fetched_at"]) for answer in (season, table))
        return settled(season["matches"], seen, loaded, datetime.now(timezone.utc), quiet)[0]

    async def get(self, code: str) -> Competition:
        async with self._lock:
            kept = self._kept.get(code)
            if kept and time.monotonic() - kept.at < KEEP:
                return kept
            # from the month before on: the monthly email needs all of it
            start = (datetime.now(timezone.utc) - timedelta(days=45)).date().isoformat()
            try:
                season = await self._load(self.svc.season_since(code, start))
            except ProviderError as exc:
                raise NotNow(type(exc).__name__) from exc
            if season is None:
                raise NotNow("old copy")
            new = Competition(time.monotonic(), season["matches"])
            if code != CHAMPIONS_LEAGUE:
                table = await self._part(f"table of {code}", self.svc.standings(code))
                if table and await self._settled(code, season, table):
                    new.table = next((t["rows"] for t in table["tables"] if t["type"] == "TOTAL"), [])
                new.scorers = (await self._part(f"scorers of {code}", self.svc.scorers(code, SCORER_LIMIT))).get("scorers", [])
                new.colours = (await self._part(f"colours of {code}", self.svc.club_colours(code))).get("colours", {})
            self._kept[code] = new
            return new

    async def open_matches(self, now: datetime) -> list[dict[str, Any]]:
        """The League's matches of the next days, as its page asks for them."""
        async with self._lock:
            at, matches = self._open
            if time.monotonic() - at >= KEEP:
                today = now.date()
                load = self.svc.matches(today, today + timedelta(days=league.LOOKAHEAD_DAYS), list(league.LEAGUE_COMPETITIONS), "scheduled")
                matches = (await self._part("open matches", load)).get("matches", [])
                self._open = (time.monotonic(), matches)
        return [m for m in matches if not league.is_locked(m, now)]

    async def of_club(self, club_id: int, league_name: str | None) -> tuple[str | None, Competition | None, list[dict[str, Any]]]:
        """Its league, and its matches there and in the Champions League, oldest first. Raises NotNow."""
        code = CODES.get(league_name or "")
        found = None
        for one in [code] if code in CATALOG_LEAGUES else CATALOG_LEAGUES:
            loaded = await self.get(one)
            if any(club_id in _teams(m) for m in loaded.matches) or any((r["team"] or {}).get("id") == club_id for r in loaded.table):
                code, found = one, loaded
                break
        matches = [m for c in (found, await self.get(CHAMPIONS_LEAGUE)) if c for m in c.matches if club_id in _teams(m)]
        return (code if found else None), found, sorted(matches, key=lambda m: m["utc_date"])


def _quiet(code: str) -> datetime | None:
    rows = supabase.table("notifier_state").select("value").eq("key", f"standings:{code}").limit(1).execute().data
    saved = (rows[0]["value"] if rows else None) or {}
    return datetime.fromisoformat(saved["quiet"]) if saved.get("quiet") else None


def _teams(match: dict[str, Any]) -> tuple[int | None, int | None]:
    return (match["home_team"] or {}).get("id"), (match["away_team"] or {}).get("id")


# -- one email --------------------------------------------------------------------------------------------------------
@dataclass
class Match:
    id: int
    at: datetime  # on the reader's clock
    timed: bool  # the hour is known
    competition: str
    home: dict[str, Any]
    away: dict[str, Any]
    at_home: bool  # the club
    goals: tuple[int, int] | None = None  # home, away
    penalties: tuple[int, int] | None = None
    won: bool = False

    @property
    def opponent(self) -> dict[str, Any]:
        return self.away if self.at_home else self.home

    @property
    def own_first(self) -> tuple[int, int] | None:
        return self.goals if self.at_home or self.goals is None else (self.goals[1], self.goals[0])


@dataclass
class Table:
    league: str
    place: int
    points: int
    gap: int  # to the first; for the first to the second
    other: str | None  # the club that the gap is to
    before: int | None = None  # their place a week ago, if we know it


@dataclass
class Player:
    label: str
    name: str
    line: str | None


@dataclass
class Facts:
    kind: str
    club_id: int
    club: str
    zone: str
    start: date
    end: date  # the last day
    results: list[Match]  # the latest first
    upcoming: list[Match]
    table: Table | None = None
    player: Player | None = None
    points: tuple[int, int] | None = None  # yours, the AI's
    open: int = 0
    club_colours: str | None = None

    @property
    def last(self) -> Match | None:
        return self.results[0] if self.results else None

    @property
    def won(self) -> bool:
        return bool(self.last and self.last.won)


def period(kind: str, monday: date) -> tuple[date, date]:
    """First and last day: the seven days before this Monday, with the night to it, or the calendar month before."""
    if kind == weekly_choices.MONTHLY:
        last = monday.replace(day=1) - timedelta(days=1)
        return last.replace(day=1), last
    return monday - timedelta(days=7), monday - timedelta(days=1)


def _match(m: dict[str, Any], club_id: int, zone: ZoneInfo) -> Match:
    at_home = m["home_team"]["id"] == club_id
    score = m["score"]
    goals = (score["home"], score["away"]) if m["status"] == "finished" and score["home"] is not None and score["away"] is not None else None
    kicks = score.get("penalties") or {}
    side = "home" if at_home else "away"
    return Match(
        m["id"], league.kickoff(m).astimezone(zone), m.get("status_raw") != "SCHEDULED", competition_name(m), m["home_team"], m["away_team"], at_home, goals,
        (kicks["home"], kicks["away"]) if goals and kicks.get("home") is not None and kicks.get("away") is not None else None,
        won=bool(goals) and (score.get("advanced") or score.get("winner")) == side,
    )  # fmt: skip


def _table(code: str, rows: list[dict[str, Any]], club_id: int) -> Table | None:
    row = next((r for r in rows if (r["team"] or {}).get("id") == club_id), None)
    if not row or not row["played"] or row["position"] is None or row["points"] is None or len(rows) < 2:
        return None
    other = rows[1] if row is rows[0] else rows[0]
    return Table(LEAGUE_NAMES[code], row["position"], row["points"], abs(row["points"] - other["points"]), _name(other["team"]))


def _season(scorer: dict[str, Any], league_name: str) -> str:
    """ "12 goals and 9 assists in La Liga this season." """
    counted = [f"{n} {word}{'' if n == 1 else 's'}" for n, word in ((scorer["goals"], "goal"), (scorer["assists"], "assist")) if n]
    return f"{' and '.join(counted)} {in_league(league_name)} this season."


def possessive(name: str) -> str:
    return f"{name}’" if name.endswith("s") else f"{name}’s"


def _player(facts: Facts, events: list[dict[str, Any]], scorers: list[dict[str, Any]], league_name: str | None) -> Player | None:
    """Who scored in the last match, if the saved details have every goal of it. Otherwise the club's top scorer in its league."""
    ours = [s for s in scorers if (s["team"] or {}).get("id") == facts.club_id and s["goals"] and s["player"].get("name")]
    goals = [e for e in events if e["type"] in ("goal", "penalty_goal", "own_goal")]
    last = facts.last
    if last and last.goals and len(goals) == sum(last.goals):
        side = "home" if last.at_home else "away"
        names = [e["player"] for e in goals if e["side"] == side and e["type"] != "own_goal" and e["player"]]
        if names:
            scored = list(dict.fromkeys(names))
            shown = [f"{name} ({names.count(name)})" if names.count(name) > 1 else name for name in scored]
            known = next((s for s in ours if _name_match(s["player"]["name"], scored[0])), None) if len(scored) == 1 else None
            label = f"Scored against {_name(last.opponent)}"
            return Player(label, " and ".join(filter(None, (", ".join(shown[:-1]), shown[-1]))), _season(known, league_name) if known and league_name else None)
    if ours and league_name:
        best = max(ours, key=lambda s: s["goals"])  # the first of those with as many
        return Player(f"{possessive(facts.club)} top scorer", best["player"]["name"], _season(best, league_name))
    return None


def _picks(user_id: str, monday: date) -> tuple[tuple[int, int] | None, set[int]]:
    """Points of the reader and the AI on the matches they picked in the League round before this Monday, as its page adds them up, and the
    matches they have picked since."""
    start = datetime(monday.year, monday.month, monday.day, tzinfo=timezone.utc)
    query = supabase.table("league_picks").select("external_match_id, kickoff, points").eq("user_id", user_id)
    rows = query.gte("kickoff", (start - timedelta(days=7)).isoformat()).execute().data or []
    round_ = {r["external_match_id"]: r["points"] for r in rows if league.kickoff({"utc_date": r["kickoff"]}) < start and r["points"] is not None}
    picked = {r["external_match_id"] for r in rows}
    if not round_:
        return None, picked
    model = 0
    for chunk in chunks(list(round_)):
        theirs = supabase.table("league_model_picks").select("external_match_id, points").in_("external_match_id", chunk).execute().data or []
        model += sum(r["points"] or 0 for r in theirs)
    return (sum(round_.values()), model), picked


async def collect(competitions: Competitions, reader: dict[str, Any], now: datetime) -> Facts | None:
    """`reader`: a row of weekly_choices.due. None if there is nothing to say: no match in the time, and none in the next 7 days. Raises NotNow."""
    club_id, kind, monday = reader["club_id"], reader["frequency"], date.fromisoformat(reader["monday"])
    try:
        zone = ZoneInfo(reader["time_zone"])
    except Exception:  # not a time zone here (any more): as in the database
        zone = ZoneInfo("UTC")
    code, home, found = await competitions.of_club(club_id, reader["league"])
    start, end = period(kind, monday)
    matches = [_match(m, club_id, zone) for m in found if m["status"] in ("finished", "scheduled") and None not in _teams(m)]
    night = NIGHT if kind == weekly_choices.WEEKLY else timedelta()
    results = [m for m in reversed(matches) if m.goals and start <= (m.at - night).date() <= end]
    upcoming = [_match(m, club_id, zone) for m in found if None not in _teams(m) and not league.is_locked(m, now)][:NEXT]
    if not results and not (upcoming and upcoming[0].at - now <= SOON):
        return None
    if results:
        end = max(end, results[0].at.date())
    shown = results[0] if results else upcoming[0]
    club = _name(shown.home if shown.at_home else shown.away) or "Your club"
    facts = Facts(kind, club_id, club, zone.key, start, end, results, upcoming, club_colours=home.colours.get(club_id) if home else None)
    if code and home:
        facts.table = _table(code, home.table, club_id)
    if facts.table:
        before = await run_in_threadpool(weekly_choices.last_of_club, club_id, weekly_choices.WEEKLY, reader["monday"])
        if before and before["place"] and date.fromisoformat(before["period"]) == monday - timedelta(days=7):
            facts.table.before = before["place"]
    last = next((m for m in found if results and m["id"] == results[0].id), None)
    events = await competitions.svc.saved_events(last) if last else []
    facts.player = _player(facts, events, home.scorers if home else [], LEAGUE_NAMES.get(code or ""))
    facts.points, picked = await run_in_threadpool(_picks, reader["user_id"], monday)
    facts.open = sum(m["id"] not in picked for m in await competitions.open_matches(now))
    return facts
