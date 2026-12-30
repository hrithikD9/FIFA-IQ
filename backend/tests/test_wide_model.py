"""Serving dl-2.0: which model is loaded, the way back to dl-1.0, the daily files, and what the site says about it."""

import json
import logging
import shutil
import threading
import time
from datetime import date, datetime, timezone

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.ml import dl_predictor
from app.ml.dl_predictor import ARTIFACTS, WIDE_ARTIFACTS, DeepLearningPredictor, WidePredictor
from app.ml.what_if import Overrides, what_if
from app.services import predictor as predictor_module
from app.services.predictor import get_predictor, model_data_files, refresh_model_data

META = json.loads((WIDE_ARTIFACTS / "match_model.json").read_text(encoding="utf-8"))
NEW_MATCH = "2026-12-01,Spain,France,2,1,Friendly,Madrid,Spain,FALSE\n"
NEW_GOAL = "2026-12-01,Spain,France,Spain,A Scorer,12,FALSE,FALSE,\n"
NEW_SHOOTOUT = "2026-12-01,Spain,France,Spain,\n"


@pytest.fixture(scope="module")
def wide():
    return WidePredictor()


@pytest.fixture(scope="module")
def old():
    return DeepLearningPredictor()


@pytest.fixture
def unloaded(monkeypatch):
    """As at the start of the server; afterwards the tests have their baseline again."""
    monkeypatch.setattr(dl_predictor, "_instance", None)
    monkeypatch.setattr(predictor_module, "_predictor", None)
    return monkeypatch


# -- which model ------------------------------------------------------------------------------
@pytest.mark.parametrize(
    ("setting", "version"), [(None, "dl-2.0"), ("dl", "dl-2.0"), ("dl-2.0", "dl-2.0"), (" DL-1.0 ", "dl-1.0")]
)
def test_prediction_model_chooses_and_only_that_one_is_loaded(unloaded, wide, old, setting, version):
    unloaded.delenv("PREDICTION_MODEL") if setting is None else unloaded.setenv("PREDICTION_MODEL", setting)
    loaded = []
    unloaded.setattr(dl_predictor, "WidePredictor", lambda: loaded.append("dl-2.0") or wide)
    unloaded.setattr(dl_predictor, "DeepLearningPredictor", lambda: loaded.append("dl-1.0") or old)
    assert get_predictor().info.version == version
    assert get_predictor() is get_predictor()
    assert loaded == [version]


def broken_copy(tmp_path, how):
    folder = tmp_path / "dl-2.0"
    shutil.copytree(WIDE_ARTIFACTS, folder)
    meta, weights = folder / "match_model.json", folder / "match_model.npz"
    if how == "no weights":
        weights.unlink()
    elif how == "half the weights":
        weights.write_bytes(weights.read_bytes()[:100_000])
    elif how == "weights that aren't numbers":
        with np.load(weights, allow_pickle=False) as z:
            arrays = dict(z)
        arrays["net1_W2"][3, 3] = np.nan
        np.savez(weights, **arrays)
    else:
        content = json.loads(meta.read_text(encoding="utf-8"))
        if how == "no cutoff":
            del content["training_cutoff"]
        elif how == "a cutoff that isn't a date":
            content["training_cutoff"] = "soon"
        elif how == "inputs in another order":
            content["inputs"][0], content["inputs"][1] = content["inputs"][1], content["inputs"][0]
        meta.write_text(json.dumps(content), encoding="utf-8")
    return folder


@pytest.mark.parametrize(
    "how", ["no weights", "half the weights", "weights that aren't numbers", "no cutoff", "a cutoff that isn't a date", "inputs in another order"]
)
def test_dl_1_serves_when_the_files_of_dl_2_are_missing_or_broken(unloaded, old, tmp_path, caplog, how):
    unloaded.setenv("PREDICTION_MODEL", "dl")
    folder, init = broken_copy(tmp_path, how), WidePredictor.__init__
    unloaded.setattr(WidePredictor, "__init__", lambda self: init(self, artifacts=folder))
    unloaded.setattr(dl_predictor, "DeepLearningPredictor", lambda: old)
    with caplog.at_level(logging.ERROR):
        assert get_predictor().info.version == "dl-1.0"
    assert "dl-2.0 can't be loaded" in caplog.text and "Serving dl-1.0 instead" in caplog.text
    assert get_predictor().predict("Spain", "France")["model"]["version"] == "dl-1.0"
    assert model_data_files() == ()


