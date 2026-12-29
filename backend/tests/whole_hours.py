"""Runs the server's own jobs, as app/main.py starts them, for hours in a few seconds, against pretend_supabase.py and a pretend football-data.org.

The clock jumps ahead whenever nothing has to be done until the next timer. Everything else is real: the jobs, the threads, the Supabase client and
its connections.
"""

from __future__ import annotations

import asyncio
import json
import random
import selectors
import sys
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any

import anyio.to_thread
import httpx

from app.services.api_cache import ApiCache, SupabaseStore
from app.services.football import FootballService
from app.services.providers import FootballDataProvider, TheSportsDbProvider, supabase_request_logger
from tests import live_alerts_db, push_db
from tests.fake_supabase import FakeQuery
from tests.pretend_supabase import PretendSupabase

LEAGUES = {"PD": "Primera Division", "PL": "Premier League", "BL1": "Bundesliga", "SA": "Serie A", "FL1": "Ligue 1", "CL": "UEFA Champions League"}
START = datetime(2026, 12, 29, 12, 0, tzinfo=timezone.utc)
FAN = "11111111-1111-1111-1111-111111111111"


class Clock:
    """`time` and `datetime.now` for the whole app, and an event loop that jumps to its next timer when nothing else is going on."""

    def __init__(self, monkeypatch: Any, start: datetime = START) -> None:
        self.ahead, self.busy = 0.0, 0  # seconds, and threads at work
        wall, steady, run_sync, clock = time.time, time.monotonic, anyio.to_thread.run_sync, self
        shift = start.timestamp() - wall()

        class Now(datetime):
            @classmethod
            def now(cls, tz: Any = None) -> datetime:
                return cls.fromtimestamp(time.time(), tz)

        async def counted(*args: Any, **kwargs: Any) -> Any:
            clock.busy += 1
            try:
                return await run_sync(*args, **kwargs)
            finally:
                clock.busy -= 1

        monkeypatch.setattr(time, "time", lambda: wall() + shift + clock.ahead)
        monkeypatch.setattr(time, "monotonic", lambda: steady() + clock.ahead)
        monkeypatch.setattr(anyio.to_thread, "run_sync", counted)
        for name, module in list(sys.modules.items()):
            if name.startswith(("app.", "jwt.")) and getattr(module, "datetime", None) is datetime:
                monkeypatch.setattr(module, "datetime", Now)
            if name.startswith("app.") and getattr(module, "monotonic", None) is steady:
                monkeypatch.setattr(module, "monotonic", time.monotonic)

    def run(self, work: Any) -> Any:
        clock = self
        clock.busy = 0

        class Jumping(selectors.DefaultSelector):
            def select(self, timeout: float | None = None) -> Any:
                if timeout is None or timeout <= 0:
                    return super().select(timeout)
                if clock.busy:  # a thread is at work: it wakes the loop
                    return super().select(min(timeout, 0.05))
                events = super().select(0)
                if not events:
                    clock.ahead += timeout
                return events

        with asyncio.Runner(loop_factory=lambda: asyncio.SelectorEventLoop(Jumping())) as runner:
            try:
                return runner.run(work)
            finally:
                clock.busy += 1  # no more jumps while it closes


def now() -> datetime:
    return datetime.fromtimestamp(time.time(), timezone.utc)


