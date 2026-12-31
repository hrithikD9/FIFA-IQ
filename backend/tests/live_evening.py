"""Evenings as they really are: every match has its own course, football-data.org shows it minutes later, its list of matches later still, and
API-Football after half a minute. For test_faster_goals.py."""

from __future__ import annotations

import random
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

from app.services.live_events import LEAGUES
from app.services.live_watcher import LiveWatcher
from tests.live_alerts_db import Football
from tests.test_live_events import ApiFootball, Evening, event

FIRST, BREAK, SECOND = 47, 17, 50  # minutes that they take


@dataclass
class Goal:
    minute: int
    side: str
    player: str
    detail: str = "Normal Goal"
    var: float | None = None  # so many minutes later it is taken back
    shown: bool = True  # football-data.org ever shows it


@dataclass
class Game:
    id: int
    home: tuple[int, str]
    away: tuple[int, str]
    kickoff: datetime
    goals: list[Goal] = field(default_factory=list)
    code: str = "PL"
    late: float = 1  # it starts so many minutes after the kick-off time

    def at(self, minute: float) -> datetime:
        """When that minute of play really was."""
        return self.kickoff + timedelta(minutes=self.late + minute + (FIRST - 45 + BREAK if minute > 45 else 0))

    @property
    def end(self) -> datetime:
        return self.kickoff + timedelta(minutes=self.late + FIRST + BREAK + SECOND)

    def then(self, when: datetime) -> tuple[str, list[Goal], int]:
        """1H, HT, 2H, FT or NS, the goals that count, and the minute."""
        played = (when - self.kickoff).total_seconds() / 60 - self.late
        phase = "NS" if played < 0 else "1H" if played < FIRST else "HT" if played < FIRST + BREAK else "2H" if when < self.end else "FT"
        goals = [g for g in self.goals if self.at(g.minute) <= when and (g.var is None or self.at(g.minute) + timedelta(minutes=g.var) > when)]
        return phase, goals, int(min(played, 45) if phase in ("1H", "HT") else min(played - FIRST - BREAK + 45, 90))

    def score(self, goals: list[Goal]) -> tuple[int, int]:
        return sum(g.side == "home" for g in goals), sum(g.side == "away" for g in goals)


class LateFootball(Football):
    """`behind`: minutes that the live feed is late, `list_behind`: and the list."""

    def __init__(self, monkeypatch, games: list[Game], now: datetime, behind: float = 6.5, list_behind: float | None = None):
        super().__init__(monkeypatch, now)
        self.real, self.behind, self.list_behind = games, behind, behind if list_behind is None else list_behind

    def _answer(self, request):
        late = self.list_behind if request.url.path.endswith("/matches") and "status" not in request.url.params else self.behind
        for g in self.real:
            phase, goals, _ = g.then(self.now - timedelta(minutes=late))
            score = g.score([x for x in goals if x.shown]) if phase != "NS" else (None, None)
            status = {"NS": "TIMED", "1H": "IN_PLAY", "HT": "PAUSED", "2H": "IN_PLAY", "FT": "FINISHED"}[phase]
            if g.id not in self.games:
                self.game(g.id, (g.home[0], g.home[1], g.home[1]), (g.away[0], g.away[1], g.away[1]), g.kickoff, code=g.code)
            self.is_now(status, *score, match_id=g.id)
        return super()._answer(request)


class EarlyApi(ApiFootball):
    """`behind`: minutes. Teams have our ids + 5000."""

    def __init__(self, football, games: list[Game], behind: float = 0.6):
        self.real, self.behind, self.unknown = games, behind, set()
        super().__init__(football)

    async def _answer(self, request):
        now, self.games = self.football.now, {}
        for g in self.real:
            phase, goals, minute = g.then(now - timedelta(minutes=self.behind))
            if phase in ("NS", "FT") or g.id in self.unknown:
                continue
            team = {"home": g.home[0] + 5000, "away": g.away[0] + 5000}
            events = [event("Goal", x.detail, x.player, x.minute, team[x.side]) for x in goals]
            events += [
                event("Var", "Goal cancelled", x.player, x.minute + int(x.var), team[x.side])
                for x in g.goals if x.var is not None and g.at(x.minute) + timedelta(minutes=x.var + self.behind) <= now
            ]  # fmt: skip
            self.game(g.id, (team["home"], g.home[1]), (team["away"], g.away[1]), LEAGUES[g.code], g.kickoff, events, phase)
            home, away = g.score(goals)
            self.games[g.id] |= {"goals": {"home": home, "away": away}}
            self.games[g.id]["fixture"]["status"]["elapsed"] = minute
            self.games[g.id]["fixture"]["periods"] = {
                "first": int(g.at(0).timestamp()), "second": int(g.at(45.001).timestamp()) if phase == "2H" else None,
            }  # fmt: skip
        return await super()._answer(request)


