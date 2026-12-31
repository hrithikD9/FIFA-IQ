"""The site shows at least the score that a notification has told.

football-data.org is minutes behind, its answers don't change at the same moment, and copies of them are kept for a while. So whoever taps on a
goal could still see the old score. The live watcher keeps here what it has told, for 15 minutes, and the routes that show matches
(routers/football.py) pass their answers through `at_least`.

Only what is shown: never what is saved in api_cache, and nothing that counts results (tables, grading, the League, predictions) comes by here. A
match that is over is never touched. It is only in memory: after a restart the live watcher's first look brings it back.
"""

from __future__ import annotations

import time
from datetime import datetime, timedelta
from typing import Any

SHOWN_FOR = timedelta(minutes=15)

_told: dict[int, dict[str, Any]] = {}  # by match: `match`, as football-data.org last had it, and `news`: [home, away, until when], a 0 says nothing


def keep(known: dict[str, dict[str, Any]], matches: dict[int, dict[str, Any]]) -> None:
    """`known`: the matches of the live watcher's state. Each has in `news` what was told: [home, away, when]."""
    _told.clear()
    for i, m in known.items():
        if m.get("news"):
            _told[int(i)] = {"match": matches.get(int(i)), "news": [[h, a, datetime.fromisoformat(at).timestamp() + SHOWN_FOR.total_seconds()] for h, a, at in m["news"]]}


def _raised(match: dict[str, Any]) -> dict[str, Any]:
    score = match["score"]
    news = [n for n in _told.get(match["id"], {"news": []})["news"] if time.time() < n[2]]
    if not news or match["status"] not in ("scheduled", "live", "halftime") or "PENALTY_SHOOTOUT" in (match["status_raw"], score["duration"]):
        return match
    more = {side: max(score[side] or 0, *(n[i] for n in news)) for i, side in enumerate(("home", "away"))}
    started = {"status": "live", "status_raw": "IN_PLAY"} if match["status"] == "scheduled" else {}
    return {**match, **started, "score": {**score, **more}}


def at_least(answer: dict[str, Any]) -> dict[str, Any]:
    """An answer with `matches` or a `match`, normalized."""
    if not _told:
        return answer
    out = dict(answer)
    if "matches" in answer:
        out["matches"] = [_raised(m) for m in answer["matches"]]
    if "match" in answer:
        out["match"] = _raised(answer["match"])
    return out


def in_play(answer: dict[str, Any]) -> dict[str, Any]:
    """The same for the live feed, which doesn't have a match yet whose kick-off was told before football-data.org had it."""
    there = {m["id"] for m in answer["matches"]}
    early = [r for i, t in _told.items() if i not in there and (m := t["match"]) and m["status"] == "scheduled" and (r := _raised(m)) is not m]
    return at_least({**answer, "matches": answer["matches"] + early})
