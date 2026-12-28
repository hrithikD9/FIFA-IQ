from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.routers import admin as admin_router
from app.services.admin_stats import build_overview, user_row
from tests.fake_supabase import FakeSupabase

NOW = datetime(2026, 11, 28, 12, 0, tzinfo=timezone.utc)


def iso(days_ago: float) -> str:
    return (NOW - timedelta(days=days_ago)).isoformat()


USERS = [
    {"id": "u1", "email": "admin@x.io", "created_at": iso(60), "last_sign_in_at": iso(0.5),
     "user_metadata": {"full_name": "Ada Admin"}, "app_metadata": {"role": "admin", "provider": "email"}},
    {"id": "u2", "email": "fan@x.io", "created_at": iso(3), "last_sign_in_at": iso(2),
     "user_metadata": {"full_name": "Fan One"}, "app_metadata": {"provider": "google"}},
    {"id": "u3", "email": "old@x.io", "created_at": iso(30), "last_sign_in_at": iso(20),
     "user_metadata": {}, "app_metadata": {}},
]

PREDICTIONS = [
    {"id": 1, "user_id": "u2", "match_id": 10, "win_prob_home": 0.5, "win_prob_away": 0.3, "draw_prob": 0.2, "created_at": iso(0.1)},
    {"id": 2, "user_id": "u2", "match_id": 11, "win_prob_home": 0.4, "win_prob_away": 0.4, "draw_prob": 0.2, "created_at": iso(1.2)},
    {"id": 3, "user_id": "u3", "match_id": 10, "win_prob_home": 0.6, "win_prob_away": 0.2, "draw_prob": 0.2, "created_at": iso(25)},
]


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------
def test_build_overview_counts():
    o = build_overview(USERS, NOW)
    assert o["users"] == {"total": 3, "new_7d": 1, "active_7d": 2, "admins": 1}


def test_user_row_shape():
    row = user_row(USERS[0], 4)
    assert row["is_admin"] is True and row["full_name"] == "Ada Admin" and row["prediction_count"] == 4
    assert user_row(USERS[2], 0)["full_name"] is None


# ---------------------------------------------------------------------------
# Endpoints with a fake Supabase
# ---------------------------------------------------------------------------
def fake_db(predictions=PREDICTIONS, logs=()):
    db = FakeSupabase()
    db.tables["predictions"] = [dict(p) for p in predictions]
    db.tables["api_request_logs"] = list(logs)
    db.tables["matches"] = [{"id": 10, "home_team_id": 1, "away_team_id": 2}, {"id": 11, "home_team_id": 3, "away_team_id": 1}]
    db.tables["teams"] = [{"id": 1, "name": "Argentina"}, {"id": 2, "name": "France"}, {"id": 3, "name": "Spain"}]
    db.auth = SimpleNamespace(admin=SimpleNamespace(list_users=lambda page, per_page: USERS if page == 1 else []))
    return db


@pytest.fixture
def admin_client(monkeypatch):
    monkeypatch.setattr(admin_router, "supabase", fake_db())
    app.dependency_overrides[get_current_user] = lambda: {"id": "u1", "app_metadata": {"role": "admin"}}
    yield TestClient(app)
    app.dependency_overrides.clear()


def test_overview_endpoint(admin_client):
    body = admin_client.get("/api/v1/admin/overview").json()
    assert body["users"]["total"] == 3
    recent = body["recent_predictions"]
    assert recent[0]["home_team"] == "Argentina" and recent[0]["away_team"] == "France"
    assert recent[0]["user_email"] == "fan@x.io" and recent[0]["user_name"] == "Fan One"
    assert recent[1]["home_team"] == "Spain"


def test_users_endpoint_counts_predictions(admin_client):
    body = admin_client.get("/api/v1/admin/users").json()
    assert body["total"] == 3
    counts = {u["email"]: u["prediction_count"] for u in body["users"]}
    assert counts == {"admin@x.io": 0, "fan@x.io": 2, "old@x.io": 1}
    assert body["users"][0]["email"] == "fan@x.io"  # newest account first


