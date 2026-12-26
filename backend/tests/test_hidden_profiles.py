"""Hiding a profile: who can hide whom, what others see until it is shown again, and what is told to whom."""

import uuid
from datetime import datetime, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.routers import notifications as notifications_router
from app.services import comments, hidden_profiles, league, photos, profiles
from tests.test_comments import URL, CommentsQuery, as_user, database_error, db, flag, like, post  # noqa: F401 (db is a fixture)
from tests.test_mutes import MUTES, OTHER_FAN_ID, OTHER_MOD_ID, log, mute, people  # noqa: F401 (people is a fixture)
from tests.test_roles import ADMIN_ID, FAN_ID, LEGACY_ID, MOD_ID, OTHER_ADMIN_ID, accounts, change  # noqa: F401 (accounts is a fixture)

HIDDEN = "/api/v1/admin/profiles/hidden"
REPORTED = "/api/v1/admin/comments/reported"
PHOTO, NEW_PHOTO = (f"https://lh3.googleusercontent.com/a/{n}" for n in ("fay", "fay-new"))
SHOWN, NEUTRAL = ("Fay", PHOTO), ("Fan 0000", None)


@pytest.fixture(autouse=True)
def setup(people, db, monkeypatch):
    people[FAN_ID]["user_metadata"]["avatar_url"] = PHOTO
    for module in (hidden_profiles, league, notifications_router):
        monkeypatch.setattr(module, "supabase", db)
    monkeypatch.setitem(league._names, "at", float("-inf"))
    db.table("profiles").insert([{"id": i, "public_id": str(uuid.uuid4()), "created_at": "x"} for i in people]).execute()


def public_id(db, user_id):
    return next(p["public_id"] for p in db.tables["profiles"] if p["id"] == user_id)


def set_hidden(people, db, method, user_id=FAN_ID, by=MOD_ID):
    return as_user(people[by]).request(method, f"/api/v1/admin/profiles/{public_id(db, user_id)}/hidden")


def authors(db, user_id=FAN_ID):
    return [(c["author_name"], c["author_avatar"]) for c in db.tables["match_comments"] if c["user_id"] == user_id]


def on_board(db):
    """Name, photo and public id on Fay's row of the leaderboard."""
    board = league.leaderboard(OTHER_FAN_ID, datetime.now(timezone.utc))
    return next((e["name"], e["avatar_url"], e["public_id"]) for e in board["unranked"] if e["points"] == 3)


def notices(people, user_id=FAN_ID):
    return as_user(people[user_id]).get("/api/v1/notifications/").json()["notifications"]


def fails(monkeypatch, table, op, error):
    real = CommentsQuery.execute

    def execute(self):
        if (self.name, self.op) == (table, op):
            raise error
        return real(self)

    monkeypatch.setattr(CommentsQuery, "execute", execute)


# -- what others see ---------------------------------------------------------------------------
@pytest.mark.parametrize("by", [MOD_ID, ADMIN_ID, LEGACY_ID])
def test_hidden_on_all_comments_until_shown_again(people, db, by):
    first = post(people[FAN_ID]).json()["id"]
    post(people[OTHER_FAN_ID])
    as_user(people[FAN_ID]).post(URL, json={"body": "A reply", "reply_to": first})
    assert authors(db) == [SHOWN] * 2

    assert set_hidden(people, db, "PUT", by=by).status_code == 204
    assert authors(db) == [NEUTRAL] * 2 and authors(db, OTHER_FAN_ID) == [("Bo", None)]
    assert post(people[FAN_ID]).json()["author_name"] == "Fan 0000"  # new ones too
    for reader in (OTHER_FAN_ID, ADMIN_ID):
        assert not {"Fay", PHOTO} & set(as_user(people[reader]).get(URL).text.replace('"', " ").split())

    assert set_hidden(people, db, "DELETE", by=by).status_code == 204
    assert authors(db) == [SHOWN] * 3
    assert db.loop_calls == 0


