"""Saving predictions: one row per real fixture, and manual saves never overwrite each other."""

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.main import app
from app.routers import predictions as predictions_router
from app.services.providers import ProviderError, ProviderNotFound, ProviderRateLimited
from tests.fake_supabase import FakeSupabase


def fixture(home, away):
    return {"status": "scheduled", "utc_date": "2027-06-01T18:00:00Z", "score": {},
            "home_team": home and {"name": home}, "away_team": away and {"name": away}}  # fmt: skip


class Fixtures:
    """The real fixtures: 101 and 202 are Spain vs France."""

    def __init__(self):
        self.by_id = {101: fixture("Spain", "France"), 202: fixture("Spain", "France")}
        self.error = None

    async def match(self, match_id):
        if self.error:
            raise self.error
        if match_id not in self.by_id:
            raise ProviderNotFound()
        return self.by_id[match_id]


@pytest.fixture
def fixtures():
    return Fixtures()


@pytest.fixture
def db(monkeypatch, fixtures):
    fake = FakeSupabase()
    monkeypatch.setattr(predictions_router, "supabase", fake)
    monkeypatch.setattr(predictions_router, "get_football_service", lambda: fixtures)
    monkeypatch.setattr(predictions_router, "save_limiter", RateLimiter(predictions_router.SAVES_PER_MINUTE, 60))
    sign_in("u1")
    yield fake
    app.dependency_overrides.clear()


def sign_in(user_id):
    app.dependency_overrides[get_current_user] = lambda: {"id": user_id, "app_metadata": {}}


def post(body):
    return TestClient(app).post("/api/v1/predictions/save", json={"home_team": "Spain", "away_team": "France", **body})


def save(body):
    resp = post(body)
    assert resp.status_code == 201, resp.text
    return resp.json()


def history_teams():
    history = TestClient(app).get("/api/v1/predictions/history").json()
    return [(h["home_team"]["name"], h["away_team"]["name"]) for h in history]


# -- other people's predictions --------------------------------------------------------


def test_another_user_cannot_change_the_teams_in_your_history(db):
    save({"external_match_id": 101})
    assert history_teams() == [("Spain", "France")]
    sign_in("u2")
    resp = post({"home_team": "Argentina", "away_team": "England", "external_match_id": 101})
    sign_in("u1")
    assert history_teams() == [("Spain", "France")]
    assert resp.status_code == 422
    assert resp.json()["detail"] == "This fixture is Spain vs France. Open the prediction from the fixture again to save it."
    assert [p["user_id"] for p in db.tables["predictions"]] == ["u1"]  # nothing saved for u2


def test_an_existing_match_row_is_never_changed(db):
    before = {"id": 900, "home_team_id": 7, "away_team_id": 8, "external_match_id": 101,
              "match_date": "2026-01-01T00:00:00+00:00", "status": "finished"}  # fmt: skip
    db.tables["matches"] = [dict(before)]
    assert save({"external_match_id": 101})["match_id"] == 900
    assert db.tables["matches"] == [before]


@pytest.mark.parametrize(
    "body",
    [
        {"home_team": "France", "away_team": "Spain"},  # the other way round
        {"away_team": "Germany"},  # one team right
    ],
)
def test_teams_must_be_the_fixtures_teams_in_order(db, body):
    assert post({**body, "external_match_id": 101}).status_code == 422
    assert not db.tables.get("predictions") and not db.tables.get("matches") and not db.tables.get("teams")


@pytest.mark.parametrize("home, away", [(None, None), ("Spain", None), ("FC Barcelona", "Real Madrid CF")])
def test_a_fixture_without_these_teams_is_refused(db, fixtures, home, away):
    fixtures.by_id[303] = fixture(home, away)
    resp = post({"external_match_id": 303})
    assert resp.status_code == 422 and "None" not in resp.json()["detail"]
    assert not db.tables.get("predictions") and not db.tables.get("matches")