def test_admin_endpoints_reject_non_admins(monkeypatch):
    monkeypatch.setattr(admin_router, "supabase", fake_db())
    app.dependency_overrides[get_current_user] = lambda: {"id": "u2", "app_metadata": {}}
    try:
        client = TestClient(app)
        assert client.get("/api/v1/admin/overview").status_code == 403
        assert client.get("/api/v1/admin/users").status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_overview_hides_database_errors(admin_client, monkeypatch):
    def boom(*_, **__):
        raise RuntimeError("connection string with secrets")

    monkeypatch.setattr(admin_router, "_list_all_users", boom)
    resp = admin_client.get("/api/v1/admin/overview")
    assert resp.status_code == 503
    assert "secrets" not in resp.text and "supabase_admin_stats.sql" in resp.text


def test_counts_are_not_capped_at_one_api_page(monkeypatch):
    """Supabase returns at most 1,000 rows per request, so totals must come from the database."""
    recent = datetime.now(timezone.utc) - timedelta(hours=1)
    predictions = [
        {"id": i, "user_id": "u2", "match_id": 10, "win_prob_home": 0.5, "win_prob_away": 0.3, "draw_prob": 0.2,
         "created_at": (recent - timedelta(seconds=i)).isoformat()}
        for i in range(1, 1501)
    ]  # fmt: skip
    logs = [
        {"provider": "football-data.org", "endpoint": "matches", "status_code": 200, "ok": True, "latency_ms": 100,
         "error": None, "created_at": (recent - timedelta(seconds=i)).isoformat()}
        for i in range(1500)
    ]  # fmt: skip
    monkeypatch.setattr(admin_router, "supabase", fake_db(predictions, logs))
    app.dependency_overrides[get_current_user] = lambda: {"id": "u1", "app_metadata": {"role": "admin"}}
    try:
        client = TestClient(app)
        overview = client.get("/api/v1/admin/overview").json()
        assert overview["predictions"]["total"] == 1500 and overview["predictions"]["last_7d"] == 1500
        assert overview["predictions"]["predictors_7d"] == 1
        assert sum(d["count"] for d in overview["predictions"]["daily"]) == 1500
        assert len(overview["recent_predictions"]) == 10
        counts = {u["email"]: u["prediction_count"] for u in client.get("/api/v1/admin/users").json()["users"]}
        assert counts["fan@x.io"] == 1500
        usage = client.get("/api/v1/admin/api-usage").json()["providers"][0]
        assert usage["requests_24h"] == 1500 and usage["avg_latency_ms"] == 100
    finally:
        app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# Background jobs + Fan vs AI League
# ---------------------------------------------------------------------------
def test_jobs_endpoint_reports_each_state(admin_client, job_status_db, monkeypatch):
    from app.services import jobs

    monkeypatch.setattr(admin_router, "warmup_enabled", lambda: True)
    monkeypatch.setattr(admin_router, "notifier_enabled", lambda: True)
    jobs.record(jobs.WARMUP, "degraded", "3 of 12 steps skipped (rate limit)", NOW)
    jobs.record(jobs.LEAGUE, "failed", "Manual refresh failed (rate limit)", NOW)
    body = {j["name"]: j for j in admin_client.get("/api/v1/admin/jobs").json()["jobs"]}
    assert body["warmup"] == {"name": "warmup", "label": "Cache warm-up", "enabled": True, "state": "degraded",
                              "at": NOW.isoformat(), "detail": "3 of 12 steps skipped (rate limit)"}  # fmt: skip
    assert body["league_refresh"]["state"] == "failed"
    assert body["notifier"]["state"] == "never" and body["notifier"]["at"] is None


