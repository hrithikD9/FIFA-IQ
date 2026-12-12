"""scripts/demo_snapshot.py: it writes only to a separate demo project, and its
sample picks are made before kick-off and graded like real ones."""

import os
from datetime import date, datetime, timedelta, timezone

import pytest

from app.ml.club_elo import ClubElo, ClubMatch
from app.services import league
from scripts import demo_snapshot
from tests.test_league import BARCA, LALIGA, fixture

DEMO = {
    "DEMO_MODE": "1",
    "DEMO_SUPABASE_URL": "https://demo.supabase.co/",
    "DEMO_SUPABASE_SERVICE_ROLE_KEY": "demo-key",
    "SUPABASE_URL": "https://real.supabase.co",
}
NOW = datetime(2026, 12, 12, 12, tzinfo=timezone.utc)


def test_guard_accepts_a_separate_demo_project():
    assert demo_snapshot.check_demo_target(DEMO) == "https://demo.supabase.co"


@pytest.mark.parametrize(
    "change, reason",
    [
        ({"DEMO_MODE": "0"}, "DEMO_MODE=1"),
        ({"DEMO_MODE": ""}, "DEMO_MODE=1"),
        ({"DEMO_SUPABASE_URL": ""}, "DEMO_SUPABASE_URL"),
        ({"DEMO_SUPABASE_SERVICE_ROLE_KEY": ""}, "DEMO_SUPABASE_SERVICE_ROLE_KEY"),
        ({"DEMO_SUPABASE_URL": "https://real.supabase.co/"}, "normal SUPABASE_URL"),
    ],
)
def test_guard_refuses_anything_else(change, reason):
    with pytest.raises(SystemExit, match=reason):
        demo_snapshot.check_demo_target({**DEMO, **change})


def test_main_refuses_before_connecting(monkeypatch):
    monkeypatch.setattr(demo_snapshot, "load_dotenv", lambda: None)
    monkeypatch.delenv("DEMO_MODE", raising=False)
    with pytest.raises(SystemExit, match="DEMO_MODE=1"):
        demo_snapshot.main(["--clean-demo-league"])


def test_live_providers_puts_demo_mode_back(monkeypatch):
    monkeypatch.setenv("DEMO_MODE", "1")
    with pytest.raises(RuntimeError), demo_snapshot.live_providers():
        assert os.environ["DEMO_MODE"] == "0"
        raise RuntimeError
    assert os.environ["DEMO_MODE"] == "1"


def test_only_labelled_demo_users_are_demo_users():
    fan = demo_snapshot.demo_fan(3)
    assert fan["user_metadata"]["full_name"] == "Demo fan 3"
    assert demo_snapshot.is_demo_user({"email": fan["email"], "app_metadata": {"demo": True}})
    assert not demo_snapshot.is_demo_user({"email": "fan@example.com", "app_metadata": {"demo": True}})
    assert not demo_snapshot.is_demo_user({"email": fan["email"], "app_metadata": {}})


def test_seeded_picks_are_made_before_kick_off_and_graded():
    played = [fixture(10 + i, NOW - timedelta(days=3, hours=i), "finished", score={"home": 2, "away": 1, "winner": "home"}) for i in range(6)]
    model = {m["id"]: {**league._fixture_columns(m), "model": league.CLUB_MODEL, "win_prob_home": 0.5, "draw_prob": 0.3,
                       "win_prob_away": 0.2, "pick": "home", "home_goals": 2, "away_goals": 1, "explanation": "x"}
             for m in played}  # fmt: skip
    model_out, fan_out = demo_snapshot.seed_rows(played, model, ["fan-a", "fan-b"], NOW)

    assert len(model_out) == 6 and all(r["points"] == 3 for r in model_out)
    assert fan_out and {r["user_id"] for r in fan_out} == {"fan-a", "fan-b"}
    for row in model_out + fan_out:
        assert datetime.fromisoformat(row["created_at"]) < datetime.fromisoformat(row["kickoff"])
        assert (row["result_home"], row["result_away"]) == (2, 1)
        expected = league.points(row["pick"], row["home_goals"], row["away_goals"], played[0])
        assert row["points"] == expected and row["graded_at"] == NOW.isoformat()
    assert demo_snapshot.seed_rows(played, model, ["fan-a", "fan-b"], NOW) == (model_out, fan_out)  # reproducible


def test_model_pick_can_use_ratings_from_before_a_round(monkeypatch):
    monkeypatch.setitem(league._club, "elo", None)
    match = fixture(20, NOW - timedelta(days=2), "finished", score={"home": 0, "away": 3, "winner": "away"})
    before = ClubElo([ClubMatch(date(2026, 9, d), BARCA["id"], 559, 3, 0) for d in range(1, 8)])
    assert league.model_pick(match) is None  # no current ratings
    row = league.model_pick(match, before)
    assert row["pick"] == "home" and row["model"] == league.CLUB_MODEL
    assert row["competition_code"] == LALIGA["code"]
