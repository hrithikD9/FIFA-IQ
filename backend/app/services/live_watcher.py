"""The live watcher: goals, kick-offs, results and countdowns, as soon as the football data has them.

Once a minute, while a match is on or about to start, it looks at the live feed that the site uses too. Between matches it only looks at the
list of matches from yesterday to tomorrow, every 5 minutes, which the notifier asks for as well. A look is one request to football-data.org
at most: a look at the list takes the place of one at the feed. The feed has only matches that are in play. So when one is missing from it,
because it is over, in extra time or suspended, the list says which.

What it knows is in the row `live_watch` of notifier_state, never only in memory, so a restart neither repeats nor loses a goal:

    at        when it last got an answer. After more than 15 minutes without one it only takes over the scores and tells nobody. The
              notifier still sends a missed kick-off or result.
    matches   by id: `score`, `at` (from when that is), `back`, `on`, `kickoff`
    goals     when the goals of the last 24 hours were sent, for /admin

It saves that after the notifications are written. If anything fails before, the next look finds the same goals, and nobody gets one twice:
a notification is unique per person and key. That is also why `back` counts how often a goal of the match was taken back, and is part of
the key from then on: 2-1, taken back, and 2-1 again are two goals ("goal:501:2-1" and "goal:501:2-1:1").

Who scored, and red cards, come from another service: live_events.py. A goal waits for the name a few seconds at most.
"""

from __future__ import annotations

import asyncio
import copy
import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Any

from starlette.concurrency import run_in_threadpool

from app.core.demo import demo_mode
from app.database import supabase
from app.services import jobs, match_alerts
from app.services.football import FootballService
from app.services.live_events import LiveEvents
from app.services.match_alerts import COUNTDOWN, GOAL, alert
from app.services.notifier import _name, competition_name, match_events, notifier_enabled
from app.services.providers import ProviderError

logger = logging.getLogger(__name__)

STATE = "live_watch"  # in notifier_state
EVERY = timedelta(seconds=60)
LIST_EVERY = timedelta(minutes=5)
LIST_RETRY = timedelta(minutes=2)  # if it didn't come; the minute between is for the live feed
LIST_KEEPS = timedelta(hours=1)  # so long an old copy is good enough for the countdowns
GAP = timedelta(minutes=15)
SOON = timedelta(minutes=5)  # it starts to look at the live feed so long before a kick-off,
LONGEST = timedelta(hours=4)  # and stops waiting for the end of a match so long after it
FORGET = timedelta(hours=36)
COUNTDOWNS = (("soon60", timedelta(hours=1), "1 hour"), ("soon15", timedelta(minutes=15), "15 minutes"))
LATE = timedelta(minutes=5)  # a countdown is never later than this
PLAYING = ("live", "halftime")


def _time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


# -- what to tell ---------------------------------------------------------------------------------------------
def goal_alert(match: dict[str, Any], score: list[int], scored: str, back: int) -> dict[str, Any]:
    """`scored`: home, away, or both when each side scored since the last look."""
    sides = {side: {"name": _name(match[f"{side}_team"]), "crest": match[f"{side}_team"].get("crest")} for side in ("home", "away")}
    who = "Both teams" if scored == "both" else sides[scored]["name"]
    return alert(
        match, GOAL, f"goal:{match['id']}:{score[0]}-{score[1]}" + (f":{back}" if back else ""),
        f"GOAL! {sides['home']['name']} {score[0]}–{score[1]} {sides['away']['name']}", f"{who} scored · {competition_name(match)}",
        {"match_id": match["id"], **sides, "score": score, "scored": scored, "competition": competition_name(match)},
        None if scored == "both" else sides[scored]["crest"],
    )  # fmt: skip


def countdowns(matches: list[dict[str, Any]], now: datetime) -> list[dict[str, Any]]:
    """Those due now. The key has the kick-off in it: a match that is moved is counted down again."""
    due = []
    for m in matches:
        if m["status"] != "scheduled" or m["status_raw"] == "SCHEDULED":  # only the day is fixed
            continue
        kickoff = _time(m["utc_date"])
        for name, before, words in COUNTDOWNS:
            if timedelta(0) <= now - (kickoff - before) <= LATE:
                title = f"{words} to kick-off: {_name(m['home_team'])} vs {_name(m['away_team'])}"
                due.append(alert(m, COUNTDOWN, f"{name}:{m['id']}:{m['utc_date']}", title, competition_name(m), {"kickoff": m["utc_date"]}))
    return due


def _event(match: dict[str, Any], now: datetime) -> list[dict[str, Any]]:
    """The kick-off or the result, word for word as the notifier has them, and with its keys."""
    return [alert(match, e.kind, e.key, e.title, e.body, e.data) for e in match_events([match], now)]


