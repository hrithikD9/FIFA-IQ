"""Tests against the real trained model and the real dataset."""

import json
import shutil
from datetime import date

import pytest

from app.ml.dl_predictor import ARTIFACTS, DATA, DeepLearningPredictor, artifacts_available
from app.ml.features import FEATURE_NAMES, FeatureEngine, Match, goal_multiplier, match_type
from app.services.predictor import UnsupportedTeamError

pytestmark = pytest.mark.skipif(not artifacts_available(), reason="trained model artifacts missing")


@pytest.fixture(scope="module")
def dl():
    return DeepLearningPredictor(DATA, ARTIFACTS)


def test_probabilities_are_valid(dl):
    r = dl.predict("Spain", "Argentina", neutral=True, match_type="world_cup")
    assert r["home_win"] + r["draw"] + r["away_win"] == pytest.approx(1, abs=1e-4)
    assert all(0 < r[k] < 1 for k in ("home_win", "draw", "away_win"))
    assert r["model"]["kind"] == "deep-learning" and r["factors"]["elo_home"] > 0


def test_neutral_venue_is_symmetric_enough(dl):
    a = dl.predict("France", "England", neutral=True, match_type="world_cup", as_of="2026-07-18")
    b = dl.predict("England", "France", neutral=True, match_type="world_cup", as_of="2026-07-18")
    # Mirrored training: swapping sides at a neutral venue swaps the win chances.
    assert a["home_win"] == pytest.approx(b["away_win"], abs=0.03)


def test_home_advantage_helps_the_home_side(dl):
    neutral = dl.predict("Brazil", "Germany", neutral=True)
    home = dl.predict("Brazil", "Germany", neutral=False)
    assert home["home_win"] > neutral["home_win"]


def test_mismatch_is_confident(dl):
    r = dl.predict("Spain", "San Marino", match_type="qualifier")
    assert r["home_win"] > 0.9


def test_aliases_and_unknown_teams(dl):
    r = dl.predict("Czechia", "Cape Verde Islands", neutral=True)
    assert (r["home_team"], r["away_team"]) == ("Czech Republic", "Cape Verde")
    with pytest.raises(UnsupportedTeamError):
        dl.predict("Spain", "Atlantis")


def test_as_of_uses_only_earlier_matches(dl):
    # Before the 2026 final, Spain's rating must not include the final itself.
    before = dl.engine.state("Spain", date(2026, 7, 19)).elo
    after = dl.engine.state("Spain", date(2026, 7, 20)).elo
    assert before != after


def test_supported_teams_are_recent(dl):
    teams = dl.supported_teams()
    assert "Spain" in teams and len(teams) > 200


def test_match_type_and_goal_multiplier():
    assert match_type("FIFA World Cup") == "world_cup"
    assert match_type("FIFA World Cup qualification") == "qualifier"
    assert match_type("UEFA Euro") == "tournament"
    assert match_type("Friendly") == "friendly"
    assert [goal_multiplier(g) for g in (0, 1, 2, 3)] == [1.0, 1.0, 1.5, 1.75]


def test_feature_engine_never_uses_the_match_itself():
    m = [
        Match(date(2020, 1, 1), "A", "B", 5, 0, "Friendly", False),
        Match(date(2020, 2, 1), "A", "B", 0, 3, "Friendly", False),
    ]
    engine = FeatureEngine(m)
    f = dict(zip(FEATURE_NAMES, engine.features("A", "B", False, "friendly", date(2020, 1, 1))))
    assert f["elo_home"] == f["elo_away"] == 1500  # nothing before the first match
    f2 = dict(zip(FEATURE_NAMES, engine.features("A", "B", False, "friendly", date(2020, 2, 1))))
    assert f2["elo_home"] > 1500 and f2["h2h_balance"] == 1.0  # only the January win counts


def test_fixture_context_avoids_utc_date_leak(dl):
    # The final kicked off 19:00 local on 19 July 2026 (23:00 UTC same day); a late
    # kick-off that is "tomorrow" in UTC must still resolve to the local match day.
    day, neutral, reversed_ = dl.fixture_context("Spain", "Argentina", "2026-07-20T02:00:00Z")
    assert day == date(2026, 7, 19) and neutral is True and reversed_ is False
    # Unknown fixture: fall back to the day before the UTC date.
    day, _, _ = dl.fixture_context("Spain", "Argentina", "2030-01-02T20:00:00Z")
    assert day == date(2030, 1, 1)