def test_a_new_name_or_photo_stays_hidden_and_is_shown_later(people, db):
    post(people[FAN_ID])
    set_hidden(people, db, "PUT")
    user = {**people[FAN_ID], "user_metadata": {"full_name": "Faye", "avatar_url": NEW_PHOTO, "favorites": {"club": {"id": 81}}}}
    people[FAN_ID] = user
    comments.update_author(user, profiles.view(user, {}))
    assert authors(db) == [NEUTRAL] and db.tables["match_comments"][0]["author_club_id"] == 81
    comments.update_photo(FAN_ID, NEW_PHOTO)
    assert authors(db) == [NEUTRAL]
    set_hidden(people, db, "DELETE")
    assert authors(db) == [("Faye", NEW_PHOTO)]


def test_the_hourly_photo_run_doesnt_bring_the_photo_back(people, db, monkeypatch):
    post(people[FAN_ID])
    set_hidden(people, db, "PUT")
    photos.copy_upload(FAN_ID)
    assert authors(db) == [NEUTRAL]


@pytest.mark.parametrize("leaderboard_name, shown", [(None, "Fay"), ("AM", "AM")])
def test_the_leaderboard_shows_an_anonymous_row(people, db, leaderboard_name, shown):
    now = datetime.now(timezone.utc).isoformat()
    db.tables["league_picks"] = [{"id": 1, "user_id": FAN_ID, "external_match_id": 7, "kickoff": now, "graded_at": now, "created_at": now, "points": 3}]
    db.table("profiles").update({"leaderboard_name": leaderboard_name}).eq("id", FAN_ID).execute()
    before = (shown, None, None) if leaderboard_name else (shown, PHOTO, public_id(db, FAN_ID))
    assert on_board(db) == before
    set_hidden(people, db, "PUT")
    # At once. Not "Fan 0000", the name on their comments: that would tell whose leaderboard name it was.
    assert on_board(db) == ("Anonymous fan", None, None)
    set_hidden(people, db, "DELETE")
    assert on_board(db) == before


def test_names_stay_off_the_leaderboard_when_it_isnt_known_who_is_hidden(people, db, monkeypatch):
    fails(monkeypatch, "hidden_profiles", "select", httpx.ReadTimeout("slow"))
    assert {n["name"] for n in league._display_names().values()} == {"Anonymous fan"}
    assert league._names["at"] == float("-inf")  # not kept


def test_likes_and_replies_are_announced_with_the_neutral_name(people, db):
    own = post(people[OTHER_FAN_ID]).json()["id"]
    set_hidden(people, db, "PUT")
    like(people[FAN_ID], own)
    as_user(people[FAN_ID]).post(URL, json={"body": "A reply", "reply_to": own})
    found = [n["title"] for n in notices(people, OTHER_FAN_ID)]
    assert len(found) == 2 and all(t.startswith("Fan 0000 ") for t in found)


# -- who can be hidden, and by whom --------------------------------------------------------------
@pytest.mark.parametrize("by, whose, message", [
    (MOD_ID, MOD_ID, "You can't hide your own profile."), (ADMIN_ID, ADMIN_ID, "You can't hide your own profile."),
    *((by, whose, "This person is an admin or a moderator, so their profile can't be hidden.")
      for by, whose in ((MOD_ID, OTHER_MOD_ID), (MOD_ID, ADMIN_ID), (ADMIN_ID, MOD_ID), (ADMIN_ID, OTHER_ADMIN_ID), (MOD_ID, LEGACY_ID))),
])  # fmt: skip
def test_not_yourself_moderators_or_admins(people, db, by, whose, message):
    post(people[whose])
    before = authors(db, whose)
    resp = set_hidden(people, db, "PUT", whose, by)
    assert (resp.status_code, resp.json()["detail"]) == (409, message)
    assert authors(db, whose) == before and not db.tables.get("hidden_profiles") and not log(db) and not db.tables.get("notifications")