def _score(match: dict[str, Any]) -> list[int] | None:
    """None if it doesn't say, or during penalties: their kicks aren't goals."""
    score = match.get("score") or {}
    if "PENALTY_SHOOTOUT" in (match["status_raw"], score.get("duration")) or score.get("home") is None or score.get("away") is None:
        return None
    return [score["home"], score["away"]]


def take(state: dict[str, Any], matches: list[dict[str, Any]], fetched: datetime, now: datetime) -> tuple[dict[str, Any], list[dict[str, Any]], list[int]]:
    """Compare an answer of the football data, from the time `fetched`, with what is known. Returns the new state, the alerts, and the
    matches that are over."""
    state = copy.deepcopy(state)
    known, told, over = state["matches"], [], []
    in_time = state["at"] is not None and now - _time(state["at"]) <= GAP
    for m in matches:
        if not (m["home_team"] and m["away_team"] and m["utc_date"]):
            continue
        old, score, on = known.get(str(m["id"])), _score(m), m["status"] in PLAYING
        if old is None:
            if on:
                known[str(m["id"])] = {"score": score or [0, 0], "at": fetched.isoformat(), "back": 0, "on": True, "kickoff": m["utc_date"]}
                if in_time and not any(score or []):
                    told += _event(m, now)
            continue
        if fetched <= _time(old["at"]):
            continue  # an older copy, or the same one again
        tell = in_time and fetched - _time(old["at"]) <= GAP
        was_on, old["on"], old["at"], old["kickoff"] = old["on"], on, fetched.isoformat(), m["utc_date"]
        if on and score:
            rose = [name for name, before, after in zip(("home", "away"), old["score"], score) if after > before]
            old["back"] += any(after < before for before, after in zip(old["score"], score))
            old["score"] = score
            if rose and tell:
                told.append(goal_alert(m, score, "both" if len(rose) == 2 else rose[0], old["back"]))
        elif m["status"] == "finished" and was_on and tell:
            result = _event(m, now)
            told += result
            over += [m["id"]] * bool(result)
    state["at"] = now.isoformat()
    state["matches"] = {i: m for i, m in known.items() if now - _time(m["kickoff"]) < FORGET}
    return state, told, over


