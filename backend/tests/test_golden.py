"""dl-2.0 on the site against the training notebook: the same 232 inputs and the same probabilities for 198 real matches.

examples.npz comes from the notebook. This test decides whether wide_features.py is right: don't loosen it and don't change the examples.
The results, goals and shootouts beside it are the ones the notebook read, kept as they were. The files in app/ml/data get new matches and
corrected old ones (ml/update_data.py, the daily job), which may rightly change the inputs of an old match, so they can't be used here.
"""

import gzip
from dataclasses import replace
from datetime import date
from pathlib import Path

import numpy as np
import pytest

from app.ml.dl_predictor import WidePredictor
from app.ml.features import load_matches
from app.ml.wide_features import FORM_STARTS, WideEngine, load_goals, load_shootouts

FROZEN = Path(__file__).parent / "data" / "dl-2.0"
FILES = ("results.csv", "goalscorers.csv", "shootouts.csv")


@pytest.fixture(scope="module")
def files(tmp_path_factory):
    folder = tmp_path_factory.mktemp("frozen")
    for name in FILES:
        (folder / name).write_bytes(gzip.decompress((FROZEN / f"{name}.gz").read_bytes()))
    return [folder / name for name in FILES]


@pytest.fixture(scope="module")
def model(files):
    return WidePredictor(*files)


@pytest.fixture(scope="module")
def examples():
    with np.load(FROZEN / "examples.npz", allow_pickle=False) as z:
        fixtures = [
            (str(h), str(a), bool(n), str(k), date.fromisoformat(str(d)))
            for h, a, n, k, d in zip(z["home"], z["away"], z["neutral"], z["kind"], z["date"])
        ]
        return fixtures, z["inputs"].astype(float), z["probabilities"].astype(float)


def test_the_inputs_are_those_of_the_notebook(model, examples):
    fixtures, wanted, _ = examples
    assert wanted.shape == (198, 232)
    assert list(model.engine.inputs(*fixtures[0])) == model.meta["inputs"]
    ours = np.array([model.engine.features(*f) for f in fixtures])
    # Relative to the notebook's value; 1e-6 only for values that are zero there.
    wrong = np.argwhere(np.abs(ours - wanted) > np.maximum(1e-3 * np.abs(wanted), 1e-6))
    assert [(fixtures[i], model.meta["inputs"][c], ours[i, c], wanted[i, c]) for i, c in wrong[:10]] == []


def test_the_probabilities_are_those_of_the_notebook(model, examples):
    fixtures, _, wanted = examples
    ours = np.array([model.probabilities(*f) for f in fixtures])
    assert np.abs(ours - wanted).max() < 1e-4
    assert np.allclose(ours.sum(1), 1, atol=1e-6)


def test_swapping_the_teams_of_a_neutral_match_mirrors_the_answer(model, examples):
    neutral = [f for f in examples[0] if f[2]]
    assert len(neutral) > 50
    for home, away, _, kind, day in neutral:
        assert model.probabilities(away, home, True, kind, day)[::-1] == pytest.approx(model.probabilities(home, away, True, kind, day), abs=1e-6)


def test_a_match_and_everything_after_it_never_change_its_own_inputs(files, model, examples):
    """The same inputs from a dataset in which that day's matches and all later ones have other results, goals and shootout winners."""
    matches, goals, shootouts, per_100_elo = load_matches(files[0]), load_goals(files[1]), load_shootouts(files[2]), model.meta["per_100_elo"]
    for home, away, neutral, kind, day in (examples[0][0], examples[0][99], examples[0][197]):
        assert any({m.home, m.away} == {home, away} for m in model.engine.matches_on(day))
        other = WideEngine(
            [m if m.day < day else replace(m, home_goals=(m.home_goals + 5) % 9, away_goals=0) for m in matches],
            {k: g for k, g in goals.items() if k[0] < day.isoformat()},
            {k: winner if k[0] < day.isoformat() else k[2] for k, winner in shootouts.items()},
            per_100_elo,
        )
        assert other.features(home, away, neutral, kind, day) == model.engine.features(home, away, neutral, kind, day)


# -- scenarios ------------------------------------------------------------------------------
def test_a_higher_elo_never_lowers_a_teams_chance(model, examples):
    for home, away, neutral, kind, day in examples[0]:
        for team, place in ((home, 0), (away, 2)):
            chances = [model.probabilities(home, away, neutral, kind, day, elo_shift={team: by})[place] for by in range(-100, 101, 25)]
            assert all(b >= a for a, b in zip(chances, chances[1:])), (home, away, day, team, chances)


def test_a_change_of_0_changes_nothing(model, examples):
    for f in examples[0]:
        assert (model.probabilities(*f, elo_shift={f[0]: 0, f[1]: 0}) == model.probabilities(*f)).all()


DERIVED = {"elo expectation", "elo gap", "fast elo gap", "expected home goals", "expected away goals"}


def differing(before, after):
    return {n for n in before if before[n] != after[n]}


def test_an_elo_change_moves_the_ratings_and_what_follows_from_them(model, examples):
    home, away, neutral, kind, day = examples[0][150]
    before = model.engine.inputs(home, away, neutral, kind, day)
    after = model.engine.inputs(home, away, neutral, kind, day, elo_shift={home: 50})
    ratings = {"elo": 50, "elo fast": 50, **{n: model.meta["per_100_elo"][n] / 2 for n in ("attack", "defence")}}
    assert differing(before, after) == DERIVED | {f"{side}: {n}" for side in ("home", "difference") for n in ratings}
    for n, by in ratings.items():
        assert after[f"home: {n}"] - before[f"home: {n}"] == pytest.approx(by)
        assert after[f"difference: {n}"] - before[f"difference: {n}"] == pytest.approx(by)
    for gap in ("elo gap", "fast elo gap"):
        assert after[gap] - before[gap] == pytest.approx(50 / 400)


def test_form_of_another_day_replaces_only_the_form(model, examples):
    home, away, neutral, kind, day = examples[0][150]
    then = day.replace(year=day.year - 1)
    now, old = (model.engine.inputs(home, away, neutral, kind, d) for d in (day, then))
    after = model.engine.inputs(home, away, neutral, kind, day, form_day={away: then})
    form = {n.removeprefix("away: ") for n in now if n.startswith("away: ") and n.removeprefix("away: ").startswith(FORM_STARTS)}
    assert {"points 10", "unbeaten run", "winning run", "clean sheets", "goal spread"} <= form
    assert not {n for n in form if n.startswith(("elo", "rest", "experience", "world cup", "scorer", "attack", "defence"))}
    assert differing(now, after) <= {f"{side}: {n}" for side in ("away", "difference") for n in form}
    for n in form:
        assert after[f"away: {n}"] == old[f"away: {n}"]
        assert after[f"difference: {n}"] == now[f"home: {n}"] - old[f"away: {n}"]


def test_changes_go_with_the_team_when_the_teams_swap(model, examples):
    day = date(2026, 6, 1)
    changes = {"elo_shift": {"Spain": 75, "Brazil": -25}, "form_day": {"Brazil": date(2025, 6, 1)}}
    one = model.probabilities("Spain", "Brazil", True, "world_cup", day, **changes)
    assert model.probabilities("Brazil", "Spain", True, "world_cup", day, **changes)[::-1] == pytest.approx(one, abs=1e-6)
    assert abs(one - model.probabilities("Spain", "Brazil", True, "world_cup", day)).max() > 0.01