def test_only_moderators_and_admins(people, db):
    paths = [("GET", HIDDEN), *((m, f"/api/v1/admin/profiles/{public_id(db, OTHER_FAN_ID)}/hidden") for m in ("PUT", "DELETE"))]
    pretender = {**people[FAN_ID], "user_metadata": {"role": "moderator", "is_admin": True}}
    for method, path in paths:
        assert as_user(pretender).request(method, path).status_code == 403
    app.dependency_overrides.clear()
    for method, path in paths:
        assert TestClient(app).request(method, path).status_code == 401
    assert not db.tables.get("hidden_profiles")


@pytest.mark.parametrize("method", ["PUT", "DELETE"])
def test_someone_who_is_gone(people, db, method):
    client = as_user(people[MOD_ID])
    assert client.request(method, f"/api/v1/admin/profiles/{uuid.uuid4()}/hidden").status_code == 404
    assert client.request(method, f"/api/v1/admin/profiles/{FAN_ID}/hidden").status_code == 404  # a user id opens nothing
    assert client.request(method, "/api/v1/admin/profiles/x/hidden").status_code == 422
    path = f"/api/v1/admin/profiles/{public_id(db, FAN_ID)}/hidden"
    del people[FAN_ID]
    assert client.request(method, path).status_code == 404
    assert not db.tables.get("hidden_profiles") and not log(db)


def test_someone_hidden_becomes_a_moderator_only_when_shown_again(people, accounts, db):
    set_hidden(people, db, "PUT")
    resp = change(accounts, "PUT", FAN_ID)
    assert (resp.status_code, resp.json()["detail"]) == (409, "This person's profile is hidden. Show it again first.")
    set_hidden(people, db, "DELETE")
    assert change(accounts, "PUT", FAN_ID).status_code == 200
    db.table("hidden_profiles").insert({"user_id": FAN_ID}).execute()  # hidden at the same moment
    assert change(accounts, "DELETE", FAN_ID).json() == {"role": "user"}  # taking the role away always works


# -- the lists for moderators ----------------------------------------------------------------------
def test_who_is_hidden(people, db):
    for user_id, when in ((FAN_ID, "2026-12-25T10:00:00+00:00"), (OTHER_FAN_ID, "2026-12-26T10:00:00+00:00")):
        set_hidden(people, db, "PUT", user_id)
        db.tables["hidden_profiles"][-1]["created_at"] = when
    resp = as_user(people[MOD_ID]).get(HIDDEN)
    fay = {"public_id": public_id(db, FAN_ID), "name": "Fay", "shown_as": "Fan 0000", "hidden_at": "2026-12-25T10:00:00+00:00"}
    assert [p["name"] for p in resp.json()["profiles"]] == ["Bo", "Fay"] and resp.json()["profiles"][1] == fay
    assert "@" not in resp.text and not any(i in resp.text for i in people)
    resp = as_user(people[ADMIN_ID]).get(HIDDEN)
    assert resp.json()["profiles"][1] == {**fay, "email": "fay@x.io"} and not any(i in resp.text for i in people)
    set_hidden(people, db, "DELETE", OTHER_FAN_ID)
    assert as_user(people[MOD_ID]).get(HIDDEN).json()["profiles"] == [fay]
    assert db.loop_calls == 0


def test_the_muted_users_list_keeps_the_real_name(people, db):
    mute(people, post(people[FAN_ID]).json()["id"])
    set_hidden(people, db, "PUT")
    assert [m["name"] for m in as_user(people[MOD_ID]).get(MUTES).json()["mutes"]] == ["Fay"]