def test_dl_1_also_needs_its_cutoff(tmp_path):
    shutil.copy(ARTIFACTS / "model.npz", tmp_path)
    meta = json.loads((ARTIFACTS / "meta.json").read_text(encoding="utf-8"))
    del meta["training_cutoff"]
    (tmp_path / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    with pytest.raises(RuntimeError, match="training_cutoff"):
        DeepLearningPredictor(artifacts=tmp_path)


# -- predictions ------------------------------------------------------------------------------
def test_the_answer_has_the_same_fields_as_before(wide, old):
    new, before = (p.predict("Spain", "France", neutral=True, match_type="world_cup") for p in (wide, old))
    assert new.keys() == before.keys() and new["factors"].keys() == before["factors"].keys() and new["model"].keys() == before["model"].keys()
    assert new["home_win"] + new["draw"] + new["away_win"] == pytest.approx(1)
    assert 0 <= new["factors"]["ppg_home"] <= 3  # shown on the 3-1-0 scale


def test_ratings_and_points_shown_are_those_of_dl_1(wide, old):
    day = date(2026, 7, 19)
    for team in ("Spain", "Bangladesh", "Brazil", "San Marino"):
        a, b = wide.engine.state(team, day), old.engine.state(team, day)
        assert (a.ppg10, a.ppg5, a.gf10, a.ga10) == pytest.approx((b.ppg10, b.ppg5, b.gf10, b.ga10))
    assert wide.engine.head_to_head("Spain", "France", day) == old.engine.head_to_head("Spain", "France", day)


def test_without_a_date_the_day_is_today(wide, monkeypatch):
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2027, 3, 5, 12, tzinfo=timezone.utc)

    monkeypatch.setattr(dl_predictor, "datetime", Clock)
    assert wide.predict("Spain", "France")["as_of"] == "2027-03-05"
    monkeypatch.setattr(Clock, "now", classmethod(lambda cls, tz=None: datetime(2020, 1, 1, tzinfo=timezone.utc)))
    assert wide.predict("Spain", "France")["as_of"] == "2026-11-18"  # never before the last match of the data


def test_a_what_if_scenario_with_an_elo_change(wide):
    day = date(2026, 11, 1)
    up = what_if(wide, "Spain", "France", True, "friendly", day, Overrides(elo_shift_home=75))
    down = what_if(wide, "Spain", "France", True, "friendly", day, Overrides(elo_shift_home=-75))
    base = wide.predict("Spain", "France", neutral=True, as_of=day)
    assert down["what_if"]["home"] < base["home_win"] < up["what_if"]["home"]
    assert up["base"]["home"] == base["home_win"]
    assert up["changes"][0]["to"] == f"{base['factors']['elo_home'] + 75} (+75, hypothetical)"
    # France at home is the same match as the one with France listed first.
    away = what_if(wide, "Spain", "France", True, "friendly", day, Overrides(venue="away"))["what_if"]
    listed = wide.predict("France", "Spain", as_of=day)
    assert (away["home"], away["away"]) == (listed["away_win"], listed["home_win"])


# -- what the site says -----------------------------------------------------------------------
def test_the_description_and_the_evaluation_come_from_the_json(wide):
    cup = META["test_after_cutoff"]["World Cup 2026"]
    right = [round(cup[k]["accuracy"] * cup["n"]) for k in ("dl-2.0", "Elo only", "today's size, 20 inputs")]
    assert (cup["n"], right) == (104, [71, 68, 69])
    text = wide.info.description
    assert "104 matches it never saw, it had 71 results right (68.3%), against 68 for Elo alone and 69 for a network with 20 inputs" in text
    assert "only a few matches" in text and META["training_cutoff"] in text
    assert "61.4" not in text and "66.3" not in text  # other matches, and not these weights
    metrics = wide.evaluation["metrics"]
    assert metrics["deep_learning"] == {"n": 104, "accuracy": cup["dl-2.0"]["accuracy"], "log_loss": cup["dl-2.0"]["log loss"], "brier": cup["dl-2.0"]["brier"]}
    assert metrics["uniform"]["brier"] == 0.6667


def test_the_104_matches_give_the_result_of_the_json(wide):
    cup = [m for m in wide.engine.matches if m.tournament == "FIFA World Cup" and m.day.isoformat() >= META["training_cutoff"]]
    right = 0
    for m in cup:
        p = wide.predict(m.home, m.away, neutral=m.neutral, as_of=m.day, match_type="world_cup")
        right += int(np.argmax([p["home_win"], p["draw"], p["away_win"]])) == m.outcome
    assert (right, len(cup)) == (71, 104)


def test_the_model_card_of_the_homepage(wide, monkeypatch):
    from app.routers import predictions as router

    class NoDirectory:
        async def national_teams(self):
            return {}

    monkeypatch.setattr(router, "get_predictor", lambda: wide)
    monkeypatch.setattr(router, "get_football_service", lambda: NoDirectory())
    card = TestClient(app).get("/api/v1/predictions/summary").json()
    assert card["model"]["version"] == "dl-2.0"
    evaluation = card["evaluation"]
    assert evaluation["test"] == "2026 FIFA World Cup (104 matches, none used in training)"
    assert (evaluation["training_cutoff"], evaluation["data_last_match"]) == (META["training_cutoff"], META["data_last_match"])
    assert evaluation["dataset_matches"] == len(wide.engine.matches)
    assert evaluation["metrics"]["deep_learning"]["accuracy"] == META["test_after_cutoff"]["World Cup 2026"]["dl-2.0"]["accuracy"]
    assert card["example"]["title"] == "2026 FIFA World Cup final" and card["example"]["flags"] == {}


