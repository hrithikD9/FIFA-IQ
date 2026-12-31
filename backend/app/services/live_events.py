"""Goals, kick-offs and red cards from API-Football, minutes before football-data.org has them. The live watcher asks for them, after its own work.

One request answers with all matches in play and their events. There are 100 a day, so:

- It only asks while a match is in play in which somebody would get an alert, and not while all of those are at half-time. Its own answers say
  that, as they are ahead: it starts at the kick-off time, and stops when the match is gone from them after the 90th minute.
- The time between two requests is what such matches still take today, divided by the requests left, and 2 minutes at least. The last 10 of
  a day stay unused. It never depends on how many people use the site.
- When the football data reports a goal that wasn't told from here, it asks at once for the name, if the last request is over a minute old, and as long as enough are left to look
  every 15 minutes until the last match ends: a red card that is older when it is seen isn't sent.

Results come only from football-data.org, and so does all that is counted: tables, grading, the League. If API-Football fails, is slow, or has
no key or requests left, goals and kick-offs go out as football-data.org has them, goals without a name. The match is found by competition,
kick-off and both teams. If that isn't certain, or the goals don't fit the score, nothing is told from here (`reading`). What becomes of a
reading is decided in live_watcher.py.

What it knows is in the row `live_events` of notifier_state, so a restart neither repeats a card nor asks more often:

    day, left, limit   the budget of this UTC day
    asked, answer      the last request, and how it went ({at, ok, text})
    teams              the teams that people get goals for: {clubs, nations, at}. Only ids of teams, nothing about people.
    matches            by our id: the `fixture` there, its `home` and `away` as our match has them, `kickoff`, `reds` (player ids), and how it was
                       there: `short` (its status, or OVER) and `played`, when it was last seen being played
    unmatched, sent    matches it couldn't find, and when red cards were sent, both for /admin

A request is counted before it is sent. Of two servers during a deployment only one gets to count it, and only that one asks.
"""

from __future__ import annotations

import asyncio
import copy
import html
import logging
from datetime import datetime, time, timedelta, timezone
from typing import Any, Awaitable, Callable

from starlette.concurrency import run_in_threadpool

from app.database import supabase
from app.services import match_alerts
from app.services.football import FootballService, normalize_name
from app.services.match_alerts import GOAL, alert
from app.services.match_details import KICKOFF_TOLERANCE, _team_score, _tokens, fix_text
from app.services.notifier import _name, competition_name
from app.services.paging import all_rows, pages
from app.services.providers import ProviderError

logger = logging.getLogger(__name__)

STATE = "live_events"  # in notifier_state
# football-data.org competition code -> API-Football league id. With a wrong one its matches are only listed on /admin as not found.
LEAGUES = {"PL": 39, "PD": 140, "BL1": 78, "SA": 135, "FL1": 61, "CL": 2, "ELC": 40, "DED": 88, "PPL": 94, "BSA": 71, "WC": 1, "EC": 4}
LIMIT, RESERVE = 100, 10  # requests a day; the answers say the real limit
LEAST = timedelta(minutes=2)  # between two requests,
AFTER_GOAL = timedelta(seconds=60)  # or this for a goal; an answer that is older names no scorer
DAY_STARTS = timedelta(minutes=2)  # after midnight UTC, so that a clock that is a little off doesn't spend the new day's requests
MATCH_TAKES = timedelta(minutes=115)
OVERTIME = timedelta(minutes=10)  # a match that takes longer: so much is still expected
QUICK, PATIENCE = 4, 8  # seconds to wait for an answer: with a goal to tell, and otherwise
TEAMS_EVERY, TEAMS_RETRY = timedelta(hours=1), timedelta(minutes=10)
ASKED_EVERY = timedelta(minutes=5)
USERS_PAGE = 200
TOO_OLD = timedelta(minutes=15)  # a red card that is seen so late isn't sent
MISSING_AFTER = timedelta(minutes=10)
DAY, FORGET = timedelta(hours=24), timedelta(hours=36)
IN_PLAY = {"1H", "HT", "2H", "ET", "BT", "P", "LIVE", "INT"}
OVER = "over"  # it was in the 90th minute or later, and then no longer among the matches in play
HALF_TIME = timedelta(minutes=20)  # after it was last seen being played it isn't asked for so long: up to 2 minutes, the break, and going back out
STARTS = timedelta(minutes=2), timedelta(minutes=10)  # so long after the kick-off time it asks for a match that hasn't started yet
NEW = {"day": None, "left": LIMIT, "limit": LIMIT, "asked": None, "answer": None, "teams": {"clubs": [], "nations": [], "at": None}, "matches": {}, "unmatched": {}, "sent": []}


