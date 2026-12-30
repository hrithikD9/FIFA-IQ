"""The 232 inputs of the model dl-2.0, exactly as the training notebook makes them (ml/notebooks/match_model_dl2.ipynb: `Team`, `team_features`,
`match_inputs`, `build`). The notebook is their only definition, and tests/test_golden.py compares: never change one here alone.

The notebook walks through all matches and writes the inputs down before each. Here each team has a compact log of what was known after each of its
matches, and a date is looked up in it. So any past day can be asked for, always from the matches strictly before it.
"""

from __future__ import annotations

import csv
import math
import sys
from array import array
from bisect import bisect_left
from collections import defaultdict
from datetime import date
from pathlib import Path
from typing import Any, Iterable, Iterator, Mapping

from app.ml.features import ELO_START, EMPTY, FORM_LONG, FORM_SHORT, HOME_ELO, MATCH_TYPES, FeatureEngine, Match, TeamSnapshot, goal_multiplier, k_factor, match_type

AREAS = {
    "UEFA": ("uefa",), "CAF": ("african cup",), "AFC": ("afc asian",), "CONCACAF": ("gold cup", "concacaf"), "CONMEBOL": ("copa américa",), "OFC": ("oceania",),
}  # fmt: skip
AREA_NAMES = tuple(AREAS)
KEPT = 50  # matches of a team that form looks at
GOALS_KEPT = 60
MEETINGS_KEPT = 30
UNKNOWN = {"", "NA"}  # in goalscorers.csv; goals without a name count as one scorer

GOALS_HEADER = ["date", "home_team", "away_team", "team", "scorer", "minute", "own_goal", "penalty", "assist"]
SHOOTOUTS_HEADER = ["date", "home_team", "away_team", "winner", "first_shooter"]

# Of a team's values, what a scenario with the form of another day replaces. Elo, rest days, experience, World Cups and scorers stay.
FORM_STARTS = (
    "points ", "goals for ", "goals against ", "above expected ", "opponents ", "goal difference ", "clean sheets", "no goal", "draws", "one-goal matches",
    "goal spread", "unbeaten run", "winning run",
)  # fmt: skip
# Of the match's own values, those that change sign when the two teams swap places.
TURNED = ("elo gap", "fast elo gap", "meetings: balance", "meetings: goal difference", "last meeting")

Key = tuple[str, str, str]  # date, home, away
Goal = tuple[str, str, float | None, bool, bool]  # team, scorer, minute, own goal, penalty