class Night(Evening):
    """Looks at it minute by minute and writes down what is sent."""

    def __init__(self, db, monkeypatch, games, behind=6.5, list_behind=None, api_behind=0.6):
        self.real = games
        football = LateFootball(monkeypatch, games, min(g.kickoff for g in games) - timedelta(minutes=8), behind, list_behind)
        super().__init__(db, football, EarlyApi(football, games, api_behind))
        self.sent: list[tuple[datetime, str]] = []
        self.watcher = LiveWatcher(football.svc)

    def look(self, minutes: float = 1.0):
        new = super().look(minutes)
        self.sent += [(self.football.now, key) for key in new]
        return new

    def go(self, until: datetime | None = None, each=None):
        until = until or max(g.end for g in self.real) + timedelta(minutes=12)
        while self.football.now < until:
            self.look()
            if each:
                each(self)
        return self

    def goals(self, match_id: int | None = None) -> list[str]:
        """The keys, without "goal:"."""
        return [k.removeprefix("goal:") for _, k in self.sent if k.startswith("goal:") and (match_id is None or k.startswith(f"goal:{match_id}:"))]

    def lateness(self) -> list[float]:
        """For each goal that counted: minutes from the goal to the first notification with it. None if it never came."""
        out = []
        for g in self.real:
            counted = []
            for goal in (x for x in sorted(g.goals, key=lambda x: x.minute) if x.var is None):
                counted.append(goal)
                want = g.score(counted)
                for at, key in self.sent:
                    parts = key.split(":")
                    if parts[0] == "goal" and int(parts[1]) == g.id and at >= g.at(goal.minute) and all(int(h) >= w for h, w in zip(parts[2].split("-"), want)):
                        out.append((at - g.at(goal.minute)).total_seconds() / 60)
                        break
                else:
                    out.append(None)
        return out

    def kickoffs(self) -> list[float]:
        real = {g.id: g.at(0) for g in self.real}
        return [(at - real[int(k.split(":")[1])]).total_seconds() / 60 for at, k in self.sent if k.startswith("live:")]


def new_years_eve() -> list[Game]:
    """Like the evening of 31 December 2026: eight goals in the first halves, and Villa 2–3 Liverpool. The rest is made up."""
    day = datetime(2026, 12, 31, tzinfo=timezone.utc)
    return [
        Game(1, (58, "Aston Villa"), (64, "Liverpool"), day + timedelta(hours=20, minutes=15), [
            Goal(9, "home", "Watkins"), Goal(22, "away", "Salah"), Goal(38, "away", "Gakpo", "Penalty"), Goal(57, "home", "Rogers"), Goal(71, "away", "Federico Chiesa"),
        ]),
        Game(2, (57, "Arsenal"), (61, "Chelsea"), day + timedelta(hours=20), [Goal(4, "home", "Saka"), Goal(31, "away", "Palmer"), Goal(83, "home", "Odegaard")]),
        Game(3, (65, "Manchester City"), (67, "Newcastle"), day + timedelta(hours=20), [Goal(17, "home", "Haaland"), Goal(19, "home", "Haaland"), Goal(66, "home", "Foden")]),
        Game(4, (73, "Tottenham"), (62, "Everton"), day + timedelta(hours=19, minutes=30), [Goal(44, "away", "Ndiaye"), Goal(90, "home", "Son")]),
    ]  # fmt: skip


SATURDAY = {
    "PL": (12.5, 15, 15, 15, 15, 17.5, 20), "PD": (13, 15.25, 17.5, 20), "BL1": (14.5, 14.5, 14.5, 14.5, 14.5, 17.5),
    "SA": (14, 17, 19.75), "FL1": (16, 18, 20.08), "PPL": (18, 21.75),
}  # fmt: skip


def saturday() -> list[Game]:
    """25 matches over 11 hours, with 2.7 goals each."""
    dice, day, games = random.Random(7), datetime(2027, 1, 2, tzinfo=timezone.utc), []
    for code, hours in SATURDAY.items():
        for h in hours:
            i = len(games) + 1
            minutes = sorted(dice.sample(range(3, 90), dice.choice((1, 2, 2, 3, 3, 4, 4))))
            goals = [Goal(m, dice.choice(("home", "away")), f"Player {i}-{m}") for m in minutes]
            games.append(Game(i, (1000 + 2 * i, f"Homestead{i}"), (1001 + 2 * i, f"Awayville{i}"), day + timedelta(hours=h), goals, code, late=dice.uniform(0.5, 3)))
    return games


def fans(db, games: list[Game]) -> None:
    """One for every home team, so that each match counts."""
    db.tables["users"] = [{"id": f"u{g.id}", "favorites": {"club": {"id": g.home[0]}}} for g in games]
    db.tables["follows"], db.tables["match_watches"] = [], []


