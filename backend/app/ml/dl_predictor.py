"""Serve the trained deep-learning models with NumPy (no PyTorch at runtime).

- dl-2.0 (WidePredictor), the one in use: three networks with 232 inputs each, from ml/notebooks/match_model_dl2.ipynb (artifacts/dl-2.0/), and
  the inputs from wide_features.py.
- dl-1.0 (DeepLearningPredictor), the way back: one network with 20 inputs, from ml/train.py (artifacts/model.npz), and the inputs from features.py.

Only one of them is loaded: PREDICTION_MODEL chooses, see load_dl_predictor. A prediction never trains anything.
"""

from __future__ import annotations

import csv
import io
import json
import logging
import math
import os
import threading
from dataclasses import asdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Mapping

import numpy as np

from app.ml.features import FEATURE_NAMES, MATCH_TYPES, FeatureEngine, feature_vector, load_matches
from app.ml.wide_features import GOALS_HEADER, SHOOTOUTS_HEADER, WideEngine, load_goals, load_shootouts, turned
from app.services.predictor import ModelInfo, UnsupportedTeamError

logger = logging.getLogger(__name__)

BASE = Path(__file__).resolve().parent
DATA = BASE / "data" / "results.csv"
GOALS = BASE / "data" / "goalscorers.csv"  # these two only for dl-2.0
SHOOTOUTS = BASE / "data" / "shootouts.csv"
ARTIFACTS = BASE / "artifacts"  # of dl-1.0
WIDE_ARTIFACTS = ARTIFACTS / "dl-2.0"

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
EXTRAS = {GOALS.name: (GOALS_HEADER, 40000), SHOOTOUTS.name: (SHOOTOUTS_HEADER, 600)}


def artifacts_available() -> bool:
    old = (ARTIFACTS / "model.npz").exists() and (ARTIFACTS / "meta.json").exists()
    return DATA.exists() and (old or (WIDE_ARTIFACTS / "match_model.npz").exists())


def _as_date(value: Any) -> date | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return datetime.fromisoformat(str(value).replace("Z", "+00:00")).date()


def _meta(path: Path) -> dict[str, Any]:
    """What is known about a model. Everything the site says about the 2026 World Cup relies on the model not having learned from it."""
    meta = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(meta.get("training_cutoff"), str) or not _as_date(meta["training_cutoff"]):
        raise RuntimeError(f"{path.name} doesn't say up to when the model was trained (training_cutoff).")
    return meta


class DeepLearningPredictor:
    """dl-1.0, and what both have in common: team names, fixtures, the answer for the pages."""

    extra_files: tuple[str, ...] = ()  # beside results.csv, refreshed with it

    def __init__(self, data: Path = DATA, artifacts: Path = ARTIFACTS):
        self.meta = _meta(artifacts / "meta.json")
        if self.meta.get("features") != list(FEATURE_NAMES):
            # The weights expect the features in the order they were trained with: anything else gives wrong forecasts.
            raise RuntimeError("Model artifacts don't match the code: meta.json features differ from FEATURE_NAMES. Retrain (ml/train.py).")
        weights = np.load(artifacts / "model.npz", allow_pickle=False)
        self._mean, self._std = weights["mean"], weights["std"]
        self._layers = []
        i = 0
        while f"W{i}" in weights:
            self._layers.append((weights[f"W{i}"], weights[f"b{i}"]))
            i += 1
        self._serve(FeatureEngine(load_matches(data)))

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

        self.evaluation = {
            "test": f"2026 FIFA World Cup ({dl['n']} matches, none used in training)",
            "training_cutoff": self.meta["training_cutoff"],
            "data_last_match": self.meta["data_last_match"],
            "metrics": test,
        }

    def _serve(self, engine: FeatureEngine) -> None:
        self.engine = engine
        self._teams = engine.teams(engine.last_day - timedelta(days=365 * ACTIVE_YEARS))
        self._by_key = {t.lower(): t for t in self._teams}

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

    def present_day(self) -> date:
        """For a prediction without a date."""
        return self.engine.last_day + timedelta(days=1)

    def probabilities(
        self, home: str, away: str, neutral: bool, kind: str, day: date,
        elo_shift: Mapping[str, int] = {}, form_day: Mapping[str, date] = {},
    ) -> np.ndarray:  # fmt: skip
        """Home win, draw, away win. `elo_shift` and `form_day`, by team, are the changes of a what-if scenario."""

        def one_way(first: str, second: str) -> np.ndarray:
            return self._forward(np.asarray(feature_vector(self.engine, first, second, neutral, kind, day, elo_shift, form_day), dtype=np.float32))

        p = one_way(home, away)
        # Neither side is "home" at a neutral venue: average with the swapped
        # fixture (flipped back) so the order the teams are entered in doesn't matter.
        return (p + one_way(away, home)[::-1]) / 2 if neutral else p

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
        day = _as_date(as_of) or self.present_day()

        p = self.probabilities(h, a, neutral, kind, day)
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


