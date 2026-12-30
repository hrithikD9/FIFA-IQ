"""Daily refresh of the model's results dataset: checked, saved atomically, swapped in without retraining."""

import shutil

import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.ml import dl_predictor
from app.services import predictor as predictor_module
from app.services.predictor import get_predictor, refresh_model_data

NEW_MATCH = "2026-12-01,Spain,France,2,1,Friendly,Madrid,Spain,FALSE\n"


@pytest.fixture
def data(tmp_path, monkeypatch):
    """A copy of results.csv served by a fresh predictor; the real file and singletons are restored afterwards."""
    target = tmp_path / "results.csv"
    shutil.copy(dl_predictor.DATA, target)
    monkeypatch.setattr(dl_predictor, "DATA", target)
    monkeypatch.setattr(dl_predictor, "_instance", None)
    monkeypatch.setattr(predictor_module, "_predictor", dl_predictor.DeepLearningPredictor(data=target))
    return target


def test_good_dataset_is_saved_and_swapped_in(data):
    old = get_predictor()
    text = data.read_text(encoding="utf-8") + NEW_MATCH
    assert refresh_model_data(text) == ("2026-12-01", [])
    new = get_predictor()
    assert new is not old and new.engine.last_day.isoformat() == "2026-12-01"
    assert data.read_text(encoding="utf-8") == text
    assert not list(data.parent.glob("*.tmp"))
    # A request that started before the swap keeps a consistent, working model.
    assert old.engine.last_day.isoformat() == "2026-11-17"
    assert old.predict("Spain", "France")["home_win"] > 0


@pytest.mark.parametrize(
    "make_bad",
    [
        lambda text: text.replace("home_team", "home", 1),  # different header
        lambda text: "\n".join(text.splitlines()[:39000]) + "\n",  # too few rows
        lambda text: text + "not-a-date,Spain,France,2,1,Friendly,Madrid,Spain,FALSE\n",  # passes the checks, fails to load
    ],
    ids=["header", "rows", "unparseable"],
)
def test_bad_dataset_is_rejected_and_the_old_model_stays(data, make_bad):
    old, before = get_predictor(), data.read_text(encoding="utf-8")
    with pytest.raises(ValueError):
        refresh_model_data(make_bad(before))
    assert get_predictor() is old
    assert data.read_text(encoding="utf-8") == before
    assert not list(data.parent.glob("*.tmp"))


def test_baseline_model_ignores_refresh(monkeypatch, data):
    monkeypatch.setattr(predictor_module, "_predictor", predictor_module.BaselinePredictor())
    before = data.read_text(encoding="utf-8")
    assert refresh_model_data(before + NEW_MATCH) == (None, [])
    assert data.read_text(encoding="utf-8") == before


def test_endpoints_report_how_current_the_data_is(data, monkeypatch):
    from app.routers import predictions as predictions_router

    class NoDirectory:
        async def national_teams(self):
            return {}

    monkeypatch.setattr(predictions_router, "get_football_service", lambda: NoDirectory())
    app.dependency_overrides[get_current_user] = lambda: {"id": "u1"}
    try:
        client = TestClient(app)
        assert client.get("/api/v1/predictions/model").json()["data_up_to"] == "2026-11-17"
        refresh_model_data(data.read_text(encoding="utf-8") + NEW_MATCH)
        assert client.get("/api/v1/predictions/model").json()["data_up_to"] == "2026-12-01"
        assert client.get("/api/v1/predictions/summary").json()["data_up_to"] == "2026-12-01"
    finally:
        app.dependency_overrides.clear()
