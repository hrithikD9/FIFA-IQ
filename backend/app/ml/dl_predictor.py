"""Serve the trained deep-learning model with NumPy (no PyTorch at runtime).

Weights and feature normalisation come from ml/train.py (artifacts/model.npz),
features from the same FeatureEngine used in training.
"""

from __future__ import annotations

import csv
import io
import json
import os
import threading
from dataclasses import asdict
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

import numpy as np

from app.ml.features import FEATURE_NAMES, MATCH_TYPES, FeatureEngine, load_matches
from app.services.predictor import ModelInfo, UnsupportedTeamError

BASE = Path(__file__).resolve().parent
DATA = BASE / "data" / "results.csv"
ARTIFACTS = BASE / "artifacts"

# football-data.org name -> dataset name (where they differ).
ALIASES = {
    "bosnia-herzegovina": "Bosnia and Herzegovina",
    "cape verde islands": "Cape Verde",
    "congo dr": "DR Congo",
    "czechia": "Czech Republic",
}

# Teams that played within this many years of the dataset's last match are predictable.
ACTIVE_YEARS = 5

NUMBER_WORDS = {2: "two", 3: "three", 4: "four", 5: "five"}

# Same checks as ml/update_data.py before a downloaded dataset replaces DATA.
EXPECTED_HEADER = ["date", "home_team", "away_team", "home_score", "away_score", "tournament", "city", "country", "neutral"]
MIN_ROWS = 40000


def artifacts_available() -> bool:
    return (ARTIFACTS / "model.npz").exists() and (ARTIFACTS / "meta.json").exists() and DATA.exists()


def _as_date(value: Any) -> date | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return datetime.fromisoformat(str(value).replace("Z", "+00:00")).date()


class DeepLearningPredictor:
    def __init__(self, data: Path = DATA, artifacts: Path = ARTIFACTS):
        self.meta = json.loads((artifacts / "meta.json").read_text())
        if self.meta.get("features") != list(FEATURE_NAMES):
            # The weights expect the features in the order they were trained with: anything else gives wrong forecasts.
            raise RuntimeError("Model artifacts don't match the code: meta.json features differ from FEATURE_NAMES. Retrain (ml/train.py).")
        weights = np.load(artifacts / "model.npz")
        self._mean, self._std = weights["mean"], weights["std"]
        self._layers = []
        i = 0
        while f"W{i}" in weights:
            self._layers.append((weights[f"W{i}"], weights[f"b{i}"]))
            i += 1
        self.engine = FeatureEngine(load_matches(data))
        active_since = self.engine.last_day - timedelta(days=365 * ACTIVE_YEARS)
        self._teams = self.engine.teams(active_since)
        self._by_key = {t.lower(): t for t in self._teams}

        test = self.meta["metrics"]["test_world_cup_2026"]
        dl, elo = test["deep_learning"], test["elo_logistic"]
        gap = round((dl["accuracy"] - elo["accuracy"]) * dl["n"])  # in matches
        self.info = ModelInfo(
            name="Deep learning model (MLP)",
            version=self.meta["version"],
            kind="deep-learning",
            description=(
                f"Neural network trained on international results up to {self.meta['training_cutoff']} using Elo ratings, "
                f"form, head-to-head and venue. Matches a strong Elo baseline on the 2026 World Cup "
                f"({dl['accuracy']:.1%} vs {elo['accuracy']:.1%} accuracy over {dl['n']} matches, a difference of about "
                f"{NUMBER_WORDS.get(gap, gap)} matches), with better Brier score ({dl['brier']:.3f} vs {elo['brier']:.3f}) "
                "and good calibration."
            ),
        )

    # -- team names -----------------------------------------------------------
    def canonical_name(self, team: str) -> str | None:
        key = team.strip().lower()
        return self._by_key.get(ALIASES.get(key, key).lower())

    def supports(self, team: str) -> bool:
        return self.canonical_name(team) is not None

    def supported_teams(self) -> list[str]:
        return list(self._teams)

    def aliases_for(self, team: str) -> list[str]:
        """Other spellings of a dataset team name (for looking up flags)."""
        return [k for k, v in ALIASES.items() if v == team]

    def fixture_context(self, home: str, away: str, kickoff_utc: Any) -> tuple[date, bool, bool]:
        """Local match date, venue and true home side for a past fixture given its UTC kick-off.

        Returns (day, neutral, reversed). `reversed` is True when the dataset records
        `away` as the side actually playing at home (e.g. a host nation listed second
        by football-data), so home advantage belongs to `away`.

        An evening kick-off in the Americas is already the next day in UTC; using
        that date as the cut-off would let the match's own result into the features.
        So the recorded (local) date is used when the match is in the dataset, else
        the day before the UTC date (teams never play on consecutive days).
        """
        h, a, utc_day = self.canonical_name(home), self.canonical_name(away), _as_date(kickoff_utc)
        for day in (utc_day, utc_day - timedelta(days=1)):
            for m in self.engine.matches_on(day):
                if {m.home, m.away} == {h, a}:
                    return m.day, m.neutral, (not m.neutral and m.home == a)
        return utc_day - timedelta(days=1), True, False

    # -- inference --------------------------------------------------------------
    def _forward(self, x: np.ndarray) -> np.ndarray:
        h = (x - self._mean) / self._std
        for i, (w, b) in enumerate(self._layers):
            h = h @ w.T + b
            if i < len(self._layers) - 1:
                h = np.maximum(h, 0.0)
        e = np.exp(h - h.max())
        return e / e.sum()

    def predict(
        self,
        home: str,
        away: str,
        neutral: bool = False,
        as_of: Any = None,
        match_type: str = "friendly",
    ) -> dict[str, Any]:
        h, a = self.canonical_name(home), self.canonical_name(away)
        if not (h and a):
            raise UnsupportedTeamError([t for t, c in ((home, h), (away, a)) if not c])
        kind = match_type if match_type in MATCH_TYPES else "friendly"
        day = _as_date(as_of) or (self.engine.last_day + timedelta(days=1))

        x = np.asarray(self.engine.features(h, a, neutral, kind, day), dtype=np.float32)
        p = self._forward(x)
        if neutral:
            # Neither side is "home" at a neutral venue: average with the swapped
            # fixture (flipped back) so the order the teams are entered in doesn't matter.
            mirrored = self._forward(np.asarray(self.engine.features(a, h, True, kind, day), dtype=np.float32))
            p = (p + mirrored[::-1]) / 2
        home_win, draw, away_win = (round(float(v), 4) for v in p)
        draw = round(1 - home_win - away_win, 4)  # sum exactly to 1
        factors = self.engine.describe(h, a, neutral, day)
        return {
            "home_team": h,
            "away_team": a,
            "home_win": home_win,
            "draw": draw,
            "away_win": away_win,
            "insight": explain(h, a, home_win, away_win, factors),
            "factors": factors,
            "neutral": neutral,
            "match_type": kind,
            "as_of": day.isoformat(),
            "model": asdict(self.info),
        }


