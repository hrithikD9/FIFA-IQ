"""Supabase returns at most 1,000 rows per request (MAX_ROWS in fake_supabase.py): what reads more gets it all, in pages."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.database import init_supabase_client
from app.services import league, moderation, paging, reply_notifications
from app.services.notifier import Notifier
from scripts import demo_snapshot
from tests.fake_supabase import FakeSupabase
from tests.test_comments import ADMIN, ANA, BEN, CAM, REPORTED, as_user, ids, listed
from tests.test_comments import db as comments_db  # noqa: F401 (fixture)
from tests.test_league import NOW, fixture, graded_picks, model_row, pick_row
from tests.test_league import db as league_db  # noqa: F401 (fixture)
from tests.test_league import client as league_client
from tests.test_predictions_save import db as predictions_db  # noqa: F401 (fixture)
from tests.test_predictions_save import fixtures  # noqa: F401 (fixture)
from tests.test_predictions_save import history_teams

MANY = 2100  # three pages


def comment(comment_id, user, **columns):
    return {"id": comment_id, "external_match_id": 7, "user_id": user["id"], "body": f"c{comment_id}", "author_name": "x", "author_avatar": None,
            "fan_team_id": None, "like_count": 0, "reply_count": 0, "parent_id": None, "reply_to_id": None, "hidden_at": None, "edited_at": None,
            "created_at": "2026-12-24T10:00:00+00:00", **columns}  # fmt: skip


def reports(comment_id, n, day):
    return [{"comment_id": comment_id, "reporter_id": f"r{i:05}", "created_at": f"2026-12-{day}T10:00:00+00:00"} for i in range(n)]


# -- the helper ----------------------------------------------------------------------------
@pytest.mark.parametrize("n", [0, 1, 999, 1000, 1001, 2000, MANY])
def test_every_row_once(n):
    db = FakeSupabase()
    db.tables["t"] = [{"id": i} for i in reversed(range(n))]
    assert [r["id"] for r in paging.all_rows(lambda: db.table("t").select("*").order("id"))] == list(range(n))


def test_chunks_hold_every_item_once():
    assert list(paging.chunks([1, 2, 3, 4, 5], 2)) == [[1, 2], [3, 4], [5]] and list(paging.chunks([])) == []
    assert [len(c) for c in paging.chunks(list(range(250)))] == [100, 100, 50]


def test_the_requests_for_a_table_and_for_a_function(monkeypatch):
    """With the real client: each page is a request with its own offset, sorted, and a function keeps its parameters."""
    sent = []

    def answer(_, request):
        params = request.url.params
        sent.append((request.method, request.url.path, params["order"], params.get_list("offset"), params.get_list("limit"), request.content))
        rows = range(int(params["offset"]), min(int(params["offset"]) + 1000, 1500))
        return httpx.Response(200, json=[{"id": i} for i in rows])

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", answer)
    client = init_supabase_client()
    assert len(paging.all_rows(lambda: client.table("t").select("*").order("id"))) == 1500
    assert sent == [("GET", "/rest/v1/t", "id.asc", [o], ["1000"], b"") for o in ("0", "1000")]
    sent.clear()
    assert len(paging.all_rows(lambda: client.rpc("league_leaderboard", {"round_start": "x"}).order("user_id"))) == 1500
    assert sent == [("POST", "/rest/v1/rpc/league_leaderboard", "user_id.asc", [o], ["1000"], b'{"round_start":"x"}') for o in ("0", "1000")]


# -- the league ----------------------------------------------------------------------------
def test_everyones_name_setting_is_read(league_db):
    users = [{"id": f"p{i:05}", "email": "secret@x.io", "user_metadata": {"full_name": f"Name {i}"}, "app_metadata": {}} for i in range(MANY)]
    league_db.auth.admin.list_users = lambda page, per_page: users[(page - 1) * per_page : page * per_page]
    league_db.tables["profiles"] = [{"id": u["id"], "show_on_leaderboard": i != MANY - 1} for i, u in enumerate(users)]
    names = league._display_names()
    assert names["p00000"]["name"] == "Name 0" and names[f"p{MANY - 2:05}"]["name"] == f"Name {MANY - 2}"
    assert names[f"p{MANY - 1:05}"]["name"] == "Anonymous fan"  # hidden: the old code showed the name


def test_every_player_is_on_the_board_and_in_the_admin_numbers(league_db):
    now = datetime.now(timezone.utc)
    league_db.tables["league_picks"] = [pick_row(i, f"p{i:05}", 9, "home", when=now, points=1) for i in range(MANY)]
    league_db.tables["league_model_picks"] = [model_row(9, "home", 1, 0, when=now, points=3)]
    board = league.leaderboard("p00000", now)
    assert len(board["unranked"]) == MANY + 1 and sum(e["is_model"] for e in board["unranked"]) == 1
    stats = as_user(ADMIN).get("/api/v1/admin/league").json()
    assert (stats["players"], stats["fans"]["points"], stats["model"]["points"]) == (MANY, MANY, 3)


def test_every_pick_on_a_match_is_graded(league_db):
    finished = fixture(9, NOW - timedelta(hours=3), status="finished", score={"home": 2, "away": 1, "winner": "home"})
    league_db.tables["league_picks"] = [pick_row(i, f"p{i:05}", 9, "home", 2, 1) for i in range(MANY)]
    league_db.tables["league_model_picks"] = [model_row(9, "home", 1, 0)]
    graded = league.grade_matches({9: finished}, NOW)
    assert len({r["user_id"] for r in graded}) == MANY
    assert all(r["points"] == 3 for r in league_db.tables["league_picks"]) and league_db.tables["league_model_picks"][0]["points"] == 1


def test_sample_players_of_the_demo_get_a_profile(league_db, monkeypatch):
    """Without one the leaderboard hides their name."""
    monkeypatch.setattr("app.database.supabase", league_db)
    fan = {"id": "u1", "email": demo_snapshot.demo_fan(1)["email"], "app_metadata": {"demo": True}, "user_metadata": {"full_name": "Demo fan 1"}}
    league_db.auth.admin.list_users = lambda page, per_page: [fan]
    assert demo_snapshot.ensure_fans(1) == ["u1"]
    league_db.tables["league_picks"] = graded_picks("u1", [1] * 10, 1, NOW - timedelta(days=20))
    assert [e["name"] for e in league_client().get("/api/v1/league/leaderboard").json()["ranked"]] == ["Demo fan 1"]


# -- predictions ---------------------------------------------------------------------------
def test_every_prediction_on_a_match_is_found(league_db):
    league_db.tables["predictions"] = [{"id": i, "user_id": f"p{i:05}", "external_match_id": 9} for i in range(MANY)]
    assert len({r["user_id"] for r in Notifier(None)._predictions_for([9])}) == MANY


def test_a_long_history_is_complete(predictions_db):
    predictions_db.tables["teams"] = [{"id": 1, "name": "Spain"}, {"id": 2, "name": "France"}]
    predictions_db.tables["matches"] = [{"id": i, "home_team_id": 1, "away_team_id": 2} for i in range(1, MANY + 1)]
    predictions_db.tables["predictions"] = [
        {"id": i, "user_id": "u1", "match_id": i, "win_prob_home": 0.5, "draw_prob": 0.3, "win_prob_away": 0.2, "created_at": "2026-12-24T10:00:00+00:00"}
        for i in range(1, MANY + 1)
    ]
    assert history_teams() == [("Spain", "France")] * MANY


# -- comments ------------------------------------------------------------------------------
def test_an_earlier_reported_comment_is_not_pushed_out_by_many_reports(comments_db):
    comments_db.tables["match_comments"] = [comment(1, ANA, hidden_at="2026-12-20T12:00:00+00:00"), comment(2, BEN, hidden_at="2026-12-24T12:00:00+00:00"), comment(3, CAM)]
    comments_db.tables["comment_reports"] = [*reports(1, 3, 20), *reports(3, 1, 21), *reports(2, MANY, 24)]
    found = as_user(ADMIN).get(REPORTED).json()["comments"]
    assert [(c["id"], c["reports"]) for c in found] == [(2, MANY), (1, 3), (3, 1)]
    assert found[0]["first_reported_at"] == found[0]["last_reported_at"] == "2026-12-24T10:00:00+00:00"


def test_counts_of_reports_and_hidden_replies_are_complete(comments_db):
    when = "2026-12-24T12:00:00+00:00"
    replies = [comment(i, BEN, parent_id=1, hidden_at=when) for i in range(10, 10 + MANY)]
    comments_db.tables["match_comments"] = [comment(1, ANA, reply_count=MANY + 1), comment(2, BEN, hidden_at=when), *replies]
    comments_db.tables["comment_reports"] = reports(2, MANY, 24)
    (seen,) = listed(CAM)["comments"]
    assert (seen["reply_count"], seen["replies_left_out"]) == (1, MANY)
    assert {c["id"]: c["hidden_reports"] for c in listed(ADMIN)["comments"]} == {1: None, 2: MANY}
    assert ids(listed(ADMIN)["comments"]) == [2, 1]


def test_every_mute_is_found(comments_db):
    ends = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
    comments_db.tables["user_mutes"] = [{"id": i, "user_id": f"p{i:05}", "created_at": ends, "muted_until": ends} for i in range(MANY)]
    assert [m["id"] for m in moderation.current_mutes()] == list(range(MANY))


def test_everyone_who_replied_is_counted(comments_db):
    people = [comment(i, {"id": f"p{i:05}"}, parent_id=1, author_name=f"Fan {i}") for i in range(2, MANY + 2)]
    comments_db.tables["match_comments"] = [comment(1, ANA), *people]
    comments_db.tables["notifications"] = [
        {"id": 1, "user_id": ANA["id"], "kind": "comment_reply", "title": "x", "link": "x", "data": {"from": 2, "to": 2}, "read_at": None, "dedupe_key": "reply:1:0"}
    ]
    reply_notifications._deliver(MANY + 1, ANA["id"], "parent_id", 1, "")
    assert f"Fan {MANY + 1} and {MANY - 1} others replied" in comments_db.tables["notifications"][0]["title"].replace(",", "")