@pytest.mark.parametrize("error, status", [(ProviderNotFound(), 404), (ProviderRateLimited(), 503), (ProviderError(), 502)])
def test_a_fixture_that_cannot_be_checked_is_not_saved(db, fixtures, error, status):
    fixtures.error = error
    resp = post({"external_match_id": 101})
    assert resp.status_code == status and resp.json()["detail"] == error.public_message
    assert not db.tables.get("predictions") and not db.tables.get("matches")


def test_a_manual_prediction_needs_no_fixture(db, fixtures):
    fixtures.error = ProviderError()
    save({"home_team": "Argentina", "away_team": "England"})
    assert db.tables["predictions"][0].get("external_match_id") is None


def test_the_fixtures_own_spelling_is_recognised(db, fixtures, monkeypatch):
    from app.ml.dl_predictor import DeepLearningPredictor

    predictor = DeepLearningPredictor()
    monkeypatch.setattr(predictions_router, "get_predictor", lambda: predictor)
    fixtures.by_id[404] = fixture("Czechia", "Cape Verde Islands")  # football-data's names
    save({"home_team": "Czech Republic", "away_team": "Cape Verde", "external_match_id": 404})
    assert history_teams() == [("Czech Republic", "Cape Verde")]


def test_saving_is_rate_limited_per_user(db, monkeypatch):
    assert predictions_router.save_limiter.limit == 30
    monkeypatch.setattr(predictions_router, "save_limiter", RateLimiter(2, 60))
    save({}), save({})
    resp = post({})
    assert resp.status_code == 429 and resp.json()["detail"] == "Too many saves at once. Try again in a minute."
    assert len(db.tables["predictions"]) == 2
    sign_in("u2")
    save({})  # someone else isn't affected


# -- the kick-off time is the fixture's, never the browser's -------------------------------
FINAL = {"home_team": "Spain", "away_team": "Argentina", "neutral": True, "match_type": "world_cup", "external_match_id": 505}


@pytest.fixture(scope="module")
def predictor():
    from app.ml.dl_predictor import DeepLearningPredictor

    return DeepLearningPredictor()


@pytest.fixture
def model(fixtures, predictor, monkeypatch):
    """The real model, and the 2026 final: played on 19 July, and its result is in the model's data."""
    monkeypatch.setattr(predictions_router, "get_predictor", lambda: predictor)
    fixtures.by_id[505] = {**fixture("Spain", "Argentina"), "status": "finished", "utc_date": "2026-07-19T19:00:00Z",
                           "score": {"home": 1, "away": 0, "winner": "home"}}  # fmt: skip

    def expected(as_of):
        p = predictor.predict("Spain", "Argentina", neutral=True, match_type="world_cup", as_of=as_of)
        return [p["home_win"], p["draw"], p["away_win"]]

    return expected


def saved(db):
    (row,) = db.tables["predictions"]
    return [row["win_prob_home"], row["draw_prob"], row["win_prob_away"]]


@pytest.mark.parametrize("sent", [{}, {"kickoff_utc": None}, {"kickoff_utc": "2030-01-01T00:00:00Z"}, {"kickoff_utc": "2026-08-30T00:00:00Z"},
                                  {"kickoff_utc": "2010-01-01T00:00:00Z"}])  # fmt: skip
@pytest.mark.parametrize("status", ["finished", "live", "scheduled"])  # scheduled: the free data is late
def test_after_kick_off_the_model_only_gets_data_from_before_the_match(db, fixtures, model, sent, status):
    assert model("2026-07-19") != model(None)  # the result would change the prediction
    fixtures.by_id[505]["status"] = status
    save({**FINAL, **sent})
    assert saved(db) == model("2026-07-19")


def test_saving_again_after_kick_off_still_uses_data_from_before_it(db, model):
    save(FINAL)
    save({**FINAL, "kickoff_utc": "2030-01-01T00:00:00Z"})
    assert saved(db) == model("2026-07-19")


