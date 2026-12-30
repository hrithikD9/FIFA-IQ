"""Feature engine for international match prediction.

Shared by training (ml/train.py) and serving (app/ml/dl_predictor.py), so the
model always sees features computed exactly the same way.

All features for a match on date D are computed from matches strictly before D,
so the engine can be built once over the full dataset without leaking results:
- Elo ratings (World Football Elo method: K by match importance, goal-margin
  multiplier, +100 home advantage unless neutral)
- recent form (points per game, goals for / against)
- head-to-head record
- experience (matches played recently)
- venue (neutral or not) and match type
"""

from __future__ import annotations

import bisect
import csv
import math
import sys
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from typing import Iterable, Mapping

ELO_START = 1500.0
HOME_ELO = 100.0
FORM_LONG = 10
FORM_SHORT = 5
H2H_YEARS = 20
EXPERIENCE_YEARS = 4

MATCH_TYPES = ("friendly", "qualifier", "tournament", "world_cup")

# Continental finals and other major tournaments (higher Elo K, "tournament" type).
MAJOR_TOURNAMENTS = {
    "uefa euro",
    "copa américa",
    "african cup of nations",
    "afc asian cup",
    "gold cup",
    "concacaf championship",
    "oceania nations cup",
    "confederations cup",
    "uefa nations league",
    "concacaf nations league",
    "fifa world cup",
}

FEATURE_NAMES = (
    "elo_home",
    "elo_away",
    "elo_diff_adj",
    "home_ppg10",
    "home_gf10",
    "home_ga10",
    "home_ppg5",
    "away_ppg10",
    "away_gf10",
    "away_ga10",
    "away_ppg5",
    "neutral",
    "type_qualifier",
    "type_tournament",
    "type_world_cup",
    "h2h_meetings",
    "h2h_balance",
    "h2h_draw_rate",
    "home_experience",
    "away_experience",
)


def match_type(tournament: str) -> str:
    t = tournament.strip().lower()
    if t == "friendly":
        return "friendly"
    if "qualification" in t:
        return "qualifier"
    if t == "fifa world cup":
        return "world_cup"
    if t in MAJOR_TOURNAMENTS:
        return "tournament"
    return "friendly"  # minor invitational tournaments behave like friendlies


def k_factor(kind: str) -> float:
    return {"world_cup": 60.0, "tournament": 50.0, "qualifier": 40.0}.get(kind, 20.0)


def goal_multiplier(margin: int) -> float:
    margin = abs(margin)
    if margin <= 1:
        return 1.0
    if margin == 2:
        return 1.5
    return (11 + margin) / 8


@dataclass(slots=True)
class Match:
    day: date
    home: str
    away: str
    home_goals: int
    away_goals: int
    tournament: str
    neutral: bool

    @property
    def kind(self) -> str:
        return match_type(self.tournament)

    @property
    def outcome(self) -> int:
        """0 home win, 1 draw, 2 away win."""
        if self.home_goals > self.away_goals:
            return 0
        if self.home_goals == self.away_goals:
            return 1
        return 2