class Football:
    """football-data.org: `total` matches, of which `live` are on from START for 2 hours, with goals, and the others a day later. As big as the real answers."""

    def __init__(self, live: int, total: int) -> None:
        self.live, self.total, self.sent, self.asked, self.down = live, total, 0, [], None
        chance = random.Random(7)
        self.goals = {i: sorted((chance.uniform(1, 110), chance.choice("ha")) for _ in range(chance.choice((0, 1, 2, 3, 4)))) for i in range(total)}

    def _team(self, n: int) -> dict[str, Any]:
        return {"id": 1000 + n, "name": f"Football Club Number {n}", "shortName": f"Number {n}", "tla": f"N{n:02d}", "crest": f"https://crests.football-data.org/{1000 + n}.png"}

    def match(self, n: int) -> dict[str, Any]:
        code = list(LEAGUES)[n % 5]
        kickoff = START if n < self.live else START + timedelta(days=1, minutes=5 * n)
        minute = (now() - kickoff).total_seconds() / 60
        status = "TIMED" if minute < 0 else "FINISHED" if minute > 115 else "PAUSED" if 47 <= minute < 62 else "IN_PLAY"
        goals = [side for at, side in self.goals[n] if at <= minute]
        score = [goals.count("h"), goals.count("a")] if minute >= 0 else [None, None]
        changed = kickoff + timedelta(minutes=max([at for at, _ in self.goals[n] if at <= minute], default=0)) if minute >= 0 else START - timedelta(days=1)
        return {
            "area": {"id": 2224, "name": "Spain", "code": "ESP", "flag": "https://crests.football-data.org/760.svg"},
            "competition": {"id": 2014, "name": LEAGUES[code], "code": code, "type": "LEAGUE", "emblem": "https://crests.football-data.org/laliga.png"},
            "season": {"id": 2500, "startDate": "2026-08-16", "endDate": "2027-05-24", "currentMatchday": 17, "winner": None},
            "id": 500000 + n, "utcDate": kickoff.strftime("%Y-%m-%dT%H:%M:%SZ"), "status": status, "matchday": 17, "stage": "REGULAR_SEASON", "group": None,
            "lastUpdated": changed.strftime("%Y-%m-%dT%H:%M:%SZ"), "homeTeam": self._team(2 * n), "awayTeam": self._team(2 * n + 1),
            "score": {"winner": None if status != "FINISHED" else "DRAW" if score[0] == score[1] else "HOME_TEAM" if score[0] > score[1] else "AWAY_TEAM",
                      "duration": "REGULAR", "fullTime": dict(zip(("home", "away"), score)), "halfTime": {"home": None, "away": None}},
            "odds": {"msg": "Activate Odds-Package in User-Panel to retrieve odds."},
            "referees": [{"id": 11000 + n, "name": "Some Longer Referee Name", "type": "REFEREE", "nationality": "Spain"}],
        }  # fmt: skip

    def answer(self, request: httpx.Request) -> httpx.Response:
        self.sent += len(request.url.raw_path) + 20 + sum(len(k) + len(v) + 4 for k, v in request.headers.raw)
        self.asked.append(time.time())
        path, params = request.url.path.removeprefix("/v4/"), dict(request.url.params)
        parts = path.split("/")
        everything = [self.match(n) for n in range(self.total)]
        if self.down and self.down[0] <= now() < self.down[1]:
            return httpx.Response(503)
        if path == "matches":
            if "status" in params:
                return self._json(matches=[m for m in everything if m["status"] in params["status"].split(",")])
            return self._json(matches=[m for m in everything if params["dateFrom"] <= m["utcDate"][:10] < params["dateTo"]])
        if parts[0] == "matches":
            return self._json(**everything[int(parts[1]) - 500000])
        if path == "competitions":
            return self._json(competitions=[everything[i]["competition"] | {"area": everything[i]["area"], "currentSeason": everything[i]["season"]} for i in range(5)])
        if path.endswith("/standings"):
            ended = sum(m["status"] == "FINISHED" for m in everything)  # the table changes when a match is over
            rows = [{"position": i + 1, "team": self._team(i), "playedGames": 17, "form": None, "won": 10, "draw": 3, "lost": 4, "points": 60 - i + ended, "goalsFor": 30, "goalsAgainst": 20, "goalDifference": 10} for i in range(20)]
            return self._json(competition=everything[0]["competition"], season=everything[0]["season"], standings=[{"stage": "REGULAR_SEASON", "type": "TOTAL", "group": None, "table": rows}])
        if path.endswith("/scorers"):
            goals = sum(len([1 for at, _ in self.goals[n] if START + timedelta(minutes=at) <= now()]) for n in range(self.live))
            people = [{"player": {"id": 7000 + i, "name": f"Some Player {i}", "nationality": "Spain", "section": "Offence"}, "team": self._team(i), "goals": 20 - i % 9 + (goals if i < 3 else 0), "assists": 4, "penalties": 1} for i in range(50)]
            return self._json(competition=everything[0]["competition"], scorers=people)
        if path.endswith("/teams"):
            squad = [{"id": 7000 + i, "name": f"Some Longer Player Name {i}", "position": "Centre-Back", "dateOfBirth": "2001-05-05", "nationality": "Spain"} for i in range(28)]
            return self._json(teams=[self._team(i) | {"squad": squad, "venue": "Some Stadium", "clubColors": "Blue / Red", "founded": 1899} for i in range(20)])
        if path.endswith("/matches"):  # of a season, or of a team
            many = 380 if parts[0] == "competitions" else 50
            return self._json(matches=[everything[-1 - i % 5] | {"id": 600000 + i} for i in range(many)])
        if parts[0] == "teams":
            return self._json(**self._team(81), squad=[{"id": 7000 + i, "name": f"Player {i}", "position": "Goalkeeper"} for i in range(28)])
        return httpx.Response(404)

    @staticmethod
    def _json(**payload: Any) -> httpx.Response:
        return httpx.Response(200, content=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})

    def most_in_a_minute(self) -> int:
        return max((sum(at <= other < at + 60 for other in self.asked) for at in self.asked), default=0)