# -- the server keeps answering ---------------------------------------------------------------
def test_health_answers_while_the_model_is_loading(unloaded, wide):
    loading = threading.Event()
    unloaded.setattr("app.main.MODEL_LOAD_DELAY", 0)
    unloaded.setattr("app.main.get_predictor", lambda: loading.set() or time.sleep(1.5) or wide)
    with TestClient(app) as client:
        assert loading.wait(5)
        started = time.monotonic()
        assert client.get("/health").json() == {"status": "ok"}
        assert time.monotonic() - started < 1


def test_a_model_that_cannot_be_loaded_does_not_stop_the_server(unloaded, caplog):
    def broken():
        raise RuntimeError("no files at all")

    unloaded.setattr("app.main.MODEL_LOAD_DELAY", 0)
    unloaded.setattr("app.main.get_predictor", broken)
    with TestClient(app) as client:
        assert client.get("/health").status_code == 200
        for _ in range(100):
            if "can't be loaded" in caplog.text:
                break
            time.sleep(0.01)
    assert "The prediction model can't be loaded" in caplog.text


# -- the daily files --------------------------------------------------------------------------
@pytest.fixture
def served(tmp_path, monkeypatch, wide):
    """Copies of the three files, served by dl-2.0."""
    for name in ("DATA", "GOALS", "SHOOTOUTS"):
        source = getattr(dl_predictor, name)
        shutil.copy(source, tmp_path / source.name)
        monkeypatch.setattr(dl_predictor, name, tmp_path / source.name)
    monkeypatch.setattr(dl_predictor, "_instance", None)
    monkeypatch.setattr(predictor_module, "_predictor", wide)
    return {n: (tmp_path / n).read_text(encoding="utf-8") for n in ("results.csv", "goalscorers.csv", "shootouts.csv")}, tmp_path


def on_disk(folder):
    assert not list(folder.glob("*.tmp"))
    return {p.name: p.read_text(encoding="utf-8") for p in folder.glob("*.csv")}


def test_all_three_files_are_refreshed(served):
    files, folder = served
    before = get_predictor()
    assert model_data_files() == ("goalscorers.csv", "shootouts.csv")
    new = {"results.csv": files["results.csv"] + NEW_MATCH, "goalscorers.csv": files["goalscorers.csv"] + NEW_GOAL, "shootouts.csv": files["shootouts.csv"] + NEW_SHOOTOUT}
    assert refresh_model_data(new["results.csv"], {n: t for n, t in new.items() if n != "results.csv"}) == ("2026-12-01", [])
    assert get_predictor() is not before and isinstance(get_predictor(), WidePredictor)
    assert on_disk(folder) == new


@pytest.mark.parametrize("name", ["goalscorers.csv", "shootouts.csv"])
@pytest.mark.parametrize("bad", ["header", "too few rows", "a date that isn't one", "an error page"])
def test_one_bad_file_keeps_its_old_copy_and_the_results_are_still_updated(served, name, bad):
    files, folder = served
    other = ({"goalscorers.csv", "shootouts.csv"} - {name}).pop()
    good = {other: files[other] + (NEW_GOAL if other == "goalscorers.csv" else NEW_SHOOTOUT)}
    text = {
        "header": files[name].replace("home_team", "home", 1),
        "too few rows": "\n".join(files[name].splitlines()[:500]) + "\n",
        "a date that isn't one": files[name] + (NEW_GOAL if name == "goalscorers.csv" else NEW_SHOOTOUT).replace("2026-12-01", "someday"),
        "an error page": "<html>Too many requests</html>",
    }[bad]
    assert refresh_model_data(files["results.csv"] + NEW_MATCH, {**good, name: text}) == ("2026-12-01", [name])
    assert on_disk(folder) == {"results.csv": files["results.csv"] + NEW_MATCH, name: files[name], **good}


def test_bad_results_change_nothing_at_all(served):
    files, folder = served
    old = get_predictor()
    extras = {"goalscorers.csv": files["goalscorers.csv"] + NEW_GOAL, "shootouts.csv": files["shootouts.csv"]}
    for bad in (files["results.csv"].replace("home_team", "home", 1), files["results.csv"] + NEW_MATCH.replace("2026-12-01", "someday")):
        with pytest.raises(ValueError):
            refresh_model_data(bad, extras)
        assert get_predictor() is old and on_disk(folder) == files


def test_a_new_predictor_that_gives_no_answers_is_never_served(served, monkeypatch):
    files, folder = served
    old = get_predictor()
    monkeypatch.setattr(WidePredictor, "probabilities", lambda self, *a, **k: np.array([np.nan] * 3))
    with pytest.raises(RuntimeError):
        refresh_model_data(files["results.csv"] + NEW_MATCH, {})
    assert get_predictor() is old and on_disk(folder) == files
