"""The live watcher: goals, kick-offs, results and countdowns, as soon as the football data has them.

A goal or a kick-off is told by whoever knows it first: football-data.org, or API-Football (live_events.py), which is minutes ahead but can't be
asked every minute. Both have the same keys and texts, so nobody gets one twice.

Once a minute, while a match is on or about to start, it looks at the live feed that the site uses too. Between matches it only looks at the
list of matches from yesterday to tomorrow, every 5 minutes, which the notifier asks for as well. A look is one request to football-data.org
at most: a look at the list takes the place of one at the feed. The feed has only matches that are in play. So when one is missing from it,
because it is over, in extra time or suspended, the list says which.

What it knows is in the row `live_watch` of notifier_state, never only in memory, so a restart neither repeats nor loses a goal:

    at        when it last got an answer. After more than 15 minutes without one it only takes over the scores and tells nobody. The
              notifier still sends a missed kick-off or result.
    matches   by id: `score`, `at` (from when that is), `back`, `on` (for football-data.org), `kickoff`, and for "one score per match":
                shown   the most goals that each source (feed, list, events) has had of those in `score`
                less    since when a source has fewer goals than that
                gone    by side: [its number, until when], a goal taken back that football-data.org may still be about to show
                news    what is new since the last 15 minutes: [home, away, when], 0 for a team that didn't score then. The site shows at
                        least that (told_scores.py).
                goals   the goals of `score`, as API-Football has them: {side, who, at}
                told    `who` of every goal so far: player and minute
    goals     when the goals of the last 24 hours were sent, for /admin

One score per match: the sources don't change at the same moment, and an answer can be older than the one before, above all the list. (Until
December 2026 one lower answer was a goal taken back, so an old list between two looks at the feed sent a goal twice.) So fewer goals than are
known mean nothing by themselves. A goal was taken back if

- API-Football has a VAR event for it, and the goal no longer, or
- a source that had shown it has fewer goals in two answers at least a minute apart (the feed or API-Football; the list only for a match that
  the feed doesn't have, as in extra time), or
- the feed still doesn't have it 15 minutes after it was told, or
- football-data.org has fewer goals of one team and more of the other: that answer isn't an older one.

It saves that after the notifications are written. If anything fails before, the next look finds the same goals, and nobody gets one twice:
a notification is unique per person and key. That is also why `back` counts how often a goal of the match was taken back, and is part of
the key from then on: 2-1, taken back, and 2-1 again are two goals ("goal:501:2-1" and "goal:501:2-1:1"), unless it is the same player in the
same minute: that is the same goal, and isn't sent.

Results come only from football-data.org. A goal of its own waits for the name of the scorer a few seconds at most.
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
from app.services import jobs, match_alerts, told_scores
from app.services.football import FootballService
from app.services.live_events import LiveEvents, Said, with_scorer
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
SIDES = ("home", "away")
TWICE = timedelta(minutes=1)  # so far apart are two answers without a goal, at least
VAR_TAKES = 10  # minutes of play from a goal until it is taken back, at most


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


def _penalties(match: dict[str, Any]) -> bool:
    return "PENALTY_SHOOTOUT" in (match["status_raw"], (match.get("score") or {}).get("duration"))


def _score(match: dict[str, Any]) -> list[int] | None:
    """None if it doesn't say, or during penalties: their kicks aren't goals."""
    score = match.get("score") or {}
    if _penalties(match) or score.get("home") is None or score.get("away") is None:
        return None
    return [score["home"], score["away"]]


# -- one score per match --------------------------------------------------------------------------------------
Match = dict[str, Any]  # what is known about one, in the state


def _match(known: dict[str, Match], match: dict[str, Any], score: list[int], at: str, on: bool) -> Match:
    known[str(match["id"])] = {
        "score": score, "at": at, "back": 0, "on": on, "kickoff": match["utc_date"], "shown": {}, "less": {}, "gone": {}, "news": [], "goals": [], "told": [],
    }  # fmt: skip
    return known[str(match["id"])]


def _taken_back(old: Match, score: list[int], until: str | None = None) -> None:
    """Some of its goals don't count, this is the score. `until`: football-data.org may be about to show them, until then."""
    for i, side in enumerate(SIDES):
        if until and score[i] < old["score"][i]:
            has_it = old["shown"].get("feed", [0, 0])[i] >= old["score"][i]
            old["gone"][side] = [old["score"][i], None if has_it else until]  # None: until it has shown fewer again
    old["back"] += 1
    old["score"] = score
    old["less"] = {}
    old["shown"] = {source: [min(a, b) for a, b in zip(has, score)] for source, has in old["shown"].items()}
    old["news"] = [[min(h, score[0]), min(a, score[1]), at] for h, a, at in old["news"]]
    for side, count in zip(SIDES, score):
        while sum(g["side"] == side for g in old["goals"]) > count:
            old["goals"].remove([g for g in old["goals"] if g["side"] == side][-1])