def load_matches(path: str | Path) -> list[Match]:
    matches = []
    with open(path, newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            if row["home_score"] in ("", "NA") or row["away_score"] in ("", "NA"):
                continue  # fixtures without a result
            matches.append(
                Match(
                    day=date.fromisoformat(row["date"]),
                    # Interned: ~330 teams and ~200 tournaments over ~50k rows share one copy each.
                    home=sys.intern(row["home_team"]),
                    away=sys.intern(row["away_team"]),
                    home_goals=int(row["home_score"]),
                    away_goals=int(row["away_score"]),
                    tournament=sys.intern(row["tournament"]),
                    neutral=row["neutral"].upper() == "TRUE",
                )
            )
    matches.sort(key=lambda m: m.day)
    return matches


@dataclass(frozen=True, slots=True)
class TeamSnapshot:
    """A team's state after a given match (i.e. before its next one)."""

    day: date
    elo: float
    ppg10: float
    gf10: float
    ga10: float
    ppg5: float


EMPTY = TeamSnapshot(date.min, ELO_START, 1.0, 1.0, 1.0, 1.0)
EXPERIENCE_WINDOW = 80  # experience counts at most a team's last 80 matches


class FeatureEngine:
    def __init__(self, matches: Iterable[Match]):
        self.matches = list(matches)
        self._timeline: dict[str, list[TeamSnapshot]] = defaultdict(list)
        self._timeline_days: dict[str, list[date]] = defaultdict(list)
        self._pairs: dict[tuple[str, str], list[Match]] = defaultdict(list)
        self._days = [m.day for m in self.matches]
        self._build()

    # -- construction -------------------------------------------------------
    def _build(self) -> None:
        elo: dict[str, float] = defaultdict(lambda: ELO_START)
        results: dict[str, list[tuple[int, int, int]]] = defaultdict(list)  # (points, gf, ga), last FORM_LONG only

        for m in self.matches:
            eh, ea = elo[m.home], elo[m.away]
            dr = eh + (0 if m.neutral else HOME_ELO) - ea
            expected = 1 / (10 ** (-dr / 400) + 1)
            actual = {0: 1.0, 1: 0.5, 2: 0.0}[m.outcome]
            change = k_factor(m.kind) * goal_multiplier(m.home_goals - m.away_goals) * (actual - expected)
            elo[m.home], elo[m.away] = eh + change, ea - change

            pts_home = {0: 3, 1: 1, 2: 0}[m.outcome]
            results[m.home].append((pts_home, m.home_goals, m.away_goals))
            results[m.away].append((3 - pts_home if m.outcome != 1 else 1, m.away_goals, m.home_goals))
            for team in (m.home, m.away):
                if len(results[team]) > FORM_LONG:
                    del results[team][0]
                self._append(team, m.day, elo[team], results[team])
            self._pairs[self._pair_key(m.home, m.away)].append(m)

    def _append(self, team: str, day: date, elo: float, res: list[tuple[int, int, int]]) -> None:
        long, short = res[-FORM_LONG:], res[-FORM_SHORT:]
        snap = TeamSnapshot(
            day=day,
            elo=elo,
            ppg10=sum(r[0] for r in long) / len(long),
            gf10=sum(r[1] for r in long) / len(long),
            ga10=sum(r[2] for r in long) / len(long),
            ppg5=sum(r[0] for r in short) / len(short),
        )
        self._timeline[team].append(snap)
        self._timeline_days[team].append(day)

    @staticmethod
    def _pair_key(a: str, b: str) -> tuple[str, str]:
        return (a, b) if a < b else (b, a)

    # -- queries ------------------------------------------------------------
    def matches_on(self, day: date) -> list[Match]:
        lo = bisect.bisect_left(self._days, day)
        hi = bisect.bisect_right(self._days, day)
        return self.matches[lo:hi]

    @property
    def last_day(self) -> date:
        return self.matches[-1].day

    def teams(self, active_since: date | None = None) -> list[str]:
        return sorted(
            t for t, days in self._timeline_days.items() if active_since is None or days[-1] >= active_since
        )

    def knows(self, team: str) -> bool:
        return team in self._timeline

    def experience(self, team: str, as_of: date) -> int:
        """Matches in the EXPERIENCE_YEARS before `as_of`, among the team's last
        EXPERIENCE_WINDOW matches before it. Counted from the match dates, so no
        per-match copy of them is kept."""
        days = self._timeline_days.get(team)
        if not days:
            return 0
        end = bisect.bisect_left(days, as_of)  # matches strictly before as_of
        horizon = as_of - timedelta(days=365 * EXPERIENCE_YEARS)
        start = max(end - EXPERIENCE_WINDOW, bisect.bisect_right(days, horizon, 0, end))
        return max(0, end - start)

    def state(self, team: str, as_of: date) -> TeamSnapshot:
        """Team state from matches strictly before `as_of`."""
        days = self._timeline_days.get(team)
        if not days:
            return EMPTY
        i = bisect.bisect_left(days, as_of)
        return self._timeline[team][i - 1] if i else EMPTY

    def head_to_head(self, home: str, away: str, as_of: date) -> tuple[int, float, float]:
        """(meetings, balance from home's view in [-1, 1], draw rate) over recent years."""
        horizon = as_of - timedelta(days=365 * H2H_YEARS)
        meetings = [m for m in self._pairs.get(self._pair_key(home, away), ()) if horizon <= m.day < as_of]
        if not meetings:
            return 0, 0.0, 0.0
        home_wins = sum(
            1 for m in meetings if (m.outcome == 0 and m.home == home) or (m.outcome == 2 and m.away == home)
        )
        draws = sum(1 for m in meetings if m.outcome == 1)
        away_wins = len(meetings) - home_wins - draws
        return len(meetings), (home_wins - away_wins) / len(meetings), draws / len(meetings)

    def features(self, home: str, away: str, neutral: bool, kind: str, as_of: date) -> list[float]:
        h, a = self.state(home, as_of), self.state(away, as_of)
        meetings, balance, draw_rate = self.head_to_head(home, away, as_of)
        exp_h, exp_a = self.experience(home, as_of), self.experience(away, as_of)
        return [
            h.elo,
            a.elo,
            (h.elo + (0 if neutral else HOME_ELO) - a.elo) / 400,
            h.ppg10,
            h.gf10,
            h.ga10,
            h.ppg5,
            a.ppg10,
            a.gf10,
            a.ga10,
            a.ppg5,
            1.0 if neutral else 0.0,
            1.0 if kind == "qualifier" else 0.0,
            1.0 if kind == "tournament" else 0.0,
            1.0 if kind == "world_cup" else 0.0,
            math.log1p(meetings),
            balance,
            draw_rate,
            math.log1p(exp_h),
            math.log1p(exp_a),
        ]

    def describe(self, home: str, away: str, neutral: bool, as_of: date) -> dict[str, float | int]:
        """Human-readable inputs, for explaining a prediction."""
        h, a = self.state(home, as_of), self.state(away, as_of)
        meetings, balance, draw_rate = self.head_to_head(home, away, as_of)
        return {
            "elo_home": round(h.elo),
            "elo_away": round(a.elo),
            "elo_gap": round(h.elo + (0 if neutral else HOME_ELO) - a.elo),
            "ppg_home": round(h.ppg10, 2),
            "ppg_away": round(a.ppg10, 2),
            "meetings": meetings,
            "h2h_balance": round(balance, 2),
            "h2h_draw_rate": round(draw_rate, 2),
        }


# -- scenarios (what_if.py) with the 20 inputs -----------------------------------------------------
I_ELO_HOME, I_ELO_AWAY, I_ELO_DIFF = (FEATURE_NAMES.index(n) for n in ("elo_home", "elo_away", "elo_diff_adj"))
# Form inputs by position in the fixture: points per game (10 and 5 matches), goals for/against (10).
FORM = {
    "home": [FEATURE_NAMES.index(n) for n in ("home_ppg10", "home_gf10", "home_ga10", "home_ppg5")],
    "away": [FEATURE_NAMES.index(n) for n in ("away_ppg10", "away_gf10", "away_ga10", "away_ppg5")],
}


def feature_vector(
    engine: FeatureEngine, first: str, second: str, at_neutral: bool, kind: str, day: date,
    elo_shift: Mapping[str, int], form_day: Mapping[str, date],
) -> list[float]:  # fmt: skip
    """The model's inputs for `first` (listed home) v `second`, with per-team changes applied."""
    x = engine.features(first, second, at_neutral, kind, day)
    for side, team in (("home", first), ("away", second)):
        if team in form_day:
            s = engine.state(team, form_day[team])
            for i, v in zip(FORM[side], (s.ppg10, s.gf10, s.ga10, s.ppg5)):
                x[i] = v
    x[I_ELO_HOME] += elo_shift.get(first, 0)
    x[I_ELO_AWAY] += elo_shift.get(second, 0)
    x[I_ELO_DIFF] = (x[I_ELO_HOME] + (0 if at_neutral else HOME_ELO) - x[I_ELO_AWAY]) / 400
    return x
