"""What-if scenarios: the real model with only the requested inputs changed, never saved."""

from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.main import app
from app.ml.dl_predictor import ARTIFACTS, DATA, DeepLearningPredictor, artifacts_available
from app.ml.features import FEATURE_NAMES
from app.ml.what_if import FORM, Overrides, WhatIfError, feature_vector, what_if
from app.routers import predictions as router
from app.services.predictor import BaselinePredictor

pytestmark = pytest.mark.skipif(not artifacts_available(), reason="trained model artifacts missing")

DAY = date(2026, 11, 1)


@pytest.fixture(scope="module")
def dl():
    return DeepLearningPredictor(DATA, ARTIFACTS)


def changed(before, after):
    return {FEATURE_NAMES[i] for i, (x, y) in enumerate(zip(before, after)) if x != pytest.approx(y, abs=1e-9)}


# -- each override changes only its own inputs ---------------------------------------


def test_elo_shift_changes_only_that_sides_rating_and_the_gap(dl):
    base = dl.engine.features("Spain", "Brazil", False, "friendly", DAY)
    x = feature_vector(dl.engine, "Spain", "Brazil", False, "friendly", DAY, {"Spain": 50}, {})
    assert changed(base, x) == {"elo_home", "elo_diff_adj"}
    assert x[0] - base[0] == 50 and x[2] - base[2] == pytest.approx(50 / 400)
    y = feature_vector(dl.engine, "Spain", "Brazil", False, "friendly", DAY, {"Brazil": -75}, {})
    assert changed(base, y) == {"elo_away", "elo_diff_adj"}


def test_form_from_a_date_changes_only_form_inputs(dl):
    base = dl.engine.features("Spain", "Brazil", False, "friendly", DAY)
    when = date(2010, 6, 1)
    x = feature_vector(dl.engine, "Spain", "Brazil", False, "friendly", DAY, {}, {"Spain": when, "Brazil": when})
    assert changed(base, x) <= {FEATURE_NAMES[i] for i in FORM["home"] + FORM["away"]}
    assert changed(base, x)  # the 2010 form really differs
    spain = dl.engine.state("Spain", when)
    assert [x[i] for i in FORM["home"]] == [spain.ppg10, spain.gf10, spain.ga10, spain.ppg5]


def test_one_sides_form_a_year_earlier_leaves_the_other_side_alone(dl):
    base = dl.engine.features("Spain", "Brazil", False, "friendly", DAY)
    x = feature_vector(dl.engine, "Spain", "Brazil", False, "friendly", DAY, {}, {"Brazil": date(2025, 11, 1)})
    assert changed(base, x) and changed(base, x) <= {FEATURE_NAMES[i] for i in FORM["away"]}


def test_venue_and_match_type_change_only_their_inputs(dl):
    base = dl.engine.features("Spain", "Brazil", False, "friendly", DAY)
    neutral = feature_vector(dl.engine, "Spain", "Brazil", True, "friendly", DAY, {}, {})
    assert changed(base, neutral) == {"neutral", "elo_diff_adj"}
    world_cup = feature_vector(dl.engine, "Spain", "Brazil", False, "world_cup", DAY, {}, {})
    assert changed(base, world_cup) == {"type_world_cup"}


# -- the real model -----------------------------------------------------------------


def test_venue_and_type_scenarios_match_the_models_own_predictions(dl):
    neutral = what_if(dl, "Spain", "Brazil", False, "friendly", DAY, Overrides(venue="neutral"))
    real = dl.predict("Spain", "Brazil", neutral=True, as_of=DAY)
    assert neutral["what_if"] == {"home": real["home_win"], "draw": real["draw"], "away": real["away_win"]}

    away = what_if(dl, "Spain", "Brazil", False, "friendly", DAY, Overrides(venue="away"))
    flipped = dl.predict("Brazil", "Spain", neutral=False, as_of=DAY)
    assert away["what_if"]["home"] == pytest.approx(flipped["away_win"], abs=1e-4)
    assert away["what_if"]["away"] == pytest.approx(flipped["home_win"], abs=1e-4)

    cup = what_if(dl, "Spain", "Brazil", False, "friendly", DAY, Overrides(match_type="world_cup"))
    real = dl.predict("Spain", "Brazil", match_type="world_cup", as_of=DAY)
    assert cup["what_if"]["home"] == real["home_win"]
    assert cup["base"]["home"] == dl.predict("Spain", "Brazil", as_of=DAY)["home_win"]


def test_neutral_venue_stays_symmetric_with_overrides(dl):
    a = what_if(dl, "Spain", "Brazil", True, "world_cup", DAY, Overrides(elo_shift_home=50, form_year_earlier="away"))
    b = what_if(dl, "Brazil", "Spain", True, "world_cup", DAY, Overrides(elo_shift_away=50, form_year_earlier="home"))
    assert a["what_if"]["home"] == pytest.approx(b["what_if"]["away"], abs=1e-4)
    assert a["what_if"]["draw"] == pytest.approx(b["what_if"]["draw"], abs=1e-4)