def test_before_kick_off_the_latest_data_is_used_whatever_the_browser_says(db, fixtures, model):
    fixtures.by_id[505] = fixture("Spain", "Argentina")  # to be played
    save({**FINAL, "kickoff_utc": "2010-01-01T00:00:00Z"})
    assert saved(db) == model(None)


@pytest.mark.parametrize("sent, as_of", [(None, None), ("2026-07-19T19:00:00Z", "2026-07-19")])
def test_a_manual_prediction_keeps_its_own_time(db, model, sent, as_of):
    save({**FINAL, "external_match_id": None, "kickoff_utc": sent})
    assert saved(db) == model(as_of)


# -- a prediction saved before kick-off can't be replaced after it ----------------------------
KEPT = "This match has kicked off, so the prediction you saved before kick-off can't be changed. It's still on your dashboard."


def hours(n):
    return (datetime.now(timezone.utc) + timedelta(hours=n)).isoformat()


def match_now(fixtures, status, kick_off):
    fixtures.by_id[101] = {**fixture("Spain", "France"), "status": status, "utc_date": hours(kick_off).replace("+00:00", "Z")}


def saved_at(db, when, user_id="u1"):
    """A prediction this user first saved at `when`, unlike anything the model would give."""
    row = {"id": 700, "user_id": user_id, "match_id": 900, "external_match_id": 101, "created_at": when, "model_version": "old",
           "win_prob_home": 0.2, "draw_prob": 0.3, "win_prob_away": 0.5, "underdog_insight": "The old one."}  # fmt: skip
    db.tables["predictions"] = [dict(row)]
    return row


# "scheduled" an hour after kick-off: the free data is late. "live" an hour before: it started early.
@pytest.mark.parametrize("status, kick_off", [("live", -1), ("halftime", -1), ("suspended", -1), ("finished", -30), ("scheduled", -1),
                                              ("live", 1)])  # fmt: skip
@pytest.mark.parametrize("sent", [{}, {"kickoff_utc": "2030-01-01T00:00:00Z"}])
def test_after_kick_off_a_prediction_saved_before_it_is_kept(db, fixtures, status, kick_off, sent):
    match_now(fixtures, status, kick_off)
    row = saved_at(db, hours(-48))
    resp = post({"external_match_id": 101, "neutral": True, **sent})
    assert resp.status_code == 409 and resp.json()["detail"] == KEPT
    assert db.tables["predictions"] == [row]
    assert not db.tables.get("teams") and not db.tables.get("matches")  # nothing else written either


@pytest.mark.parametrize("sent", [{}, {"kickoff_utc": "2010-01-01T00:00:00Z"}])
def test_before_kick_off_it_can_still_be_replaced(db, fixtures, sent):
    match_now(fixtures, "scheduled", 1)
    saved_at(db, hours(-48))
    save({"external_match_id": 101, **sent})
    (row,) = db.tables["predictions"]
    assert row["id"] == 700 and row["win_prob_home"] != 0.2


@pytest.mark.parametrize("status", ["live", "finished", "scheduled"])
def test_a_first_save_after_kick_off_is_allowed_and_can_be_replaced(db, fixtures, status):
    match_now(fixtures, status, -3)
    save({"external_match_id": 101})
    db.tables["predictions"][0].update(created_at=hours(-1), win_prob_home=0.2)
    save({"external_match_id": 101})
    (row,) = db.tables["predictions"]
    assert row["win_prob_home"] != 0.2


def test_a_match_moved_to_a_later_date_is_open_until_the_new_kick_off(db, fixtures):
    saved_at(db, hours(-72))
    match_now(fixtures, "scheduled", -48)
    assert post({"external_match_id": 101}).status_code == 409
    match_now(fixtures, "postponed", -48)  # not played yet; the provider still has the old date
    save({"external_match_id": 101})
    row = saved_at(db, hours(-24))  # after the old kick-off, before the new one
    match_now(fixtures, "scheduled", 24)
    save({"external_match_id": 101})
    assert db.tables["predictions"] != [row]
    row = saved_at(db, hours(-24))
    match_now(fixtures, "live", -1)
    assert post({"external_match_id": 101}).status_code == 409
    assert db.tables["predictions"] == [row]