def test_fixture_context_detects_host_listed_second(dl):
    # football-data lists "Switzerland v Canada"; Canada actually hosted (not neutral).
    day, neutral, reversed_ = dl.fixture_context("Switzerland", "Canada", "2026-06-24T19:00:00Z")
    assert neutral is False and reversed_ is True


def test_played_fixture_uses_pre_match_data(monkeypatch):
    """compute with a past kick-off must not see the match's own result."""
    from fastapi.testclient import TestClient

    from app.core.security import get_current_user
    from app.main import app
    from app.routers import predictions as router

    dl = DeepLearningPredictor(DATA, ARTIFACTS)
    monkeypatch.setattr(router, "get_predictor", lambda: dl)
    app.dependency_overrides[get_current_user] = lambda: {"id": "u1", "app_metadata": {}}
    try:
        client = TestClient(app)
        body = {"home_team": "Spain", "away_team": "Argentina", "neutral": True, "match_type": "world_cup"}
        past = client.post("/api/v1/predictions/compute", json={**body, "kickoff_utc": "2026-07-19T19:00:00Z"}).json()
        now = client.post("/api/v1/predictions/compute", json=body).json()
    finally:
        app.dependency_overrides.clear()
    assert past["as_of"] == "2026-07-19"
    assert past["factors"]["elo_home"] < now["factors"]["elo_home"]  # Spain's final win not yet counted


