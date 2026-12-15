"""Hypothetical scenarios: change some of the model's inputs and predict again.

The real deep-learning model runs on the real feature vector with only the
requested inputs changed (venue, match type, form inputs, Elo). Nothing is
saved. This shows how the inputs drive the prediction; it is not a forecast of
what would really happen.

Per-team changes (Elo shift, form date) travel with the team, so at a neutral
venue the swapped fixture gets the same changes and the result still doesn't
depend on the order the teams are entered in.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

import numpy as np

from app.ml.dl_predictor import DeepLearningPredictor, _as_date, explain_parts
from app.ml.features import EMPTY, FEATURE_NAMES, HOME_ELO, MATCH_TYPES, FeatureEngine
from app.services.predictor import UnsupportedTeamError

YEAR = timedelta(days=365)
ELO_SHIFT_LIMIT, ELO_SHIFT_STEP = 100, 25
VENUES = ("home", "neutral", "away")
TYPE_LABELS = {"friendly": "Friendly", "qualifier": "Qualifier", "tournament": "Tournament", "world_cup": "World Cup"}

I_ELO_HOME, I_ELO_AWAY, I_ELO_DIFF = (FEATURE_NAMES.index(n) for n in ("elo_home", "elo_away", "elo_diff_adj"))
# Form inputs by position in the fixture: points per game (10 and 5 matches), goals for/against (10).
FORM = {
    "home": [FEATURE_NAMES.index(n) for n in ("home_ppg10", "home_gf10", "home_ga10", "home_ppg5")],
    "away": [FEATURE_NAMES.index(n) for n in ("away_ppg10", "away_gf10", "away_ga10", "away_ppg5")],
}


class WhatIfError(ValueError):
    """An override the model can't apply (shown to the user as is)."""


@dataclass(frozen=True)
class Overrides:
    venue: str | None = None  # "home" (home side at home), "neutral", "away" (away side at home)
    match_type: str | None = None
    form_date: date | None = None  # both sides' form as of this date
    form_year_earlier: str | None = None  # "home" | "away": that side's form a year before the match
    elo_shift_home: int = 0
    elo_shift_away: int = 0

    def check(self) -> None:
        """Ranges again here, so the model never relies on the API layer alone."""
        if self.venue not in (None, *VENUES):
            raise WhatIfError("Venue must be home, neutral or away.")
        if self.match_type not in (None, *MATCH_TYPES):
            raise WhatIfError("Unknown match type.")
        if self.form_year_earlier not in (None, "home", "away"):
            raise WhatIfError("Choose the home or away side for last year's form.")
        if self.form_date and self.form_year_earlier:
            raise WhatIfError("Use either form from a date or one side's form a year earlier, not both.")
        for shift in (self.elo_shift_home, self.elo_shift_away):
            if abs(shift) > ELO_SHIFT_LIMIT or shift % ELO_SHIFT_STEP:
                raise WhatIfError(f"Elo changes go from -{ELO_SHIFT_LIMIT} to +{ELO_SHIFT_LIMIT} in steps of {ELO_SHIFT_STEP}.")