# -- looking ----------------------------------------------------------------------------------------------------
class LiveWatcher:
    """What it keeps in memory is only for deciding when to look at what. It is all gone after a restart, which costs one look at the list."""

    def __init__(self, svc: FootballService) -> None:
        self.svc = svc
        self.coming: list[dict[str, Any]] = []  # from the list: matches that are on or still to come
        self.coming_from: datetime | None = None
        self.list_due: datetime | None = None
        self.on: dict[int, datetime] = {}  # matches in play, with their kick-off
        self.missing: set[int] = set()  # those of them that the live feed doesn't have
        self.told: set[str] = set()  # countdowns
        self.ready = False  # the SQL has been run
        self.events = LiveEvents(svc)
        self.matches: dict[int, dict[str, Any]] = {}  # as the football data last had them
        self.known: dict[str, Any] | None = None  # `matches` of the state after this look; None if there was nothing to look at

    def _playing(self, now: datetime) -> bool:
        kickoffs = [_time(m["utc_date"]) for m in self.coming if m["status_raw"] != "SCHEDULED"] + list(self.on.values())
        return any(k - SOON <= now <= k + LONGEST for k in kickoffs)

    async def _answer(self, listing: bool, now: datetime) -> tuple[list[dict[str, Any]], datetime] | None:
        """What the football data says, and from when. None if it doesn't answer."""
        try:
            answer = await (self.svc.matches(now.date() - timedelta(days=1), now.date() + timedelta(days=1), None, None) if listing else self.svc.live())
        except ProviderError as exc:
            logger.info("Live watcher: the football data doesn't answer (%s)", type(exc).__name__)
            answer = None
        fetched = _time(answer["meta"]["fetched_at"]) if answer else None
        if listing:
            stale = answer is None or answer["meta"]["stale"]
            self.list_due = now + (LIST_RETRY if stale else LIST_EVERY)
            if answer and now - fetched <= LIST_KEEPS:
                self.coming = [m for m in answer["matches"] if m["status"] in ("scheduled", *PLAYING) and m["utc_date"] and m["home_team"] and m["away_team"]]
                self.coming_from = fetched
        return None if answer is None or answer["meta"]["stale"] else (answer["matches"], fetched)

    async def look(self, now: datetime | None = None) -> tuple[str, str] | None:
        """One look. Returns what to show on /admin, or None if there was nothing to look at."""
        now = now or datetime.now(timezone.utc)
        self.known = None
        if self.coming_from and now - self.coming_from > LIST_KEEPS:
            self.coming, self.coming_from = [], None
        playing = self._playing(now)
        listing = self.list_due is None or now >= self.list_due or (playing and bool(self.missing))
        if not (listing or playing or {c["key"] for c in countdowns(self.coming, now)} - self.told):
            return None
        if not self.ready:
            await run_in_threadpool(match_alerts.send, [])  # raises NotReady
            self.ready = True
        saved, on = await run_in_threadpool(_load)
        state = saved["value"] if saved else {"at": None, "matches": {}, "goals": []}
        if not on:
            if state["at"] is not None:  # what happens meanwhile isn't told later
                await run_in_threadpool(_save, saved, {**state, "at": None}, now)
            return None

        answer = await self._answer(listing, now) if listing or playing else None
        told, over = [], []
        if answer:
            state, told, over = take(state, *answer, now)
            self.matches = {} if listing else self.matches
            self.matches |= {m["id"]: m for m in answer[0]}
            await self.events.name_scorers(told, self.matches, now)
        due = countdowns(self.coming, now)
        self.told &= {c["key"] for c in due}
        told += [c for c in due if c["key"] not in self.told]
        if told:
            sent = await run_in_threadpool(match_alerts.send, told)
            self.told |= {c["key"] for c in due}
            state["goals"] += [now.isoformat() for t in told if t["kind"] == GOAL and sent.get(t["key"])]
        if over:
            await run_in_threadpool(match_alerts.over, over)
        if answer:
            state["goals"] = [at for at in state["goals"] if now - _time(at) < timedelta(hours=24)]
            await run_in_threadpool(_save, saved, state, now)
            self.on = {int(i): _time(m["kickoff"]) for i, m in state["matches"].items() if m["on"]}
            self.missing = self.missing & self.on.keys() if listing else self.on.keys() - {m["id"] for m in answer[0]}
        self.known = state["matches"]
        return self._shown(state, answered=answer is not None or not (listing or playing), now=now)

    async def look_at_events(self, now: datetime | None = None) -> None:
        """After a look: red cards, and asking for them. Never raises."""
        if self.known is not None:
            matches = {m["id"]: m for m in self.coming} | self.matches
            await self.events.look(list(matches.values()), self.known, now or datetime.now(timezone.utc))

    def _shown(self, state: dict[str, Any], answered: bool, now: datetime) -> tuple[str, str]:
        live, goals = sum(now <= k + LONGEST for k in self.on.values()), len(state["goals"])
        text = f"{'No match is' if not live else '1 match is' if live == 1 else f'{live} matches are'} live. {goals} goal{'' if goals == 1 else 's'} sent in the last 24 hours."
        return ("ok", text) if answered else ("degraded", f"{text} The football data didn't answer, trying again in a minute.")


def _load() -> tuple[dict[str, Any] | None, bool]:
    """The saved state (None at the very first look), and whether the alerts are on. One request."""
    rows = supabase.table("notifier_state").select("key, value, updated_at").in_("key", [STATE, match_alerts.SWITCH]).execute().data
    by_key = {r["key"]: r for r in rows}
    return by_key.get(STATE), by_key.get(match_alerts.SWITCH, {}).get("value") is not False


def _save(saved: dict[str, Any] | None, state: dict[str, Any], now: datetime) -> None:
    """Only if nobody else has saved since `saved` was read: during a deployment two servers run for a moment."""
    row = {"key": STATE, "value": state, "updated_at": now.isoformat()}
    if saved is None:
        done = supabase.table("notifier_state").upsert(row, on_conflict="key", ignore_duplicates=True).execute().data
    else:
        done = supabase.table("notifier_state").update(row).eq("key", STATE).eq("updated_at", saved["updated_at"]).execute().data
    if not done:
        logger.info("Live watcher: another server has just looked")


# -- the job ------------------------------------------------------------------------------------------------------
def watcher_enabled() -> bool:
    """With the notifier. Not in demo mode: nothing is ever live there."""
    return notifier_enabled() and not demo_mode()


async def live_watcher_loop(svc: FootballService) -> None:
    await asyncio.sleep(20)  # let the app finish starting
    watcher = LiveWatcher(svc)
    while True:
        try:
            shown = await watcher.look()
        except match_alerts.NotReady:
            shown = ("failed", f"Not set up: run {match_alerts.SQL_FILE} in Supabase.")
        except Exception as exc:  # never let the background task die
            logger.warning("Live watcher failed: %r", exc)
            shown = ("failed", f"The last look failed ({type(exc).__name__}), trying again in a minute.")
        if shown:
            await run_in_threadpool(jobs.record, jobs.LIVE_WATCHER, *shown)
        started = time.monotonic()
        await watcher.look_at_events()
        await asyncio.sleep(max(EVERY.total_seconds() - (time.monotonic() - started), 0))  # so the next goal never waits for it