class Server:
    """The app's jobs with their real settings. One person has a phone and follows two clubs, a national team and a player. The first club is their
    favourite, and they chose "Notify me" for the match of the other."""

    def __init__(self, monkeypatch: Any, live: int, start: datetime = START, daily: bool = False, total: int = 60) -> None:
        import app.main as main
        from app.services import community_live, league, push_sender, web_push

        self.monkeypatch, self.main, self.push_sender, self.league = monkeypatch, main, push_sender, league
        self.daily = daily  # with the club ratings, which are made once a day
        self.supabase, self.football, self.phone = PretendSupabase(), Football(live, total), push_db.PushServices()
        db = self.supabase.db
        for add in (live_alerts_db.add_sql, push_db.add_sql):
            add(db)
        db.functions |= {"push_busy_rooms": lambda t, p: [], "chat_move_channels": lambda t, p: None, "chat_clean_up": lambda t, p: {"messages": 0, "match_rooms": 0}}
        phone = self.phone.browser("phone")
        db.tables |= {
            "follows": [{"id": i, "user_id": FAN, "entity_type": kind, "entity_id": of, "name": "x", "crest": None, "meta": {}} for i, (kind, of) in enumerate((("club", 1000), ("club", 1003), ("national_team", 760), ("player", 7000)))],
            "users": [{"id": FAN, "favorites": {"club": {"id": 1000}}}],
            "match_watches": [{"user_id": FAN, "match_id": 500001, "kickoff": START.isoformat(), "home": "Number 2", "away": "Number 3", "competition": "x"}],
            "push_devices": [{"id": 1, "user_id": FAN, "endpoint": phone.endpoint, "p256dh": phone.keys["p256dh"], "auth": phone.keys["auth"], "last_ok_at": None}],
            "notifier_state": [{"key": "daily", "value": {"checked_at": start.isoformat()}, "updated_at": ""}],
        }  # fmt: skip
        self.clock = Clock(monkeypatch, start)
        new_row = FakeQuery._new
        monkeypatch.setattr(FakeQuery, "_new", lambda query, row: new_row(query, {"created_at": now().isoformat(), **row}))
        self.hourly: list[Counter[str]] = []  # bytes up to each full hour
        self.client = self.supabase.client(monkeypatch)
        for name, module in list(sys.modules.items()):
            if name.startswith("app.services.") and hasattr(module, "supabase"):
                monkeypatch.setattr(module, "supabase", self.client)
        monkeypatch.setattr(community_live, "IDLE_SECONDS", 10)  # it only looks at its memory there, and nobody writes
        for name, value in {"FOOTBALL_WARMUP": "1", "NOTIFIER": "1", "FOOTBALL_DATA_RATE_LIMIT": "9", "VAPID_PRIVATE_KEY": web_push.new_private_key(), "VAPID_SUBJECT": "https://fifa-iq.example"}.items():
            monkeypatch.setenv(name, value)

    def started(self) -> Any:
        """A new process: nothing in memory."""
        log = supabase_request_logger(self.client)
        fd = FootballDataProvider("key", transport=httpx.MockTransport(self.football.answer), request_logger=log)
        tsdb = TheSportsDbProvider(transport=httpx.MockTransport(lambda request: httpx.Response(200, json={"player": None})), request_logger=log)
        svc = FootballService(ApiCache(SupabaseStore(self.client)), fd, tsdb)
        self.monkeypatch.setattr(self.main, "get_football_service", lambda: svc)
        self.monkeypatch.setattr(self.push_sender, "_sender", self.push_sender.Sender(self.push_sender.web_push.keys(), httpx.MockTransport(self.phone)))
        self.monkeypatch.setitem(self.league._club, "built_at", None if self.daily else now())
        return self.main.app.router.lifespan_context(self.main.app)

    def run(self, *minutes: float) -> None:
        """For so many minutes; with several numbers it is started again in between."""

        async def go() -> None:
            for some in minutes:
                async with self.started():
                    while some > 0:
                        await asyncio.sleep(min(some, 60) * 60)
                        some -= 60
                        self.hourly.append(self.sent())

        self.clock.run(go())

    def sent(self) -> Counter[str]:
        """Bytes, by table or function, and to football-data.org."""
        return self.supabase.got + Counter({"football-data.org": self.football.sent})