class WidePredictor(DeepLearningPredictor):
    """dl-2.0."""

    extra_files = tuple(EXTRAS)

    def __init__(self, data: Path = DATA, goals: Path = GOALS, shootouts: Path = SHOOTOUTS, artifacts: Path = WIDE_ARTIFACTS):
        self.meta = meta = _meta(artifacts / "match_model.json")
        with np.load(artifacts / "match_model.npz", allow_pickle=False) as weights:
            self._mean, self._std = weights["mean"], weights["std"]
            self._networks = [
                [(weights[f"net{n}_W{i}"], weights[f"net{n}_b{i}"]) for i in range(sum(name.startswith(f"net{n}_W") for name in weights.files))]
                for n in range(meta["networks"])
            ]
        self._serve(WideEngine(load_matches(data), load_goals(goals), load_shootouts(shootouts), meta["per_100_elo"]))
        # The weights expect the inputs in the order of the notebook: anything else gives wrong forecasts.
        if list(self.engine.inputs("", "", True, "friendly", self.engine.last_day)) != meta["inputs"]:
            raise RuntimeError("The inputs in match_model.json aren't those of wide_features.py.")
        self._turned = tuple(np.asarray(v, dtype=t) for v, t in zip(turned(meta["inputs"]), (np.intp, np.float32, np.float32)))

        test = meta["test_after_cutoff"]["World Cup 2026"]
        n, dl, elo, small = test["n"], test["dl-2.0"], test["Elo only"], test["today's size, 20 inputs"]
        right = [round(m["accuracy"] * n) for m in (dl, elo, small)]
        self.info = ModelInfo(
            name="Deep learning model (MLP)",
            version=meta["version"],
            kind="deep-learning",
            description=(
                f"The average of {meta['networks']} neural networks with {len(meta['inputs'])} inputs: Elo ratings, form, "
                f"results against expectation, goalscorers, World Cup history, earlier meetings and venue. Trained on {meta['trained_on']['matches']:,} "
                f"internationals from {meta['trained_on']['from']} up to {meta['training_cutoff']}. At the 2026 World Cup, {n} matches it never saw, it had {right[0]} "
                f"results right ({dl['accuracy']:.1%}), against {right[1]} for Elo alone and {right[2]} for a network with 20 inputs. "
                f"That is a difference of only a few matches."
            ),
        )
        self.evaluation = {
            "test": f"2026 FIFA World Cup ({n} matches, none used in training)",
            "training_cutoff": meta["training_cutoff"],
            "data_last_match": meta["data_last_match"],
            "metrics": {
                "deep_learning": _metrics(n, dl), "elo_logistic": _metrics(n, elo),
                # The same chance for all three results: no test needed.
                "uniform": {"n": n, "log_loss": round(math.log(3), 4), "brier": round(2 / 3, 4)},
            },
        }  # fmt: skip
        self._try_out()

    def _try_out(self) -> None:
        """Before it is served, at the start and after each download: a real answer for the last match."""
        last = self.engine.matches[-1]
        p = self.probabilities(last.home, last.away, True, "friendly", self.engine.last_day + timedelta(days=1))
        if p.shape != (3,) or not np.isfinite(p).all() or p.min() <= 0 or abs(p.sum() - 1) > 1e-4:
            raise RuntimeError(f"The model {self.meta['version']} doesn't give probabilities.")

    def present_day(self) -> date:
        """Today: rest days and the matches of the last year are inputs of this model. The data can already have a match of today."""
        return max(datetime.now(timezone.utc).date(), super().present_day())

    def _average(self, x: np.ndarray) -> np.ndarray:
        x = np.clip((x - self._mean) / self._std, -6, 6)
        answers = []
        for layers in self._networks:
            h = x
            for i, (w, b) in enumerate(layers):
                h = h @ w.T + b
                if i < len(layers) - 1:
                    h = np.maximum(h, 0)
            e = np.exp(h - h.max())
            answers.append(e / e.sum())
        return np.mean(answers, 0)

    def probabilities(
        self, home: str, away: str, neutral: bool, kind: str, day: date,
        elo_shift: Mapping[str, int] = {}, form_day: Mapping[str, date] = {},
    ) -> np.ndarray:  # fmt: skip
        x = np.asarray(self.engine.features(home, away, neutral, kind, day, elo_shift=elo_shift, form_day=form_day), dtype=np.float32)
        p = self._average(x)
        if not neutral:
            return p
        order, sign, add = self._turned  # the swapped fixture; changes of a scenario go with their team
        return (p + self._average(x[order] * sign + add)[::-1]) / 2