def test_a_rating_boost_helps_that_side(dl):
    r = what_if(dl, "Spain", "Brazil", False, "friendly", DAY, Overrides(elo_shift_away=100))
    assert r["what_if"]["away"] > r["base"]["away"]
    assert sum(r["what_if"].values()) == pytest.approx(1, abs=1e-4)
    assert r["hypothetical"] is True
    assert r["changes"] == [
        {"field": "elo_shift_away", "label": "Brazil Elo", "from": str(r["changes"][0]["from"]),
         "to": f"{int(r['changes'][0]['from']) + 100} (+100, hypothetical)"},
    ]  # fmt: skip


def test_explanation_is_one_sentence_about_what_changed(dl):
    form = what_if(dl, "Spain", "Brazil", False, "friendly", DAY, Overrides(form_date=date(2010, 6, 1)))
    assert form["explanation"] == "Spain also lead on form (3.0 vs 2.5 points per game)."  # one sentence
    rating = what_if(dl, "Spain", "Brazil", False, "friendly", DAY, Overrides(elo_shift_home=-100))
    assert "Elo" in rating["explanation"] and ". " not in rating["explanation"]


def test_model_level_validation(dl):
    with pytest.raises(WhatIfError, match="steps of 25"):
        what_if(dl, "Spain", "Brazil", False, "friendly", DAY, Overrides(elo_shift_home=30))
    with pytest.raises(WhatIfError, match="Form dates go from"):
        what_if(dl, "Spain", "Brazil", False, "friendly", DAY, Overrides(form_date=date(2099, 1, 1)))
    with pytest.raises(WhatIfError, match="no matches before"):
        what_if(dl, "Spain", "Kosovo", False, "friendly", DAY, Overrides(form_date=date(1990, 1, 1)))
    with pytest.raises(WhatIfError, match="Change at least one input"):
        what_if(dl, "Spain", "Brazil", False, "friendly", DAY, Overrides(venue="home"))


# -- the endpoint -------------------------------------------------------------------


class NoDatabase:
    def __getattr__(self, name):
        raise AssertionError(f"what-if touched the database ({name})")


@pytest.fixture
def client(dl, monkeypatch):
    monkeypatch.setattr(router, "get_predictor", lambda: dl)
    monkeypatch.setattr(router, "supabase", NoDatabase())
    monkeypatch.setattr(router, "what_if_limiter", RateLimiter(router.WHAT_IF_PER_MINUTE, 60))
    app.dependency_overrides[get_current_user] = lambda: {"id": "fan"}
    yield TestClient(app)
    app.dependency_overrides.clear()


def body(**overrides):
    return {"home_team": "Spain", "away_team": "Brazil", "neutral": False, "match_type": "friendly", "overrides": overrides}


def test_endpoint_returns_base_and_scenario_without_saving(client):
    resp = client.post("/api/v1/predictions/what-if", json=body(venue="neutral", elo_shift_home=25))
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["hypothetical"] is True and set(data) >= {"base", "what_if", "changes", "explanation"}
    assert [c["field"] for c in data["changes"]] == ["venue", "elo_shift_home"]


@pytest.mark.parametrize(
    "overrides",
    [
        {"elo_shift_home": 30},
        {"elo_shift_away": -125},
        {"form_date": "2010-06-01", "form_year_earlier": "home"},
        {"form_date": "2099-01-01"},
        {"venue": "moon"},
        {"match_type": "derby"},
        {"form_year_earlier": "both"},
        {"surprise": 1},
        {},
    ],
)
def test_endpoint_rejects_bad_overrides(client, overrides):
    assert client.post("/api/v1/predictions/what-if", json=body(**overrides)).status_code == 422


def test_endpoint_rejects_extra_top_level_fields_and_the_same_team(client):
    assert client.post("/api/v1/predictions/what-if", json={**body(venue="neutral"), "save": True}).status_code == 422
    same = {**body(venue="neutral"), "away_team": "spain"}
    assert client.post("/api/v1/predictions/what-if", json=same).status_code == 422


def test_endpoint_is_rate_limited_per_user(client, monkeypatch):
    monkeypatch.setattr(router, "what_if_limiter", RateLimiter(2, 60))
    codes = [client.post("/api/v1/predictions/what-if", json=body(venue="neutral")).status_code for _ in range(3)]
    assert codes == [200, 200, 429]
    app.dependency_overrides[get_current_user] = lambda: {"id": "someone-else"}
    assert client.post("/api/v1/predictions/what-if", json=body(venue="neutral")).status_code == 200


def test_endpoint_needs_the_deep_learning_model(client, monkeypatch):
    monkeypatch.setattr(router, "get_predictor", lambda: BaselinePredictor())
    resp = client.post("/api/v1/predictions/what-if", json=body(venue="neutral"))
    assert resp.status_code == 409


def test_model_info_gives_the_dataset_range(client, monkeypatch):
    async def no_directory():
        return {}

    monkeypatch.setattr(router, "get_football_service", lambda: type("S", (), {"national_teams": staticmethod(no_directory)})())
    data = client.get("/api/v1/predictions/model").json()
    assert data["data_from"] < data["data_up_to"]