def _fewer(old: Match, source: str, score: list[int], at: str) -> bool:
    """`source` has fewer goals, at that time. Whether that is certain."""
    since = old["less"].setdefault(source, at)
    has = old["shown"].get(source, [0, 0])
    behind = [i for i in (0, 1) if score[i] < old["score"][i]]
    had = all(has[i] >= old["score"][i] for i in behind)
    too_late = source != "events" and not any(news[i] > score[i] for news in old["news"] for i in behind)
    return (had or too_late) and _time(at) - _time(since) >= TWICE


def _seen(old: Match, source: str, score: list[int]) -> None:
    """Remember what a source has shown, once `old` has the right score."""
    has = old["shown"].get(source, [0, 0])
    old["shown"][source] = [max(before, min(now, right)) for before, now, right in zip(has, score, old["score"])]
    if not any(now < right for now, right in zip(score, old["score"])):
        old["less"].pop(source, None)


def _without_gone(old: Match, score: list[int], at: str) -> list[int]:
    """A score of football-data.org without a goal that is known to be taken back."""
    score = list(score)
    for i, side in enumerate(SIDES):
        if side not in old["gone"]:
            continue
        number, until = old["gone"][side]
        if until and at >= until or score[i] > number or (score[i] < number and until is None):
            del old["gone"][side]
        elif score[i] == number:
            old["gone"][side] = [number, None]
            score[i] -= 1
    return score


def _football_data(old: Match, match: dict[str, Any], source: str, alone: bool, score: list[int], at: str, tell: bool) -> list[dict[str, Any]]:
    """Its score, from the feed or the list; `alone`: the feed doesn't have the match. Returns the alert, if there is one."""
    if source == "list" and not alone and old["back"]:
        return []  # it may still have the goal that was taken back
    score = _without_gone(old, score, at)
    rose = [side for side, before, after in zip(SIDES, old["score"], score) if after > before]
    fell = any(after < before for before, after in zip(old["score"], score))
    told = []
    if fell and not rose and not ((source == "feed" or alone) and _fewer(old, source, score, at)):
        pass  # it is behind
    elif rose or fell:
        if fell:
            _taken_back(old, [min(a, b) for a, b in zip(old["score"], score)])
        old["score"] = score
        if rose:
            old["news"].append([score[0] if "home" in rose else 0, score[1] if "away" in rose else 0, at])
        if rose and tell:
            told.append(goal_alert(match, score, "both" if len(rose) == 2 else rose[0], old["back"]))
    _seen(old, source, score)
    return told


def take(
    state: dict[str, Any], matches: list[dict[str, Any]], fetched: datetime, now: datetime, source: str = "feed", missing: set[int] = frozenset()
) -> tuple[dict[str, Any], list[dict[str, Any]], list[int]]:  # fmt: skip
    """Compare an answer of the football data, from the time `fetched`, with what is known. `source`: feed or list, `missing`: matches in play
    that the feed doesn't have. Returns the new state, the alerts, and the matches that are over."""
    state = copy.deepcopy(state)
    known, told, over = state["matches"], [], []
    in_time = state["at"] is not None and now - _time(state["at"]) <= GAP
    for m in matches:
        if not (m["home_team"] and m["away_team"] and m["utc_date"]):
            continue
        old, score, on = known.get(str(m["id"])), _score(m), m["status"] in PLAYING
        if old is None:
            if on:
                new = _match(known, m, score or [0, 0], fetched.isoformat(), True)
                _seen(new, source, new["score"])
                new["news"].append([*new["score"], fetched.isoformat()])
                if in_time and not any(score or []):
                    told += _event(m, now)
            continue
        if fetched <= _time(old["at"]):
            continue  # an older copy, or the same one again
        tell = in_time and fetched - _time(old["at"]) <= GAP
        was_on, old["on"], old["at"], old["kickoff"] = old["on"], on, fetched.isoformat(), m["utc_date"]
        if on and score:
            told += _football_data(old, m, source, m["id"] in missing, score, fetched.isoformat(), tell)
        elif m["status"] == "finished" and was_on and tell:
            result = _event(m, now)
            told += result
            over += [m["id"]] * bool(result)
    state["at"] = now.isoformat()
    state["matches"] = {i: m for i, m in known.items() if now - _time(m["kickoff"]) < FORGET}
    for m in state["matches"].values():
        m["news"] = [n for n in m["news"] if now - _time(n[2]) < told_scores.SHOWN_FOR]
    return state, told, over