def test_the_photo_links_job_is_on_the_panel(admin_client, job_status_db, monkeypatch):
    from app.services import jobs

    jobs.record(jobs.PHOTOS, "degraded", "3 of 5 photos have the new link; 2 failed", NOW)
    for enabled, state in [(True, "degraded"), (False, "off")]:  # paused: its last numbers stay
        monkeypatch.setattr(admin_router, "photo_links_enabled", lambda enabled=enabled: enabled)
        job = next(j for j in admin_client.get("/api/v1/admin/jobs").json()["jobs"] if j["name"] == "photo_links")
        assert (job["name"], job["label"], job["state"]) == ("photo_links", "Photo links", state)
        assert job["detail"] == "3 of 5 photos have the new link; 2 failed"


def test_disabled_jobs_show_off(admin_client, job_status_db, monkeypatch):
    from app.services import jobs

    monkeypatch.setattr(admin_router, "warmup_enabled", lambda: False)
    monkeypatch.setattr(admin_router, "notifier_enabled", lambda: False)
    jobs.record(jobs.WARMUP, "ok", "All 12 steps succeeded", NOW)
    states = {j["name"]: j["state"] for j in admin_client.get("/api/v1/admin/jobs").json()["jobs"]}
    assert states == {"warmup": "off", "notifier": "off", "live_watcher": "off", "league_refresh": "off", "photo_links": "off", "community_cleanup": "never", "community_invites": "never", "match_rooms": "never"}
    # A manual league refresh still shows while the notifier is off.
    jobs.record(jobs.LEAGUE, "ok", "Manual refresh", NOW)
    states = {j["name"]: j["state"] for j in admin_client.get("/api/v1/admin/jobs").json()["jobs"]}
    assert states["league_refresh"] == "ok"


def test_jobs_endpoint_without_the_table_is_a_clear_503(admin_client, job_status_db):
    job_status_db.fail = "relation public.notifier_state does not exist"
    resp = admin_client.get("/api/v1/admin/jobs")
    assert resp.status_code == 503 and "supabase_notifications.sql" in resp.text and "relation" not in resp.text


def test_league_endpoint_compares_fans_and_model(monkeypatch):
    from app.services import league

    now = datetime.now(timezone.utc)
    rnd = league.round_start(now)
    db = fake_db()

    def pick(i, uid, points, kickoff):
        return {"id": i, "user_id": uid, "external_match_id": i, "points": points,
                "graded_at": None if points is None else kickoff.isoformat(), "kickoff": kickoff.isoformat()}  # fmt: skip

    db.tables["league_picks"] = [
        pick(1, "u2", 3, rnd - timedelta(days=2)),
        pick(2, "u2", 0, rnd - timedelta(days=1)),
        pick(3, "u3", 1, rnd - timedelta(days=1)),
        pick(4, "u3", None, rnd + timedelta(days=1)),  # this round, not graded yet
        pick(5, "u2", None, rnd + timedelta(days=8)),  # next round
    ]
    db.tables["league_model_picks"] = [pick(i, None, p, rnd - timedelta(days=1)) for i, p in ((1, 1), (2, 3), (3, 3))]
    monkeypatch.setattr(admin_router, "supabase", db)
    app.dependency_overrides[get_current_user] = lambda: {"id": "u1", "app_metadata": {"role": "admin"}}
    try:
        body = TestClient(app).get("/api/v1/admin/league").json()
    finally:
        app.dependency_overrides.clear()
    assert body["players"] == 2 and body["picks_this_round"] == 1
    assert body["fans"] == {"points": 4, "graded": 3, "per_pick": 1.33}
    assert body["model"] == {"points": 7, "graded": 3, "per_pick": 2.33}
    assert body["round_start"] == rnd.date().isoformat()


def test_new_admin_endpoints_reject_non_admins(monkeypatch):
    monkeypatch.setattr(admin_router, "supabase", fake_db())
    app.dependency_overrides[get_current_user] = lambda: {"id": "u2", "app_metadata": {}}
    try:
        client = TestClient(app)
        assert client.get("/api/v1/admin/jobs").status_code == 403
        assert client.get("/api/v1/admin/league").status_code == 403
    finally:
        app.dependency_overrides.clear()