def test_public_summary_and_history(monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import app
    from app.routers import predictions as router

    class Directory:  # no network in tests
        async def national_teams(self):
            return {"spain": {"crest": "https://c/760.svg"}}

    dl = DeepLearningPredictor(DATA, ARTIFACTS)
    monkeypatch.setattr(router, "get_predictor", lambda: dl)
    monkeypatch.setattr(router, "get_football_service", lambda: Directory())
    client = TestClient(app)  # no sign-in

    summary = client.get("/api/v1/predictions/summary").json()
    assert summary["model"]["kind"] == "deep-learning"
    assert summary["example"]["home_team"] == "Spain" and summary["example"]["result"] == {"home": 1, "away": 0}
    assert summary["evaluation"]["metrics"]["deep_learning"]["n"] == 104
    assert summary["example"]["flags"] == {"Spain": "https://c/760.svg"}

    wc = client.get("/api/v1/history/world-cups").json()
    years = {t["year"]: t for t in wc["tournaments"]}
    assert len(years) == 23 and years[1970]["hosts"] == ["Mexico"] and years[1970]["goals"] == 95
    assert years[2010]["hosts"] == ["South Africa"] and years[2010]["champion"] == "Spain"
    assert set(years[2026]["hosts"]) == {"United States", "Mexico", "Canada"}
    assert years[1950]["final"] is None and years[2022]["final"]["on_penalties"] is True
    assert wc["totals"]["most_titles"][0] == {"team": "Brazil", "titles": 5}


@pytest.fixture
def summary_with(monkeypatch):
    """GET /summary with this predictor serving, without the network."""
    from fastapi.testclient import TestClient

    from app.main import app
    from app.routers import predictions as router
    from app.services import league

    class Directory:
        async def national_teams(self):
            return {}

    def get(predictor):
        for module in (router, league):
            monkeypatch.setattr(module, "get_predictor", lambda: predictor)
        monkeypatch.setattr(router, "get_football_service", lambda: Directory())
        resp = TestClient(app).get("/api/v1/predictions/summary")
        assert resp.status_code == 200
        return resp.json()

    return get


def test_summary_has_a_finished_match_with_the_league_s_pick_and_points(dl, summary_with):
    from app.services.grading import split_percents

    summary = summary_with(dl)
    match = summary["finished_example"]
    p = match.pop("prediction")
    assert split_percents(p["home"], p["draw"], p["away"]) == (24, 26, 50)
    assert match == {
        "title": "World Cup semi-final",
        "date": "2026-07-15",
        "home_team": "England",
        "away_team": "Argentina",
        "pick": "away",
        "pick_score": {"home": 0, "away": 1},
        "result": {"home": 1, "away": 2},
        "points": 1,
        "exact_points": 3,
    }
    # The older example is as it was.
    example = summary["example"]
    assert set(example) == {"title", "date", "home_team", "away_team", "prediction", "result", "factors", "flags"}
    assert (example["title"], example["date"], example["home_team"], example["away_team"]) == (
        "2026 FIFA World Cup final", "2026-07-19", "Spain", "Argentina")
    assert split_percents(*example["prediction"].values()) == (37, 29, 34) and example["result"] == {"home": 1, "away": 0}


def test_finished_match_uses_only_earlier_matches(monkeypatch):
    import csv

    from app.services import league

    dl = DeepLearningPredictor(DATA, ARTIFACTS)  # its own: the example is remembered per predictor
    seen = {}
    predict, likely_score = dl.predict, league.likely_score

    def spy_predict(*args, **kwargs):
        seen["as_of"] = kwargs["as_of"]
        return predict(*args, **kwargs)

    def spy_score(outcome, expected, history):
        seen["history"] = history
        return likely_score(outcome, expected, history)

    monkeypatch.setattr(dl, "predict", spy_predict)
    monkeypatch.setattr(league, "likely_score", spy_score)
    monkeypatch.setattr(league, "get_predictor", lambda: dl)
    first = league.finished_example()
    with open(DATA, newline="", encoding="utf-8") as fh:
        played = [r for r in csv.DictReader(fh) if r["home_score"].isdigit() and r["away_score"].isdigit()]
    earlier = [(int(r["home_score"]), int(r["away_score"])) for r in played if "2000" <= r["date"] <= "2026-07-14"]
    assert seen["as_of"] == date(2026, 7, 15)  # the features of a day never include that day: see the engine's tests
    assert sorted((h, a) for _, h, a in seen["history"]) == sorted(earlier)
    # Worked out once per dataset, and the League's own picks still use every match.
    seen.clear()
    assert league.finished_example() == first and not seen
    fixture = {"id": 1, "utc_date": "2027-06-01T19:00:00Z", "is_international": True, "competition": {"code": "WC"},
               "home_team": {"name": "England"}, "away_team": {"name": "Argentina"}}
    league.model_pick(fixture)
    assert seen["as_of"] is None and len(seen["history"]) == sum(r["date"] >= "2000" for r in played)


def test_summary_leaves_the_finished_match_out_when_it_cannot_be_shown(tmp_path, summary_with):
    from app.services.predictor import BaselinePredictor

    data = tmp_path / "results.csv"
    lines = DATA.read_text(encoding="utf-8").splitlines(keepends=True)
    data.write_text("".join(x for x in lines if not x.startswith("2026-07-15,England,Argentina,")), encoding="utf-8")
    summary = summary_with(DeepLearningPredictor(data, ARTIFACTS))
    assert "finished_example" not in summary and summary["example"]["home_team"] == "Spain"
    assert set(summary_with(BaselinePredictor())) == {"model", "teams", "data_up_to"}


def test_model_card_compares_honestly_with_the_elo_baseline():
    from app.ml.dl_predictor import DeepLearningPredictor

    text = DeepLearningPredictor().info.description
    assert (
        "Matches a strong Elo baseline on the 2026 World Cup (66.3% vs 64.4% accuracy over 104 matches, "
        "a difference of about two matches), with better Brier score (0.488 vs 0.501) and good calibration."
    ) in text


def test_committed_artifacts_use_the_code_s_features():
    """The served weights were trained on FEATURE_NAMES, in this order."""
    meta = json.loads((ARTIFACTS / "meta.json").read_text())
    assert meta["features"] == list(FEATURE_NAMES)


@pytest.mark.parametrize(
    "features",
    [list(reversed(FEATURE_NAMES)), list(FEATURE_NAMES)[:-1], [*FEATURE_NAMES, "extra"], None],
)
def test_model_refuses_to_load_with_other_features(tmp_path, features):
    meta = json.loads((ARTIFACTS / "meta.json").read_text())
    if features is None:
        meta.pop("features")
    else:
        meta["features"] = features
    (tmp_path / "meta.json").write_text(json.dumps(meta))
    shutil.copy(ARTIFACTS / "model.npz", tmp_path / "model.npz")
    with pytest.raises(RuntimeError, match="meta.json features differ from FEATURE_NAMES"):
        DeepLearningPredictor(artifacts=tmp_path)