def test_the_reports_say_whose_profile_can_be_hidden(people, db):
    db.tables["profiles"] = [p for p in db.tables["profiles"] if p["id"] != OTHER_FAN_ID]  # never opened the settings or the league
    for user_id in (FAN_ID, OTHER_FAN_ID):
        flag(people[OTHER_MOD_ID], post(people[user_id]).json()["id"])
    set_hidden(people, db, "PUT")
    resp = as_user(people[MOD_ID]).get(REPORTED)
    found = {c["author_name"]: (c["author_public_id"], c["author_hidden"]) for c in resp.json()["comments"]}
    assert found == {"Fan 0000": (public_id(db, FAN_ID), True), "Bo": (public_id(db, OTHER_FAN_ID), False)}
    assert not any(i in resp.text for i in people)
    assert set_hidden(people, db, "PUT", OTHER_FAN_ID).status_code == 204


def test_nobody_else_is_told(people, db):
    post(people[FAN_ID])
    set_hidden(people, db, "PUT")
    for reader in (OTHER_FAN_ID, FAN_ID):
        text = as_user(people[reader]).get(URL).text
        assert "author_hidden" not in text and "public_id" not in text


# -- the log, the notice and errors ------------------------------------------------------------------
def test_the_log_and_the_notices(people, db):
    for method, by in (("PUT", MOD_ID), ("PUT", ADMIN_ID), ("DELETE", ADMIN_ID), ("DELETE", MOD_ID)):  # the second of each finds it done
        assert set_hidden(people, db, method, by=by).status_code == 204
    entries = as_user(people[ADMIN_ID]).get("/api/v1/admin/moderation-log").json()["entries"]
    assert [(e["action"], e["actor"]["name"], e["target"]["name"]) for e in entries] == [("show_profile", "Ada", "Fay"), ("hide_profile", "Mo", "Fay")]
    assert all(e["comment_text"] is e["external_match_id"] is e["muted_until"] is None for e in entries)
    told = sorted(notices(people), key=lambda n: n["id"])
    assert [(n["kind"], n["title"]) for n in told] == [("account", "Your profile is hidden"), ("account", "Your profile is visible again")]
    assert not any(name in str(told) for name in ("Mo", "Ada", MOD_ID, ADMIN_ID)) and all(n["body"] and n["data"] == {} for n in told)
    assert not notices(people, OTHER_FAN_ID)


@pytest.mark.parametrize("method, op", [("PUT", "upsert"), ("DELETE", "delete")])
@pytest.mark.parametrize("error, logged", [(database_error("57014", "timeout"), 0), (httpx.ReadTimeout("slow"), 1)])
def test_a_failed_change(people, db, monkeypatch, method, op, error, logged):
    """Refused by the database: no entry. A lost connection: it may have been made, so the entry stays."""
    post(people[FAN_ID])
    if method == "DELETE":
        set_hidden(people, db, "PUT")
    before, entries, told = authors(db), len(log(db)), len(notices(people))
    fails(monkeypatch, "hidden_profiles", op, error)
    assert set_hidden(people, db, method).status_code == 503
    assert (authors(db), len(log(db)), len(notices(people))) == (before, entries + logged, told)


@pytest.mark.parametrize("method, after", [("PUT", NEUTRAL), ("DELETE", SHOWN)])
def test_trying_again_finishes_a_change_that_stopped_halfway(people, db, method, after):
    post(people[FAN_ID])
    if method == "DELETE":
        set_hidden(people, db, "PUT")
    before, done = authors(db), (len(log(db)), len(notices(people)))
    with pytest.MonkeyPatch.context() as broken:
        fails(broken, "match_comments", "update", httpx.ReadTimeout("slow"))
        resp = set_hidden(people, db, method)
        assert resp.status_code == 503 and "try again" in resp.json()["detail"]
    assert authors(db) == before
    assert set_hidden(people, db, method).status_code == 204
    assert authors(db) == [after]
    assert (len(log(db)), len(notices(people))) == (done[0] + 1, done[1] + 1)  # told once


def test_nothing_is_posted_when_it_isnt_known_whether_they_are_hidden(people, db, monkeypatch):
    fails(monkeypatch, "hidden_profiles", "select", httpx.ReadTimeout("slow"))
    assert post(people[FAN_ID]).status_code == 503 and not db.tables["match_comments"]