def explain(home: str, away: str, home_win: float, away_win: float, f: dict[str, Any]) -> str:
    """Plain-language reason for the forecast, from the model's actual inputs."""
    return " ".join(explain_parts(home, away, home_win, away_win, f))


def explain_parts(
    home: str, away: str, home_win: float, away_win: float, f: dict[str, Any], form_only: bool = False
) -> list[str]:
    """explain() as sentences: [rating, then form or head-to-head]. `form_only` keeps the
    second sentence on form (for a what-if scenario that changed only form)."""
    fav, dog = (home, away) if home_win >= away_win else (away, home)
    fav_elo, dog_elo = (f["elo_home"], f["elo_away"]) if fav == home else (f["elo_away"], f["elo_home"])
    fav_ppg, dog_ppg = (f["ppg_home"], f["ppg_away"]) if fav == home else (f["ppg_away"], f["ppg_home"])

    parts = [f"{fav} carry the higher rating ({fav_elo} vs {dog_elo} Elo)." if fav_elo >= dog_elo else
             f"{fav} are favoured despite a lower Elo rating ({fav_elo} vs {dog_elo})."]
    if dog_ppg > fav_ppg:
        parts.append(f"{dog}'s upset path is form: {dog_ppg} points per game over their last 10, against {fav_ppg}.")
    elif form_only:
        parts.append(f"{fav} also lead on form ({fav_ppg} vs {dog_ppg} points per game).")
    elif f["meetings"]:
        balance = f["h2h_balance"] if dog == home else -f["h2h_balance"]
        if balance > 0:
            parts.append(f"{dog} have the better of the recent head-to-head ({f['meetings']} meetings).")
        else:
            parts.append(f"{fav} also lead on form ({fav_ppg} vs {dog_ppg} points per game).")
    else:
        parts.append(f"{fav} also lead on form ({fav_ppg} vs {dog_ppg} points per game); the sides have not met recently.")
    return parts


_lock = threading.Lock()
_instance: DeepLearningPredictor | None = None


def load_dl_predictor() -> DeepLearningPredictor:
    global _instance
    with _lock:
        if _instance is None:
            _instance = DeepLearningPredictor()
    return _instance


def refresh_data(text: str) -> DeepLearningPredictor:
    """Replace DATA with a newer results dataset and serve a predictor built from it (same weights).

    The text must pass the update_data.py checks and load into a predictor before
    DATA is replaced (atomically). On any failure DATA and the served predictor stay
    as they were. Callers already holding the old predictor keep using it unchanged.
    """
    global _instance
    reader = csv.reader(io.StringIO(text))
    header = next(reader, None)
    rows = (header is not None) + sum(1 for _ in reader)  # counted, not kept: the file is ~50k rows
    if header != EXPECTED_HEADER or rows < MIN_ROWS:
        raise ValueError(f"unexpected results dataset (header {header}, {rows} rows)")
    tmp = DATA.with_name(DATA.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    try:
        fresh = DeepLearningPredictor(data=tmp)
        os.replace(tmp, DATA)
    finally:
        tmp.unlink(missing_ok=True)
    with _lock:
        _instance = fresh
    return fresh