def _time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


# -- finding the match ------------------------------------------------------------------------------------------
_LETTERS = str.maketrans({"ø": "o", "ł": "l", "đ": "d", "ı": "i", "ß": "ss", "æ": "ae"})
_SAME = {"wolves": "wolverhampton", "rennes": "rennais", "st": "saint", "kobenhavn": "copenhagen"}


def _words(name: str | None) -> set[str]:
    return {_SAME.get(word, word) for word in (t.translate(_LETTERS) for t in _tokens(name))}


def _alike(team: dict[str, Any], name: str | None) -> int:
    """2 for the same name, 1 if all words of one name are in the other. One shared word isn't enough: that is Real Madrid and Atlético Madrid."""
    if _team_score(team, name) == 2:
        return 2
    theirs, full, short = _words(name), _words(team.get("name")), _words(team.get("short_name"))
    return int(bool(theirs) and (theirs <= full | short or any(ours and ours <= theirs for ours in (full, short))))


def find(match: dict[str, Any], fixtures: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Our normalized match among theirs: {fixture, home, away}, with their ids of our home and away team. None if it isn't certain."""
    found = []
    for item in fixtures:
        fixture, teams = item.get("fixture") or {}, item.get("teams") or {}
        first, second = teams.get("home") or {}, teams.get("away") or {}
        if (item.get("league") or {}).get("id") != LEAGUES.get((match.get("competition") or {}).get("code"), -1) or None in (fixture.get("id"), first.get("id"), second.get("id")):
            continue
        if not fixture.get("date") or abs(_time(fixture["date"]) - _time(match["utc_date"])) > KICKOFF_TOLERANCE:
            continue
        for home, away in ((first, second), (second, first)):  # the other way round on neutral ground
            alike = _alike(match["home_team"], home.get("name")), _alike(match["away_team"], away.get("name"))
            if all(alike):
                found.append((sum(alike), {"fixture": fixture["id"], "home": home["id"], "away": away["id"]}))
    found.sort(key=lambda f: -f[0])
    return None if not found or (len(found) > 1 and found[0][0] == found[1][0]) else found[0][1]


# -- reading the events -------------------------------------------------------------------------------------------
def _text(event: dict[str, Any], name: str) -> str:
    return str(event.get(name) or "").strip().lower()


def _player(event: dict[str, Any]) -> str | None:
    return fix_text(html.unescape(str((event.get("player") or {}).get("name") or "")).strip()) or None


def _when(event: dict[str, Any]) -> tuple[int, int]:
    clock = event.get("time") or {}
    return clock.get("elapsed") or 0, clock.get("extra") or 0


def _minute(event: dict[str, Any]) -> str:
    """"67’", or "90+3’"."""
    minute, extra = _when(event)
    return f"{minute}+{extra}’" if extra > 0 else f"{minute}’"


def _side(event: dict[str, Any], found: dict[str, Any]) -> str | None:
    return {found["home"]: "home", found["away"]: "away"}.get((event.get("team") or {}).get("id"))


def _ways(item: dict[str, Any], found: dict[str, Any], score: list[int]) -> list[list[dict[str, Any]]]:
    """The goals of the events, the oldest first: {side, who, at, text, event}. More than once if they can be read in several ways, and not at
    all unless the goals of each side are those of the score. `text`: "Raphinha 31’", "Raphinha 31’ (pen)" or "Own goal: Raphinha 31’"."""
    goals = [e for e in item.get("events") or [] if _text(e, "type") == "goal" and _text(e, "detail") != "missed penalty" and "shootout" not in _text(e, "comments")]
    if any(_side(e, found) is None or _text(e, "detail") not in ("normal goal", "penalty", "own goal") for e in goals):
        return []
    goals.sort(key=_when)
    ways: list[list[dict[str, Any]]] = []
    for swap in (False, True):  # an own goal may be under the team that got it, or under the player's own: whichever fits the score
        sides = [{"home": "away", "away": "home"}[_side(e, found)] if swap and _text(e, "detail") == "own goal" else _side(e, found) for e in goals]
        if [sides.count("home"), sides.count("away")] != score:
            continue
        way = []
        for e, side in zip(goals, sides):
            name, detail = _player(e), _text(e, "detail")
            text = f"{name} {_minute(e)}" if name and _when(e)[0] else None
            text = text and (f"Own goal: {text}" if detail == "own goal" else f"{text} (pen)" if detail == "penalty" else text)
            who = text and f"{(e.get('player') or {}).get('id') or normalize_name(name)}:{_minute(e)}"
            way.append({"side": side, "who": who, "at": list(_when(e)), "text": text, "event": e})
        if way not in ways:
            ways.append(way)
    return ways


def last_goal(item: dict[str, Any], found: dict[str, Any], score: list[int], scored: str) -> dict[str, Any] | None:
    """The last goal of the side `scored`, as in `_ways`. None unless the goals of each side are those of the score, and it is certain which."""
    last = [goals[-1] for way in _ways(item, found, score) if (goals := [g for g in way if g["side"] == scored])]
    return last[0] if last and last[0]["text"] and all(g["text"] == last[0]["text"] for g in last) else None


def scorer(item: dict[str, Any], found: dict[str, Any], score: list[int], scored: str) -> str | None:
    goal = last_goal(item, found, score, scored)
    return goal and goal["text"]


def with_scorer(goal: dict[str, Any], text: str) -> dict[str, Any]:
    """An alert about a goal, with who scored it."""
    return {**goal, "body": f"{text} · {goal['data']['competition']}", "data": {**goal["data"], "scorer": text}}


def _cancelled(item: dict[str, Any], found: dict[str, Any]) -> list[dict[str, Any]]:
    """Goals that VAR took back: {side, at, player}. The word for it differs ("Goal cancelled", "Goal Disallowed - offside")."""
    return [
        {"side": _side(e, found), "at": list(_when(e)), "player": (e.get("player") or {}).get("id")}
        for e in item.get("events") or [] if _text(e, "type") == "var" and "goal" in _text(e, "detail") and "confirm" not in _text(e, "detail")
    ]  # fmt: skip


def reading(item: dict[str, Any], found: dict[str, Any], now: datetime) -> dict[str, Any] | None:
    """What an answer from `now` says about a match in play, only if it is certain: its goals are those of its score. None during penalties.

    {score, goals: [{side, who, at, text, fresh}], cancelled, started}. `fresh`: in the last 15 minutes. `started`: it has just kicked off."""
    fixture, names = item["fixture"], ("home", "away")
    status, theirs, scored = fixture.get("status") or {}, item.get("teams") or {}, item.get("goals") or {}
    if status.get("short") not in IN_PLAY - {"P"}:
        return None
    by_team = {(theirs.get(side) or {}).get("id"): scored.get(side) for side in names}
    score = [by_team.get(found[side]) for side in names]
    cancelled = _cancelled(item, found)
    ways = _ways(item, found, score)
    if not ways:  # the goal that was taken back may still be among the events
        left = [
            e for e in item.get("events") or []
            if not (_text(e, "type") == "goal" and any(c["player"] and c["player"] == (e.get("player") or {}).get("id") and c["at"] >= list(_when(e)) for c in cancelled))
        ]  # fmt: skip
        ways = _ways({"events": left}, found, score)
    if len(ways) != 1:
        return None
    goals = []
    for g in ways[0]:
        age = _age(item, g["event"], now)
        goals.append({**{k: g[k] for k in ("side", "who", "at", "text")}, "fresh": age is not None and age <= TOO_OLD})
    return {"score": score, "goals": goals, "cancelled": cancelled, "started": status["short"] == "1H" and (status.get("elapsed") or 0) <= TOO_OLD.total_seconds() / 60}


def _age(item: dict[str, Any], event: dict[str, Any], now: datetime) -> timedelta | None:
    """How long ago it was. None if that can't be told."""
    minute, extra = _when(event)
    fixture = item["fixture"]
    periods, elapsed = fixture.get("periods") or {}, (fixture.get("status") or {}).get("elapsed")
    started, played = (periods.get("first"), minute) if minute <= 45 else (periods.get("second"), minute - 45)
    if started and minute <= 90:
        return now - datetime.fromtimestamp(started, timezone.utc) - timedelta(minutes=played + extra)
    return timedelta(minutes=elapsed - minute) if elapsed is not None else None


def red_cards(item: dict[str, Any], found: dict[str, Any], now: datetime) -> list[dict[str, Any]]:
    """Who was sent off in the last 15 minutes: {id, player, minute, side, second_yellow}, one for each player."""
    if ((item["fixture"].get("status") or {}).get("short")) not in IN_PLAY:
        return []
    events = item.get("events") or []
    out: dict[int, dict[str, Any]] = {}
    for e in events:
        player, detail, side = (e.get("player") or {}).get("id"), _text(e, "detail"), _side(e, found)
        if _text(e, "type") != "card" or not ("red card" in detail or "second yellow" in detail) or not (player and _player(e) and side and _when(e)[0]):
            continue
        age = _age(item, e, now)
        if age is None or age > TOO_OLD or "coach" in _text(e, "comments"):
            continue
        theirs = [_text(o, "detail") for o in events if (o.get("player") or {}).get("id") == player and _text(o, "type") in ("card", "var")]
        if any("card" in d and "cancel" in d for d in theirs):
            continue
        second = any("second yellow" in d for d in theirs) or theirs.count("yellow card") >= 2
        out.setdefault(player, {"id": player, "player": _player(e), "minute": _minute(e), "side": side, "second_yellow": second})
    return list(out.values())


def red_alert(match: dict[str, Any], red: dict[str, Any], score: list[int]) -> dict[str, Any]:
    """`kind` is that of a goal: the same people get it, with the same switches, and it leaves the bell with the goals. Its `score` isn't a list
    as a goal's is, so that a page from before red cards shows an ordinary pop-up, not the goal card."""
    sides = {side: {"name": _name(match[f"{side}_team"]), "crest": match[f"{side}_team"].get("crest")} for side in ("home", "away")}
    team, competition = sides[red["side"]], competition_name(match)
    result = f"{sides['home']['name']} {score[0]}–{score[1]} {sides['away']['name']}"
    return alert(
        match, GOAL, f"red:{match['id']}:{red['id']}", f"Red card: {red['player']} ({team['name']})",
        " · ".join([red["minute"], *["Second yellow"] * red["second_yellow"], result, competition]),
        {"match_id": match["id"], "card": "red", "second_yellow": red["second_yellow"], "player": red["player"], "minute": red["minute"], "side": red["side"],
         **sides, "score": {"home": score[0], "away": score[1]}, "competition": competition},
        team["crest"],
    )  # fmt: skip


def _same_person(a: str | None, b: str | None) -> bool:
    """"D. Simeone" and "Diego Simeone", but not "Giuliano Simeone"."""
    one, two = normalize_name(a).replace(".", " ").split(), normalize_name(b).replace(".", " ").split()
    return bool(one and two) and one[-1] == two[-1] and one[0][0] == two[0][0]


# -- the budget -----------------------------------------------------------------------------------------------------
def _day(now: datetime) -> datetime:
    """When this day of requests began."""
    return datetime.combine((now - DAY_STARTS).date(), time(), timezone.utc) + DAY_STARTS


def of_today(state: dict[str, Any], now: datetime) -> dict[str, Any]:
    day = _day(now).date().isoformat()
    return state if state["day"] == day else {**state, "day": day, "left": state["limit"]}


def minutes_to_come(matches: list[dict[str, Any]], now: datetime) -> float:
    """How long at least one of them is on from now until the day ends."""
    ends, total, until = _day(now) + timedelta(days=1), 0.0, now
    for kickoff in sorted(_time(m["utc_date"]) for m in matches):
        end = min(max(kickoff + MATCH_TAKES, now + OVERTIME), ends)
        total += max((end - max(kickoff, until)).total_seconds(), 0)
        until = max(until, end)
    return total / 60


def interval(matches: list[dict[str, Any]], left: int, now: datetime) -> timedelta | None:
    """Between two requests. None if there are none to spend."""
    return max(LEAST, timedelta(minutes=minutes_to_come(matches, now) / (left - RESERVE))) if left > RESERVE else None


# -- who would get an alert -------------------------------------------------------------------------------------------
def _without_goals() -> set[str]:
    """People who switched goals and red cards off."""
    return {r["user_id"] for r in all_rows(lambda: supabase.table("notification_prefs").select("user_id").eq("prefs->>goal", "false").order("user_id"))}


def _teams() -> tuple[list[int], list[int]]:
    """The clubs and national teams that somebody gets goals for. A page at a time, and only the ids of the teams stay in memory."""
    off, clubs, nations = _without_goals(), set(), set()
    for rows in pages(lambda: supabase.table("follows").select("id, user_id, entity_type, entity_id, meta").order("id")):
        for r in rows:
            if r["user_id"] in off:
                continue
            if r["entity_type"] == "player":
                clubs.add((r.get("meta") or {}).get("team_id"))
            elif r["entity_type"] in ("club", "national_team"):
                (clubs if r["entity_type"] == "club" else nations).add(r["entity_id"])
    page = 1
    while True:
        users = supabase.auth.admin.list_users(page=page, per_page=USERS_PAGE)
        for u in users:
            favorites = (u.user_metadata or {}).get("favorites")
            if isinstance(favorites, dict) and str(u.id) not in off:
                for name, into in (("club", clubs), ("national_team", nations)):
                    team = favorites.get(name)
                    if isinstance(team, dict) and type(team.get("id")) is int:
                        into.add(team["id"])
        if len(users) < USERS_PAGE:
            return tuple(sorted(i for i in ids if type(i) is int) for ids in (clubs, nations))  # type: ignore[return-value]
        page += 1


def _asked_for(match_ids: list[int]) -> set[int]:
    """Those of these matches that somebody chose "Notify me" for."""
    rows = all_rows(lambda: supabase.table("match_watches").select("user_id, match_id").in_("match_id", match_ids).order("user_id").order("match_id"))
    off = _without_goals() if rows else set()
    return {r["match_id"] for r in rows if r["user_id"] not in off}


# -- the state --------------------------------------------------------------------------------------------------------
def _load() -> dict[str, Any] | None:
    rows = supabase.table("notifier_state").select("key, value, updated_at").eq("key", STATE).limit(1).execute().data
    return rows[0] if rows else None


def _save(saved: dict[str, Any] | None, state: dict[str, Any], now: datetime) -> dict[str, Any] | None:
    """The new row. None if another server has saved since `saved` was read."""
    row = {"key": STATE, "value": state, "updated_at": now.isoformat()}
    if saved is None:
        done = supabase.table("notifier_state").upsert(row, on_conflict="key", ignore_duplicates=True).execute().data
    else:
        done = supabase.table("notifier_state").update(row).eq("key", STATE).eq("updated_at", saved["updated_at"]).execute().data
    return done[0] if done else None


def numbers(now: datetime | None = None) -> dict[str, Any]:
    """For /admin."""
    now = now or datetime.now(timezone.utc)
    row = _load()
    state = of_today({**NEW, **(row["value"] if row else {})}, now)
    return {
        "used": max(state["limit"] - state["left"], 0), "left": state["left"], "reserve": RESERVE, "answer": state["answer"],
        "unmatched": [m["match"] for m in state["unmatched"].values() if now - _time(m["at"]) < DAY],
        "sent": sum(now - _time(at) < DAY for at in state["sent"]),
    }  # fmt: skip


# -- asking -----------------------------------------------------------------------------------------------------------
Said = list[tuple[dict[str, Any], dict[str, Any]]]  # our matches, each with its `reading`
Tell = Callable[[Said, datetime], Awaitable[dict[str, dict[str, Any]]]]


class LiveEvents:
    """Used by the live watcher only, one call after the other. Nothing here ever raises: goals don't depend on it."""

    def __init__(self, svc: FootballService) -> None:
        self.svc, self.provider = svc, svc.af
        self.row: dict[str, Any] | None = None
        self.state: dict[str, Any] | None = None  # None until it was read, and after another server has saved
        self.fixtures: list[dict[str, Any]] = []  # the last answer
        self.answered: datetime | None = None
        self.new = False  # its red cards haven't been looked at
        self.asked_for: set[int] = set()
        self.asked_for_at: datetime | None = None
        self.teams_tried: datetime | None = None
        self.wanted: list[dict[str, Any]] = []  # today's matches in which somebody would get an alert

    @property
    def _on(self) -> bool:
        return self.provider is not None and self.provider.configured

    async def _start(self, now: datetime) -> dict[str, Any]:
        if self.state is None:
            self.row = await run_in_threadpool(_load)
            self.state = {**copy.deepcopy(NEW), **(self.row["value"] if self.row else {})}
        self.state = of_today(self.state, now)
        return self.state

    async def _keep(self, now: datetime) -> bool:
        self.row = await run_in_threadpool(_save, self.row, copy.deepcopy(self.state), now)
        if self.row is None:
            self.state = None
        return self.row is not None

    async def _ask(self, now: datetime, patience: float) -> None:
        state = self.state
        if state["left"] <= RESERVE:
            return
        state["left"], state["asked"] = state["left"] - 1, now.isoformat()
        if not await self._keep(now):
            logger.info("Live events: another server has just asked")
            return
        provider, text = self.provider, None
        try:
            self.fixtures = await asyncio.wait_for(provider.live(LEAGUES.values()), patience)
            self.answered, self.new = now, True
        except TimeoutError:
            text = "No answer in time."
        except ProviderError:
            text = provider.problem or "No answer."
        count = len(self.fixtures)
        state["answer"] = {"at": now.isoformat(), "ok": text is None, "text": text or f"{'1 match' if count == 1 else f'{count} matches'} in play."}
        if provider.remaining is not None:
            state["left"] = provider.remaining
        if provider.daily_limit:
            state["limit"] = provider.daily_limit

    def _wanted(self, match: dict[str, Any]) -> bool:
        teams = self.state["teams"]["nations" if match["is_international"] else "clubs"]
        return match["home_team"]["id"] in teams or match["away_team"]["id"] in teams or match["id"] in self.asked_for

    def _item(self, match: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]] | None:
        """The match in the last answer, and what is known about it there. Once found it is remembered."""
        known = self.state["matches"]
        key = str(match["id"])
        if key not in known and (found := find(match, self.fixtures)):
            known[key] = {**found, "kickoff": match["utc_date"], "reds": []}
        item = next((f for f in self.fixtures if (f.get("fixture") or {}).get("id") == known[key]["fixture"]), None) if key in known else None
        return (item, known[key]) if item else None

    async def name_scorers(self, told: list[dict[str, Any]], matches: dict[int, dict[str, Any]], now: datetime) -> None:
        """Puts the scorer into the goals among `told`, and `who` for the live watcher, if that is known within a few seconds."""
        goals = [t for t in told if t["kind"] == GOAL and t["data"]["scored"] != "both"]
        if not (goals and self._on):
            return
        try:
            state = await self._start(now)
            if not any(self._wanted(matches[t["match_id"]]) for t in goals):
                return
            enough = state["left"] - RESERVE > minutes_to_come(self.wanted, now) * 60 / TOO_OLD.total_seconds()
            if enough and (state["asked"] is None or now - _time(state["asked"]) > AFTER_GOAL):
                await self._ask(now, QUICK)
            if self.state is None or self.answered is None or now - self.answered > AFTER_GOAL:
                return
            for t in goals:
                here = self._item(matches[t["match_id"]])
                goal = here and last_goal(*here, t["data"]["score"], t["data"]["scored"])
                if goal:
                    t |= {**with_scorer(t, goal["text"]), "who": goal["who"]}
        except Exception as exc:
            logger.warning("Live events: no scorer (%s)", type(exc).__name__)

    async def look(self, matches: list[dict[str, Any]], playing: dict[str, dict[str, Any]], now: datetime, tell: Tell) -> None:
        """Asks if it is time to, has the live watcher `tell` the goals and kick-offs, and sends the red cards. `matches`: ours, from yesterday to
        tomorrow. `playing`: what the live watcher knows about each, by id: `on` and `score`; `tell` returns it as it is after that."""
        ours = [m for m in matches if m["home_team"] and m["away_team"] and m["utc_date"] and (m.get("competition") or {}).get("code") in LEAGUES]
        if not (ours and self._on):
            return
        try:
            state = await self._start(now)
            on = [m for m in ours if playing.get(str(m["id"]), {}).get("on")]
            to_come = [m for m in ours if m in on or (m["status"] == "scheduled" and minutes_to_come([m], now) > 0)]
            if to_come:
                await self._read_who(to_come, now)
            self.wanted = [m for m in to_come if self._wanted(m)]
            if any(self._worth_asking(m, m in on, now) for m in self.wanted):
                wait = interval(self.wanted, state["left"], now)
                if wait and (state["asked"] is None or now - _time(state["asked"]) >= wait):
                    await self._ask(now, PATIENCE)
                    if self.state is None:
                        return
            if self.new:
                starting = [m for m in ours if m not in on and m["status"] == "scheduled" and abs(now - _time(m["utc_date"])) <= KICKOFF_TOLERANCE]
                said = [(m, says) for m in on + starting if (here := self._item(m)) and (says := reading(*here, self.answered))]
                self._note(now)
                playing = await tell(said, self.answered)  # its own time: if something fails here, the next look goes through the same answer again
                on += [m for m in starting if str(m["id"]) in playing]
                await self._work_through(on, playing, now)
                self.new = False  # if it fails, the next look does it again
            self._tidy(now)
            if self.row is None or state != self.row["value"]:
                await self._keep(now)
        except Exception as exc:
            logger.warning("Live events failed: %s", type(exc).__name__)

    def _worth_asking(self, match: dict[str, Any], on: bool, now: datetime) -> bool:
        """Whether it is being played, as far as is known. The answers from here come first, football-data.org is minutes behind."""
        there = self.state["matches"].get(str(match["id"])) or {}
        if there.get("short") == "HT":
            return now - _time(there["played"]) >= HALF_TIME
        if there.get("short"):
            return there["short"] != OVER
        return match["status"] != "halftime" if on else STARTS[0] <= now - _time(match["utc_date"]) <= STARTS[1]

    def _note(self, now: datetime) -> None:
        """How the matches that were found are in the last answer."""
        there = {(f.get("fixture") or {}).get("id"): f["fixture"].get("status") or {} for f in self.fixtures if f.get("fixture")}
        for m in self.state["matches"].values():
            status = there.get(m["fixture"])
            if status:
                m["short"], m["late"] = status.get("short"), (status.get("elapsed") or 0) >= 90
                if m["short"] != "HT" or "played" not in m:
                    m["played"] = now.isoformat()
            elif m.get("late"):
                m["short"] = OVER

    async def _read_who(self, matches: list[dict[str, Any]], now: datetime) -> None:
        teams = self.state["teams"]
        if (teams["at"] is None or now - _time(teams["at"]) >= TEAMS_EVERY) and (self.teams_tried is None or now - self.teams_tried >= TEAMS_RETRY):
            self.teams_tried = now
            try:
                clubs, nations = await run_in_threadpool(_teams)
                self.state["teams"] = {"clubs": clubs, "nations": nations, "at": now.isoformat()}
            except Exception as exc:  # the teams from before stay
                logger.warning("Live events: couldn't read who gets goals (%s)", type(exc).__name__)
        if self.asked_for_at is None or now - self.asked_for_at >= ASKED_EVERY:
            self.asked_for = set()
            others = [m["id"] for m in matches if not self._wanted(m)]
            self.asked_for = await run_in_threadpool(_asked_for, others) if others else set()
            self.asked_for_at = now

    async def _is_coach(self, match: dict[str, Any], red: dict[str, Any]) -> bool:
        """By the saved list of teams, if there is one. Never asks the provider."""
        listed = await self.svc.cache.saved(self.svc._fd_key(f"competitions/{match['competition']['code']}/teams"))
        team = next((t for t in (listed or {}).get("teams") or [] if t.get("id") == match[f"{red['side']}_team"]["id"]), {})
        return _same_person((team.get("coach") or {}).get("name"), red["player"]) and not any(_same_person(p.get("name"), red["player"]) for p in team.get("squad") or [])

    async def _work_through(self, on: list[dict[str, Any]], playing: dict[str, dict[str, Any]], now: datetime) -> None:
        """The red cards of the last answer, and the matches it doesn't have."""
        alerts, reds = [], []
        for m in on:
            here = self._item(m)
            if here is None:
                if str(m["id"]) not in self.state["matches"] and now - _time(m["utc_date"]) >= MISSING_AFTER:
                    self.state["unmatched"][str(m["id"])] = {"match": f"{_name(m['home_team'])} vs {_name(m['away_team'])}", "at": now.isoformat()}
                continue
            self.state["unmatched"].pop(str(m["id"]), None)
            for red in red_cards(*here, now):
                if red["id"] not in here[1]["reds"] and not await self._is_coach(m, red):
                    alerts.append(red_alert(m, red, playing[str(m["id"])]["score"]))
                    reds.append((here[1]["reds"], red["id"]))
        if alerts:
            sent = await run_in_threadpool(match_alerts.send, alerts)
            for of_match, player in reds:
                of_match.append(player)
            self.state["sent"] += [now.isoformat() for a in alerts if sent.get(a["key"])]

    def _tidy(self, now: datetime) -> None:
        state = self.state
        state["matches"] = {i: m for i, m in state["matches"].items() if now - _time(m["kickoff"]) < FORGET}
        state["unmatched"] = {i: m for i, m in state["unmatched"].items() if now - _time(m["at"]) < DAY}
        state["sent"] = [at for at in state["sent"] if now - _time(at) < DAY]