def _metrics(n: int, scores: dict[str, float]) -> dict[str, float]:
    return {"n": n, "accuracy": scores["accuracy"], "log_loss": scores["log loss"], "brier": scores["brier"]}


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


def load_dl_predictor(version: str = "dl") -> DeepLearningPredictor:
    """dl-2.0, or dl-1.0 if that is asked for or if dl-2.0 can't be loaded. Only the one that is served stays in memory."""
    global _instance
    with _lock:
        if _instance is None and version != "dl-1.0":
            try:
                _instance = WidePredictor()
            except Exception as exc:
                logger.error("The prediction model dl-2.0 can't be loaded (%s: %s). Serving dl-1.0 instead.", type(exc).__name__, exc)
        if _instance is None:
            _instance = DeepLearningPredictor()
    return _instance


def _check(name: str, text: str, header: list[str], least: int) -> None:
    reader = csv.reader(io.StringIO(text))
    found = next(reader, None)
    rows = (found is not None) + sum(1 for _ in reader)  # counted, not kept: the file is ~50k rows
    if found != header or rows < least:
        raise ValueError(f"unexpected {name} (header {found}, {rows} rows)")


def refresh_data(current: DeepLearningPredictor, text: str, extras: Mapping[str, str]) -> tuple[DeepLearningPredictor, list[str]]:
    """Replace DATA with a newer results dataset and serve a predictor built from it (same weights as `current`).

    The text must pass the update_data.py checks and load into a predictor before
    DATA is replaced (atomically). On any failure DATA and the served predictor stay
    as they were. Callers already holding the old predictor keep using it unchanged.

    `extras`, by name: newer copies of the other files. Of one that isn't right the old copy
    stays. Returns the new predictor and the names of those.
    """
    global _instance
    _check("results dataset", text, EXPECTED_HEADER, MIN_ROWS)
    new = {DATA: _write(DATA, text)}
    refused = []
    try:
        loaders: dict[Path, Callable[[Path], Any]] = {GOALS: load_goals, SHOOTOUTS: load_shootouts}
        for target, load in loaders.items():
            extra = extras.get(target.name)
            if extra is None:
                continue
            tmp = _write(target, extra)
            try:
                _check(target.name, extra, *EXTRAS[target.name])
                load(tmp)
                new[target] = tmp
            except Exception as exc:
                tmp.unlink(missing_ok=True)
                logger.warning("Model data: %s refused (%s)", target.name, exc)
                refused.append(target.name)
        if isinstance(current, WidePredictor):
            fresh: DeepLearningPredictor = WidePredictor(new[DATA], new.get(GOALS, GOALS), new.get(SHOOTOUTS, SHOOTOUTS))
        else:
            fresh = DeepLearningPredictor(data=new[DATA])
        for target, tmp in new.items():
            os.replace(tmp, target)
    finally:
        for tmp in new.values():
            tmp.unlink(missing_ok=True)
    with _lock:
        _instance = fresh
    return fresh, refused


def _write(target: Path, text: str) -> Path:
    tmp = target.with_name(target.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    return tmp