def feature_vector(
    engine: FeatureEngine, first: str, second: str, at_neutral: bool, kind: str, day: date,
    elo_shift: dict[str, int], form_day: dict[str, date],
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


def _probs(p: np.ndarray) -> dict[str, float]:
    home, away = round(float(p[0]), 4), round(float(p[2]), 4)
    return {"home": home, "draw": round(1 - home - away, 4), "away": away}


def what_if(
    model: DeepLearningPredictor, home: str, away: str, neutral: bool, match_type: str, as_of: Any, ov: Overrides
) -> dict[str, Any]:
    ov.check()
    engine = model.engine
    h, a = model.canonical_name(home), model.canonical_name(away)
    if not (h and a):
        raise UnsupportedTeamError([t for t, c in ((home, h), (away, a)) if not c])
    kind = match_type if match_type in MATCH_TYPES else "friendly"
    day = _as_date(as_of) or (engine.last_day + timedelta(days=1))
    base = model.predict(h, a, neutral=neutral, as_of=day, match_type=kind)

    venue = "neutral" if neutral else "home"
    new_venue, new_kind = ov.venue or venue, ov.match_type or kind
    elo_shift = {h: ov.elo_shift_home, a: ov.elo_shift_away}
    form_day: dict[str, date] = {}
    if ov.form_date:
        first, last = engine.matches[0].day, engine.last_day
        if not first <= ov.form_date <= last:
            raise WhatIfError(f"Form dates go from {first.isoformat()} to {last.isoformat()}.")
        form_day = {h: ov.form_date, a: ov.form_date}
    elif ov.form_year_earlier:
        team = h if ov.form_year_earlier == "home" else a
        form_day = {team: day - YEAR}
    for team, when in form_day.items():
        if engine.state(team, when) is EMPTY:
            raise WhatIfError(f"{team} have no matches before {when.isoformat()}.")

    def vector(first: str, second: str, at_neutral: bool) -> np.ndarray:
        return np.asarray(feature_vector(engine, first, second, at_neutral, new_kind, day, elo_shift, form_day), dtype=np.float32)

    if new_venue == "home":
        p = model._forward(vector(h, a, False))
    elif new_venue == "away":  # the listed away side plays at home: predict from its side, map back
        p = model._forward(vector(a, h, False))[::-1]
    else:
        p = (model._forward(vector(h, a, True)) + model._forward(vector(a, h, True))[::-1]) / 2
    after = _probs(p)

    # The explanation's inputs, from the home side's view, with the changes applied.
    x = vector(h, a, new_venue == "neutral")
    factors = {
        **base["factors"],
        "elo_home": round(float(x[I_ELO_HOME])),
        "elo_away": round(float(x[I_ELO_AWAY])),
        "ppg_home": round(float(x[FORM["home"][0]]), 2),
        "ppg_away": round(float(x[FORM["away"][0]]), 2),
    }
    only_form = bool(form_day) and new_venue == venue and new_kind == kind and not any(elo_shift.values())
    sentences = explain_parts(h, a, after["home"], after["away"], factors, form_only=only_form)

    changes = _changes(h, a, base, venue, new_venue, kind, new_kind, ov, form_day, day)
    if not changes:
        raise WhatIfError("Change at least one input to see a scenario.")
    return {
        "home_team": h,
        "away_team": a,
        "hypothetical": True,
        "base": {"home": base["home_win"], "draw": base["draw"], "away": base["away_win"]},
        "what_if": after,
        "changes": changes,
        "explanation": sentences[1] if only_form else sentences[0],
        "as_of": day.isoformat(),
        "model": base["model"],
    }


def _changes(
    h: str, a: str, base: dict[str, Any], venue: str, new_venue: str, kind: str, new_kind: str,
    ov: Overrides, form_day: dict[str, date], day: date,
) -> list[dict[str, str]]:  # fmt: skip
    """The inputs that differ from the real prediction, as {field, label, from, to}."""
    venue_label = {"home": f"{h} at home", "neutral": "Neutral venue", "away": f"{a} at home"}
    out = []
    if new_venue != venue:
        out.append({"field": "venue", "label": "Venue", "from": venue_label[venue], "to": venue_label[new_venue]})
    if new_kind != kind:
        out.append({"field": "match_type", "label": "Match type", "from": TYPE_LABELS[kind], "to": TYPE_LABELS[new_kind]})
    if ov.form_date:
        out.append({"field": "form_date", "label": "Form", "from": f"Up to {day.isoformat()}", "to": f"Up to {ov.form_date.isoformat()}"})
    for team, when in form_day.items() if ov.form_year_earlier else ():
        out.append({"field": "form_year_earlier", "label": f"{team} form", "from": "Current", "to": f"A year earlier (up to {when.isoformat()})"})
    for team, shift, key in ((h, ov.elo_shift_home, "elo_home"), (a, ov.elo_shift_away, "elo_away")):
        if shift:
            elo = base["factors"][key]
            out.append({"field": f"elo_shift_{'home' if team == h else 'away'}", "label": f"{team} Elo",
                        "from": str(elo), "to": f"{elo + shift} ({shift:+d}, hypothetical)"})  # fmt: skip
    return out