def _same(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """One goal in two answers. The player and the minute are sometimes corrected."""
    return a["side"] == b["side"] and all(abs(x - y) <= 1 for x, y in zip(a["at"], b["at"]))


def _by_var(goal: dict[str, Any], said: dict[str, Any]) -> bool:
    """Whether VAR took this goal back: there is such an event, and the goal isn't there any more."""
    return not any(_same(goal, g) for g in said["goals"]) and any(
        c["side"] in (goal["side"], None) and goal["at"] <= c["at"] and c["at"][0] - goal["at"][0] <= VAR_TAKES for c in said["cancelled"]
    )


def take_events(state: dict[str, Any], answer: Said, now: datetime) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """The same for an answer of API-Football. It has only what is certain (`reading`). Returns the new state and the alerts."""
    state = copy.deepcopy(state)
    known, told, at = state["matches"], [], now.isoformat()
    until = (now + told_scores.SHOWN_FOR).isoformat()
    for m, said in answer:
        old, score = known.get(str(m["id"])), said["score"]
        if m["status"] not in ("scheduled", *PLAYING) or _penalties(m):
            continue
        if old is None:
            if not said["started"]:
                continue
            old = _match(known, m, [0, 0], at, False)
            old["news"].append([0, 0, at])
            told += _event({**m, "status": "live"}, now)

        for goal in [g for g in old["goals"] if _by_var(g, said)]:
            old["goals"].remove(goal)
            i = SIDES.index(goal["side"])
            _taken_back(old, [n - (j == i) for j, n in enumerate(old["score"])], until)
        if any(a < b for a, b in zip(score, old["score"])):
            if any(a > b for a, b in zip(score, old["score"])) or not _fewer(old, "events", score, at):
                continue  # it is behind
            _taken_back(old, score, until)
        elif score != old["score"]:
            told += _new_goals(old, m, said, at)
        if score == old["score"] and all(any(_same(g, s) for s in said["goals"]) for g in old["goals"]):
            old["goals"] = [{k: g[k] for k in ("side", "who", "at")} for g in said["goals"]]
            old["told"] += [g["who"] for g in said["goals"] if g["who"] and g["who"] not in old["told"]]
        _seen(old, "events", score)
    return state, told


def _new_goals(old: Match, match: dict[str, Any], said: dict[str, Any], at: str) -> list[dict[str, Any]]:
    """The goals that API-Football has more than are known, each with its own alert. None, and it stays as it is, if one isn't certain."""
    new = []
    for i, side in enumerate(SIDES):
        more = said["score"][i] - old["score"][i]
        theirs = [g for g in said["goals"] if g["side"] == side]
        others = [g for g in theirs if not any(_same(g, o) for o in old["goals"])]
        new += others if len(others) == more else theirs[len(theirs) - more :]
    new.sort(key=lambda g: g["at"])
    if not all(g["fresh"] for g in new) or any(c["at"] >= g["at"] for c in said["cancelled"] for g in new) or all(g["who"] in old["told"] for g in new):
        return []
    told, score = [], list(old["score"])
    for g in new:
        score[SIDES.index(g["side"])] += 1
        if g["who"] in old["told"]:
            continue
        goal = goal_alert(match, list(score), g["side"], old["back"])
        told.append(with_scorer(goal, g["text"]) if g["text"] else goal)
        old["news"].append([score[0] if g["side"] == "home" else 0, score[1] if g["side"] == "away" else 0, at])
        old["told"] += [g["who"]] * bool(g["who"])
    old["score"] = score
    old["gone"] = {side: gone for side, gone in old["gone"].items() if score[SIDES.index(side)] < gone[0]}
    return told


# -- looking ----------------------------------------------------------------------------------------------------
def _not_again(told: list[dict[str, Any]], known: dict[str, Match]) -> list[dict[str, Any]]:
    """Without goals of a player and minute that were told before. The others are remembered."""
    out = []
    for t in told:
        who = t.pop("who", None)
        before = known[str(t["match_id"])]["told"] if who else []
        if who not in before:
            before += [who] * bool(who)
            out.append(t)
    return out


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
            state, told, over = take(state, *answer, now, "list" if listing else "feed", self.missing)
            self.matches = {} if listing else self.matches
            self.matches |= {m["id"]: m for m in answer[0]}
            await self.events.name_scorers(told, self.matches, now)
            told = _not_again(told, state["matches"])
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
        self._keep(state)
        return self._shown(state, answered=answer is not None or not (listing or playing), now=now)

    async def look_at_events(self, now: datetime | None = None) -> None:
        """After a look: red cards, and asking for them. Never raises."""
        if self.known is not None:
            matches = {m["id"]: m for m in self.coming} | self.matches
            await self.events.look(list(matches.values()), self.known, now or datetime.now(timezone.utc), self._tell)

    def _keep(self, state: dict[str, Any]) -> None:
        self.known = state["matches"]
        told_scores.keep(self.known, {m["id"]: m for m in self.coming} | self.matches)

    async def _tell(self, answer: Said, now: datetime) -> dict[str, Any]:
        """Goals and kick-offs that API-Football had first. `now`: when it answered. Returns what is known about the matches after that."""
        sent = 0
        for _ in range(3):  # again if another server has saved meanwhile
            saved, on = await run_in_threadpool(_load)
            if not (saved and on):
                break
            state, told = take_events(saved["value"], answer, now)
            if state == saved["value"]:
                break
            if told:
                written = await run_in_threadpool(match_alerts.send, told)
                sent += sum(t["kind"] == GOAL and bool(written.get(t["key"])) for t in told)
            state["goals"] += [now.isoformat()] * sent
            if await run_in_threadpool(_save, saved, state, max(now, _time(saved["updated_at"])) + timedelta(microseconds=1)):
                self._keep(state)
                break
        return self.known

    def _shown(self, state: dict[str, Any], answered: bool, now: datetime) -> tuple[str, str]:
        live, goals = sum(now <= k + LONGEST for k in self.on.values()), len(state["goals"])
        text = f"{'No match is' if not live else '1 match is' if live == 1 else f'{live} matches are'} live. {goals} goal{'' if goals == 1 else 's'} sent in the last 24 hours."
        return ("ok", text) if answered else ("degraded", f"{text} The football data didn't answer, trying again in a minute.")


def _load() -> tuple[dict[str, Any] | None, bool]:
    """The saved state (None at the very first look), and whether the alerts are on. One request."""
    rows = supabase.table("notifier_state").select("key, value, updated_at").in_("key", [STATE, match_alerts.SWITCH]).execute().data
    by_key = {r["key"]: r for r in rows}
    saved = by_key.get(STATE)
    for m in saved["value"]["matches"].values() if saved else ():  # saved by the server from before API-Football told goals
        for name, empty in (("shown", {}), ("less", {}), ("gone", {}), ("news", []), ("goals", []), ("told", [])):
            m.setdefault(name, empty)
    return saved, by_key.get(match_alerts.SWITCH, {}).get("value") is not False


def _save(saved: dict[str, Any] | None, state: dict[str, Any], now: datetime) -> bool:
    """Only if nobody else has saved since `saved` was read: during a deployment two servers run for a moment. Whether it did."""
    row = {"key": STATE, "value": state, "updated_at": now.isoformat()}
    if saved is None:
        done = supabase.table("notifier_state").upsert(row, on_conflict="key", ignore_duplicates=True).execute().data
    else:
        done = supabase.table("notifier_state").update(row).eq("key", STATE).eq("updated_at", saved["updated_at"]).execute().data
    if not done:
        logger.info("Live watcher: another server has just looked")
    return bool(done)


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
