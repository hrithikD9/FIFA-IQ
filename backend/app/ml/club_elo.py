"""Elo ratings for club football, used by the prediction league for club fixtures.

Built from finished matches of the top five leagues and the Champions League
(which links the leagues). The international deep-learning model needs a long
results history that the free data doesn't have for clubs; Elo needs only a few
seasons. Home advantage and the goal-difference weighting follow the
international feature engine; the draw chance is fitted from the rating gap.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

import numpy as np

from app.ml.evaluation import bootstrap_ci
from app.ml.features import goal_multiplier

START = 1500.0
K = 20.0
HOME_ADVANTAGE = 65.0
WARM_UP = timedelta(days=300)  # clubs first seen after this start low (promoted sides)
NEWCOMER_PERCENTILE = 20
DEFAULT_SCORES = {"home": (1, 0), "draw": (1, 1), "away": (0, 1)}


@dataclass(frozen=True)
class ClubMatch:
    day: date
    home_id: int
    away_id: int
    home_goals: int
    away_goals: int

    @property
    def outcome(self) -> str:
        return outcome_of(self.home_goals, self.away_goals)


def outcome_of(home_goals: int, away_goals: int) -> str:
    return "home" if home_goals > away_goals else "away" if home_goals < away_goals else "draw"


class ClubElo:
    def __init__(self, matches: list[ClubMatch]):
        self.ratings: dict[int, float] = {}
        self.history: list[tuple[float, int, int]] = []  # (home expected score, home goals, away goals), pre-match
        ordered = sorted(matches, key=lambda m: m.day)
        self._first_day = ordered[0].day if ordered else date.min
        for m in ordered:
            self.update(m)
        self._draw = self._fit_draw()

    # -- ratings ------------------------------------------------------------------
    def _newcomer(self) -> float:
        if not self.ratings:
            return START
        return float(np.percentile(list(self.ratings.values()), NEWCOMER_PERCENTILE))

    def rating(self, team_id: int) -> float:
        return self.ratings.get(team_id, self._newcomer())

    def expected(self, home_id: int, away_id: int, neutral: bool = False) -> float:
        dr = self.rating(home_id) + (0 if neutral else HOME_ADVANTAGE) - self.rating(away_id)
        return 1 / (10 ** (-dr / 400) + 1)

    def update(self, m: ClubMatch) -> None:
        for team in (m.home_id, m.away_id):
            if team not in self.ratings:
                self.ratings[team] = START if m.day <= self._first_day + WARM_UP else self._newcomer()
        e = self.expected(m.home_id, m.away_id)
        self.history.append((e, m.home_goals, m.away_goals))
        actual = {"home": 1.0, "draw": 0.5, "away": 0.0}[m.outcome]
        change = K * goal_multiplier(m.home_goals - m.away_goals) * (actual - e)
        self.ratings[m.home_id] += change
        self.ratings[m.away_id] -= change

    # -- probabilities ------------------------------------------------------------
    def _fit_draw(self) -> tuple[float, float]:
        """Draw rate as a + b * |expected - 0.5|, least squares over past matches.
        Falls back to a typical league curve with little data or a fit where draws
        get likelier as sides get less even."""
        default = (0.28, -0.35)
        if len(self.history) < 50:
            return default
        gaps = np.array([abs(e - 0.5) for e, _, _ in self.history])
        draws = np.array([1.0 if hg == ag else 0.0 for _, hg, ag in self.history])
        b, a = np.polyfit(gaps, draws, 1)
        return (float(a), float(b)) if b < 0 else default

    def draw_chance(self, expected_home: float) -> float:
        a, b = self._draw
        return float(np.clip(a + b * abs(expected_home - 0.5), 0.05, 0.40))

    def probabilities(self, home_id: int, away_id: int, neutral: bool = False) -> tuple[float, float, float]:
        """Home win, draw, away win."""
        e = self.expected(home_id, away_id, neutral)
        d = self.draw_chance(e)
        p = np.clip([e - d / 2, d, 1 - e - d / 2], 0.01, None)
        p = p / p.sum()
        return float(p[0]), float(p[1]), float(p[2])


def likely_score(outcome: str, expected_home: float, history: list[tuple[float, int, int]]) -> tuple[int, int]:
    """Most common final score among past matches with this result and a similar
    pre-match expected score (ties: the lower-scoring one)."""
    same = [(e, hg, ag) for e, hg, ag in history if outcome_of(hg, ag) == outcome]
    for width in (0.05, 0.1):
        near = [(hg, ag) for e, hg, ag in same if abs(e - expected_home) <= width]
        if len(near) >= 20 or (width == 0.1 and near):
            break
    else:
        near = [(hg, ag) for _, hg, ag in same]
    if not near:
        return DEFAULT_SCORES[outcome]
    counts = Counter(near)
    return min(counts, key=lambda s: (-counts[s], s[0] + s[1], s))


# -- evaluation ---------------------------------------------------------------------
LABELS = ("home", "draw", "away")


def _scores(probs: np.ndarray, y: np.ndarray) -> dict[str, Any]:
    return {
        "n": int(len(y)),
        "accuracy": round(float((probs.argmax(1) == y).mean()), 4),
        "log_loss": round(float(-np.log(probs[np.arange(len(y)), y] + 1e-12).mean()), 4),
        "brier": round(float(((probs - np.eye(3)[y]) ** 2).sum(1).mean()), 4),
        "ci95": bootstrap_ci(probs, y),
    }


def evaluate(matches: list[ClubMatch], test_from: date) -> dict[str, dict[str, Any]]:
    """Fit on matches before test_from, then predict each later match before
    updating the ratings with it (as the league would)."""
    train = [m for m in matches if m.day < test_from]
    test = sorted((m for m in matches if m.day >= test_from), key=lambda m: m.day)
    elo = ClubElo(train)
    probs = []
    for m in test:
        probs.append(elo.probabilities(m.home_id, m.away_id))
        elo.update(m)
    y = np.array([LABELS.index(m.outcome) for m in test])
    freq = np.bincount([LABELS.index(m.outcome) for m in train], minlength=3) / max(len(train), 1)
    return {
        "club_elo": _scores(np.array(probs), y),
        "home_frequency": _scores(np.tile(freq, (len(y), 1)), y),
        "uniform": _scores(np.full((len(y), 3), 1 / 3), y),
    }