def _rows(path: str | Path, header: list[str]) -> Iterator[dict[str, str]]:
    with open(path, newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        if reader.fieldnames != header:
            raise ValueError(f"unexpected header in {Path(path).name}")
        yield from reader


def load_goals(path: str | Path) -> dict[Key, list[Goal]]:
    goals: dict[Key, list[Goal]] = defaultdict(list)
    for r in _rows(path, GOALS_HEADER):
        date.fromisoformat(r["date"])
        minute = None if r["minute"] in UNKNOWN else float(r["minute"])
        goals[r["date"], sys.intern(r["home_team"]), sys.intern(r["away_team"])].append(
            (sys.intern(r["team"]), "" if r["scorer"] in UNKNOWN else r["scorer"], minute, r["own_goal"].upper() == "TRUE", r["penalty"].upper() == "TRUE")
        )
    return goals


def load_shootouts(path: str | Path) -> dict[Key, str]:
    """The winner of each."""
    found = {}
    for r in _rows(path, SHOOTOUTS_HEADER):
        date.fromisoformat(r["date"])
        found[r["date"], r["home_team"], r["away_team"]] = r["winner"]
    return found


class TeamLog:
    """One entry for each match of the team, in order: the match, and what was known after it. World Cup matches, shootouts and goals have their own days."""

    __slots__ = (
        "day", "scored", "conceded", "expected", "opponent", "venue", "kind", "elo", "fast", "peak", "attack", "defence", "area", "areas",
        "cup_day", "cup_points", "cup_count", "shootout_day", "shootout_won", "goal_day", "scorer", "penalty", "minute_day", "minute",
    )  # fmt: skip

    def __init__(self) -> None:
        self.day, self.scored, self.conceded = array("i"), array("B"), array("B")
        self.expected, self.opponent, self.venue, self.kind = array("d"), array("d"), array("b"), array("b")
        self.elo, self.fast, self.peak, self.attack, self.defence = array("d"), array("d"), array("d"), array("d"), array("d")
        self.area = array("b")  # index in AREA_NAMES, -1 while there is none
        self.areas: dict[int, int] = {}  # only for `area`: matches in each. Of two with the same number the first one stays, so the order matters
        self.cup_day, self.cup_points, self.cup_count = array("i"), array("f"), array("B")  # points and tournaments so far
        self.shootout_day, self.shootout_won = array("i"), array("i")  # the days of all, and of those won
        self.goal_day, self.scorer, self.penalty = array("i"), array("i"), array("b")
        self.minute_day, self.minute = array("i"), array("f")


def _mean(values: list[float], default: float = 0.0) -> float:
    return sum(values) / len(values) if values else default


def _run(results: list[float], goes_on: Any) -> int:
    n = 0
    for r in reversed(results):
        if not goes_on(r):
            break
        n += 1
    return n


def team_values(t: TeamLog, day: int) -> dict[str, float]:
    """`team_features` of the notebook: all values of one side, from its matches before `day`."""
    n = bisect_left(t.day, day)
    s = slice(max(0, n - KEPT), n)
    # One played match: goals for, against, points (0, .5, 1), expected, opponent's Elo, home (1) / away (-1) / neutral (0), kind, day
    log = [
        (gf, ga, 1.0 if gf > ga else 0.5 if gf == ga else 0.0, e, o, v, k, d)
        for gf, ga, e, o, v, k, d in zip(t.scored[s], t.conceded[s], t.expected[s], t.opponent[s], t.venue[s], t.kind[s], t.day[s])
    ]
    elo, fast, peak, attack, defence = (t.elo[n - 1], t.fast[n - 1], t.peak[n - 1], t.attack[n - 1], t.defence[n - 1]) if n else (ELO_START, ELO_START, ELO_START, 0.0, 0.0)
    f: dict[str, float] = {"elo": elo, "elo fast": fast, "elo peak gap": peak - elo, "attack": attack, "defence": defence}
    for w in (3, 5, 10, 20, 50):
        p = log[-w:]
        f[f"points {w}"], f[f"goals for {w}"] = _mean([x[2] for x in p], 0.5), _mean([x[0] for x in p], 1.2)
        f[f"goals against {w}"], f[f"above expected {w}"] = _mean([x[1] for x in p], 1.2), _mean([x[2] - x[3] for x in p])
    for w in (10, 20):
        f[f"opponents {w}"] = _mean([x[4] for x in log[-w:]], 1500.0)
    for name, some in (
        ("competitive", [x for x in log if x[6] > 0]), ("friendlies", [x for x in log if x[6] == 0]), ("home", [x for x in log if x[5] == 1]),
        ("away", [x for x in log if x[5] == -1]), ("neutral", [x for x in log if x[5] == 0]),
        ("strong opponents", [x for x in log if x[4] > 1750]), ("weak opponents", [x for x in log if x[4] < 1500]),
    ):  # fmt: skip
        f[f"above expected {name}"] = _mean([x[2] - x[3] for x in some[-10:]])
        f[f"goal difference {name}"] = _mean([x[0] - x[1] for x in some[-10:]])
    p = log[-20:]
    f["clean sheets"], f["no goal"] = _mean([x[1] == 0 for x in p], 0.3), _mean([x[0] == 0 for x in p], 0.3)
    f["draws"], f["one-goal matches"] = _mean([x[2] == 0.5 for x in p], 0.25), _mean([abs(x[0] - x[1]) == 1 for x in p], 0.35)
    middle = _mean([x[0] - x[1] for x in p])
    f["goal spread"] = math.sqrt(_mean([(x[0] - x[1] - middle) ** 2 for x in p])) if len(p) > 1 else 1.5
    results = [x[2] for x in log]
    f["unbeaten run"], f["winning run"] = math.log1p(_run(results, lambda r: r > 0)), math.log1p(_run(results, lambda r: r == 1))
    f["elo change 5"], f["elo change 20"] = elo - (t.elo[n - 5] if n >= 5 else ELO_START), elo - (t.elo[n - 20] if n >= 20 else ELO_START)
    f["rest days"] = math.log1p(min(day - log[-1][7], 720)) if log else 6.6
    f["matches in a year"], f["matches in four years"] = math.log1p(sum(day - x[7] <= 365 for x in log)), math.log1p(sum(day - x[7] <= 1461 for x in log))
    f["matches ever"] = math.log1p(n)

    c = bisect_left(t.cup_day, day)
    f["world cups"], f["world cup matches"] = t.cup_count[c - 1] if c else 0, math.log1p(c)
    f["world cup points"] = ((t.cup_points[c - 1] if c else 0.0) + 0.5 * 3) / (c + 3)
    f["years since world cup"] = min((day - t.cup_day[c - 1]) / 365, 40) if c else 40.0
    shootouts = bisect_left(t.shootout_day, day)
    f["shootouts"], f["shootouts won"] = math.log1p(shootouts), (bisect_left(t.shootout_won, day) + 1) / (shootouts + 2)

    g = bisect_left(t.goal_day, day)
    s = slice(max(0, g - GOALS_KEPT), g)
    by_scorer: dict[int, int] = defaultdict(int)
    for d, scorer in zip(t.goal_day[s], t.scorer[s]):
        if day - d <= 1096:
            by_scorer[scorer] += 1
    known, best = sum(by_scorer.values()), max(by_scorer.values(), default=0)
    f["scorers known"], f["different scorers"], f["best scorer"] = math.log1p(known), math.log1p(len(by_scorer)), math.log1p(best)
    f["best scorer share"] = best / known if known else 0.3
    f["penalty goals"] = _mean(t.penalty[s], 0.08)
    m = bisect_left(t.minute_day, day)
    minutes = t.minute[max(0, m - GOALS_KEPT) : m]
    f["late goals"], f["early goals"] = _mean([x > 75 for x in minutes], 0.22), _mean([x <= 30 for x in minutes], 0.28)
    return f


NO_MATCHES = TeamLog()


class WideEngine(FeatureEngine):
    """In place of FeatureEngine, with the same answers for the rest of the site (Elo, points per game on the 3-1-0 scale, meetings), and the inputs of dl-2.0."""

    def __init__(self, matches: Iterable[Match], goals: dict[Key, list[Goal]], shootouts: dict[Key, str], per_100_elo: Mapping[str, float]):
        self._logs: dict[str, TeamLog] = defaultdict(TeamLog)
        self._goals, self._shootouts = goals, shootouts
        self._per_100_elo = per_100_elo
        super().__init__(matches)
        del self._goals, self._shootouts  # in the logs now
        self._logs.default_factory = None

    # -- construction -------------------------------------------------------
    def _build(self) -> None:
        """`build` of the notebook: what is known is updated after each match, in the same order."""
        scorers: dict[str, int] = {}
        tournaments = {name: self._tournament(name) for name in {m.tournament for m in self.matches}}
        for m in self.matches:
            h, a, day, (k, factor, areas) = self._logs[m.home], self._logs[m.away], m.day.toordinal(), tournaments[m.tournament]
            points = (1.0, 0.5, 0.0)[m.outcome]
            home_elo = 0 if m.neutral else HOME_ELO
            elo_h, fast_h, peak_h, attack_h, defence_h = self._last(h)
            elo_a, fast_a, peak_a, attack_a, defence_a = self._last(a)

            expected = 1 / (1 + 10 ** (-(elo_h + home_elo - elo_a) / 400))
            expected_fast = 1 / (1 + 10 ** (-(fast_h + home_elo - fast_a) / 400))
            weight = factor * goal_multiplier(m.home_goals - m.away_goals)
            change, change_fast = weight * (points - expected), 2 * weight * (points - expected_fast)
            goals_h, goals_a = _expected_goals(attack_h, defence_h, attack_a, defence_a, m.neutral)
            rate = 0.035 * (1 + k / 3)
            more_h, more_a = rate * (min(m.home_goals, 6) - goals_h), rate * (min(m.away_goals, 6) - goals_a)

            self._append(h, day, k, m.home_goals, m.away_goals, expected, elo_a, 0 if m.neutral else 1)
            self._append(a, day, k, m.away_goals, m.home_goals, 1 - expected, elo_h, 0 if m.neutral else -1)
            self._know(h, elo_h + change, fast_h + change_fast, peak_h, attack_h + more_h, defence_h - more_a)
            self._know(a, elo_a - change, fast_a - change_fast, peak_a, attack_a + more_a, defence_a - more_h)

            for t, p in ((h, points), (a, 1 - points)):
                for i in areas:
                    t.areas[i] = t.areas.get(i, 0) + 1
                t.area.append(max(t.areas, key=t.areas.__getitem__) if t.areas else -1)
                if k == 3:
                    first = not t.cup_day or date.fromordinal(t.cup_day[-1]).year != m.day.year
                    t.cup_count.append((t.cup_count[-1] if t.cup_count else 0) + first)
                    t.cup_points.append((t.cup_points[-1] if t.cup_points else 0.0) + p)
                    t.cup_day.append(day)

            key = (m.day.isoformat(), m.home, m.away)
            winner = self._shootouts.get(key)
            if winner:
                h.shootout_day.append(day)
                a.shootout_day.append(day)
                if winner in (m.home, m.away):
                    self._logs[winner].shootout_won.append(day)
            for team, scorer, minute, own, penalty in self._goals.get(key, ()):
                if team not in (m.home, m.away):
                    continue
                t = self._logs[team]
                if not own:
                    t.goal_day.append(day)
                    t.scorer.append(scorers.setdefault(scorer, len(scorers)))
                    t.penalty.append(penalty)
                if minute is not None:
                    t.minute_day.append(day)
                    t.minute.append(minute)
            self._pairs[self._pair_key(m.home, m.away)].append(m)

    @staticmethod
    def _tournament(name: str) -> tuple[int, float, list[int]]:
        """Its type, Elo factor and areas: worked out once, not for each of its matches."""
        kind = match_type(name)
        return MATCH_TYPES.index(kind), k_factor(kind), [i for i, words in enumerate(AREAS.values()) if any(w in name.lower() for w in words)]

    @staticmethod
    def _last(t: TeamLog) -> tuple[float, float, float, float, float]:
        return (t.elo[-1], t.fast[-1], t.peak[-1], t.attack[-1], t.defence[-1]) if t.elo else (ELO_START, ELO_START, ELO_START, 0.0, 0.0)

    @staticmethod
    def _append(t: TeamLog, day: int, kind: int, scored: int, conceded: int, expected: float, opponent: float, venue: int) -> None:  # type: ignore[override]
        t.day.append(day)
        t.kind.append(kind)
        t.scored.append(scored)
        t.conceded.append(conceded)
        t.expected.append(expected)
        t.opponent.append(opponent)
        t.venue.append(venue)

    @staticmethod
    def _know(t: TeamLog, elo: float, fast: float, peak: float, attack: float, defence: float) -> None:
        t.elo.append(elo)
        t.fast.append(fast)
        t.peak.append(max(peak, elo))
        t.attack.append(attack)
        t.defence.append(defence)

    # -- for the rest of the site ---------------------------------------------
    def teams(self, active_since: date | None = None) -> list[str]:
        since = active_since.toordinal() if active_since else 0
        return sorted(name for name, t in self._logs.items() if t.day[-1] >= since)

    def knows(self, team: str) -> bool:
        return team in self._logs

    def state(self, team: str, as_of: date) -> TeamSnapshot:
        """Team state from matches strictly before `as_of`."""
        t = self._logs.get(team, NO_MATCHES)
        n = bisect_left(t.day, as_of.toordinal())
        if not n:
            return EMPTY
        s = slice(max(0, n - FORM_LONG), n)
        scored, conceded = t.scored[s], t.conceded[s]
        points = [3 if f > a else 1 if f == a else 0 for f, a in zip(scored, conceded)]
        return TeamSnapshot(
            day=date.fromordinal(t.day[n - 1]), elo=t.elo[n - 1], ppg10=_mean(points), gf10=_mean(scored), ga10=_mean(conceded), ppg5=_mean(points[-FORM_SHORT:])
        )

    # -- the model's inputs ------------------------------------------------------
    def inputs(
        self, home: str, away: str, neutral: bool, kind: str, as_of: date,
        elo_shift: Mapping[str, int] = {}, form_day: Mapping[str, date] = {},
    ) -> dict[str, float]:  # fmt: skip
        """`match_inputs` of the notebook, by name and in its order. For a scenario, by team: `elo_shift` moves its rating, `form_day` takes its form
        from that day."""
        day = as_of.toordinal()
        sides = []
        for name in (home, away):
            log = self._logs.get(name, NO_MATCHES)
            v = team_values(log, day)
            if name in form_day:
                v |= {n: x for n, x in team_values(log, form_day[name].toordinal()).items() if n.startswith(FORM_STARTS)}
            shift = elo_shift.get(name, 0)
            if shift:
                v["elo"] += shift
                v["elo fast"] += shift
                for n in ("attack", "defence"):
                    v[n] += self._per_100_elo[n] * shift / 100
            sides.append(v)
        h, a = sides
        f = {f"home: {n}": x for n, x in h.items()} | {f"away: {n}": x for n, x in a.items()} | {f"difference: {n}": x - a[n] for n, x in h.items()}

        home_elo = 0 if neutral else HOME_ELO
        gap = h["elo"] + home_elo - a["elo"]
        f["elo expectation"], f["elo gap"], f["fast elo gap"] = 1 / (1 + 10 ** (-gap / 400)), gap / 400, (h["elo fast"] + home_elo - a["elo fast"]) / 400
        f["expected home goals"], f["expected away goals"] = _expected_goals(h["attack"], h["defence"], a["attack"], a["defence"], neutral)

        met = []  # the last meetings: goals of `home`, of `away`, day
        for m in reversed(self._pairs.get(self._pair_key(home, away), ())):
            if m.day < as_of:
                met.append((m.home_goals, m.away_goals, m.day.toordinal()) if m.home == home else (m.away_goals, m.home_goals, m.day.toordinal()))
                if len(met) == MEETINGS_KEPT:
                    break
        met = [x for x in met if day - x[2] <= 7305]
        f["meetings"], f["meetings: balance"] = math.log1p(len(met)), _mean([(x > y) - (x < y) for x, y, _ in met])
        f["meetings: goal difference"], f["meetings: draws"] = _mean([max(-4, min(4, x - y)) for x, y, _ in met]), _mean([x == y for x, y, _ in met])
        f["last meeting"] = (met[0][0] > met[0][1]) - (met[0][0] < met[0][1]) if met else 0.0
        f["years since meeting"] = min((day - met[0][2]) / 365, 20) if met else 20.0

        f["neutral"] = float(neutral)
        for name, k in zip(("friendly", "qualifier", "tournament", "world cup"), MATCH_TYPES):
            f[f"type: {name}"] = float(kind == k)
        area_h, area_a = self._area(home, day), self._area(away, day)
        for i, name in enumerate(AREA_NAMES):
            f[f"home: {name}"], f[f"away: {name}"] = float(area_h == i), float(area_a == i)
        f["same confederation"] = float(area_h == area_a)
        f["month sin"], f["month cos"] = math.sin(as_of.month / 6 * math.pi), math.cos(as_of.month / 6 * math.pi)
        return f

    def _area(self, team: str, day: int) -> int:
        t = self._logs.get(team, NO_MATCHES)
        n = bisect_left(t.day, day)
        return t.area[n - 1] if n else -1

    def features(self, *args: Any, **scenario: Any) -> list[float]:
        return list(self.inputs(*args, **scenario).values())


def _expected_goals(attack_h: float, defence_h: float, attack_a: float, defence_a: float, neutral: bool) -> tuple[float, float]:
    return (
        math.exp(min(attack_h - defence_a + 0.25 + (0 if neutral else 0.2), 2)),
        math.exp(min(attack_a - defence_h + 0.25 - (0 if neutral else 0.1), 2)),
    )


def turned(names: list[str]) -> tuple[list[int], list[float], list[float]]:
    """`turn` of the notebook: x[order] * sign + add are the inputs of the same match on neutral ground with the teams the other way round."""
    at = {n: i for i, n in enumerate(names)}
    order, sign, add = list(range(len(names))), [1.0] * len(names), [0.0] * len(names)
    for n, i in at.items():
        if n.startswith("home: "):
            order[i] = at["away: " + n[6:]]
        elif n.startswith("away: "):
            order[i] = at["home: " + n[6:]]
        elif n.startswith("difference: ") or n in TURNED:
            sign[i] = -1.0
        elif n == "elo expectation":
            sign[i], add[i] = -1.0, 1.0
    order[at["expected home goals"]], order[at["expected away goals"]] = at["expected away goals"], at["expected home goals"]
    return order, sign, add