def test_a_cancelled_match_never_kicked_off(db, fixtures):
    saved_at(db, hours(-72))
    match_now(fixtures, "cancelled", -48)
    save({"external_match_id": 101})


def test_someone_elses_earlier_prediction_does_not_block_yours(db, fixtures):
    match_now(fixtures, "live", -1)
    row = saved_at(db, hours(-48), user_id="u2")
    save({"external_match_id": 101})
    assert row in db.tables["predictions"] and len(db.tables["predictions"]) == 2


def test_manual_predictions_are_never_refused(db):
    save({"kickoff_utc": "2010-01-01T00:00:00Z"})
    db.tables["predictions"][0]["created_at"] = "2009-01-01T00:00:00+00:00"
    save({"kickoff_utc": "2010-01-01T00:00:00Z"})
    assert len(db.tables["predictions"]) == 2


# -- one row per fixture ---------------------------------------------------------------


def test_two_fixtures_of_the_same_pairing_keep_two_rows(db):
    save({"external_match_id": 101})
    save({"external_match_id": 202})
    rows = db.tables["predictions"]
    assert sorted(r["external_match_id"] for r in rows) == [101, 202]
    assert len({r["match_id"] for r in rows}) == 2
    assert sorted(m["external_match_id"] for m in db.tables["matches"]) == [101, 202]


def test_resaving_the_same_fixture_updates_one_row(db):
    save({"external_match_id": 101})
    save({"external_match_id": 101, "neutral": True})
    assert len(db.tables["predictions"]) == 1
    assert len(db.tables["matches"]) == 1


def test_manual_saves_never_overwrite_each_other(db):
    save({})
    save({"neutral": True})
    assert len(db.tables["predictions"]) == 2
    assert len(db.tables["matches"]) == 2


def test_legacy_row_for_the_fixture_is_updated_not_duplicated(db):
    # Saved before the fix: linked to the fixture through a shared per-pairing match row.
    db.tables["matches"] = [{"id": 900, "home_team_id": 1, "away_team_id": 2}]
    db.tables["predictions"] = [
        {"id": 901, "user_id": "u1", "match_id": 900, "external_match_id": 101,
         "win_prob_home": 0.2, "draw_prob": 0.3, "win_prob_away": 0.5}
    ]  # fmt: skip
    save({"external_match_id": 101})
    rows = db.tables["predictions"]
    assert len(rows) == 1 and rows[0]["id"] == 901 and rows[0]["win_prob_home"] != 0.2


def test_history_returns_every_saved_prediction(db):
    save({"external_match_id": 101})
    save({"external_match_id": 202})
    save({})
    history = TestClient(app).get("/api/v1/predictions/history").json()
    assert len(history) == 3
    assert all(h["home_team"]["name"] == "Spain" for h in history)


def test_a_saved_prediction_keeps_its_numbers_and_its_version_when_the_model_changes(db, monkeypatch):
    db.tables["predictions"] = [
        {"id": 1, "user_id": "u1", "match_id": None, "external_match_id": None, "win_prob_home": 0.61, "draw_prob": 0.2, "win_prob_away": 0.19,
         "underdog_insight": "As it was.", "model_version": "dl-1.0", "created_at": "2026-12-01T00:00:00+00:00"},
    ]  # fmt: skip
    monkeypatch.setattr(predictions_router, "get_predictor", lambda: pytest.fail("a saved prediction was calculated again"))
    (row,) = TestClient(app).get("/api/v1/predictions/history").json()
    assert (row["win_prob_home"], row["draw_prob"], row["win_prob_away"], row["model_version"]) == (0.61, 0.2, 0.19, "dl-1.0")
