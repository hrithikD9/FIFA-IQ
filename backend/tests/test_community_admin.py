"""Community on /admin: who can see it and how many people that is, the rooms with their numbers, and the hourly clean-up."""

import asyncio
from datetime import datetime, timedelta, timezone

import pytest

from app.services import community_cleanup, community_online, jobs
from tests.test_community import (  # noqa: F401 (db, football and realtime are fixtures)
    ADA, ANA, BARCA, BAYERN, BEN, CAT, CLOSED, EMPTY, GENERAL, INTER, MO, SEVILLA, SYLHET, as_user, database_error, db, football, join, post, realtime, room_row, rooms,
)  # fmt: skip
from tests.test_community_moderation import ADMIN, moderating, reported, set_state  # noqa: F401 (moderating is a fixture)


def ago(**time):
    return (datetime.now(timezone.utc) - timedelta(**time)).isoformat()


def write(db, room, created_at, author=ANA, **columns):
    row = {"room_id": room, "user_id": author["id"], "body": "Hi", "created_at": created_at, **columns}
    return db.table("chat_messages").insert(row).execute().data[0]["id"]


def overview(user=ADA):
    resp = as_user(user).get(ADMIN)
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_the_overview_has_every_room_with_its_numbers(db):
    for user, room in ((ANA, BARCA), (BEN, BARCA), (CAT, BAYERN)):
        assert join(user, room).status_code == 200
    rooms(ANA), rooms(CAT)  # online
    write(db, BARCA, ago(days=6, hours=23)), write(db, BARCA, ago(minutes=1)), write(db, BARCA, ago(days=7, hours=1))
    write(db, GENERAL, ago(days=8))
    write(db, INTER, ago(hours=1), hidden_at=ago(minutes=1))
    match = room_row(50, "match", name="Barça vs Bayern")
    db.tables["chat_rooms"].append(match)
    found = overview()["rooms"]
    assert found[:4] == [
        {"id": GENERAL, "kind": "general", "state": "open", "club_id": None, "name": "General", "members": None, "online": 2, "messages_7d": 0},
        {"id": 50, "kind": "match", "state": "open", "club_id": None, "name": "Barça vs Bayern", "members": None, "online": 2, "messages_7d": 0,
         "kickoff": match["kickoff"], "followed": False, "ended_at": None, "end_reason": None, "deleted_at": None, "match": None, "invited": 0, "joined": 0, "not_now": 0},
        {"id": BARCA, "kind": "club", "state": "open", "club_id": 81, "name": "Barça", "members": 2, "online": 1, "messages_7d": 2},
        {"id": INTER, "kind": "club", "state": "open", "club_id": 108, "name": "Inter", "members": 0, "online": 0, "messages_7d": 1},
    ]
    # Then by members, then by name; also the closed and the empty ones.
    assert [(r["id"], r["state"]) for r in found[4:]] == [(BAYERN, "open"), (CLOSED, "closed"), (EMPTY, "open"), (SEVILLA, "read_only"), (SYLHET, "open")]


def test_a_room_deleted_between_the_two_questions_does_no_harm(db):
    listed = db.functions["chat_room_list"]
    db.functions["chat_room_list"] = lambda tables, params: listed(tables, params) + [{**listed(tables, params)[0], "id": 99}]
    assert next(r["messages_7d"] for r in overview()["rooms"] if r["id"] == 99) == 0


def test_looking_at_the_overview_does_not_count_as_online(db):
    assert overview()["rooms"][0]["online"] == 0
    assert community_online._seen == {}


def test_nobody_knows_who_is_online_right_after_a_start(db, monkeypatch):
    monkeypatch.setattr(community_online, "_started", community_online.time.monotonic())
    assert {r["online"] for r in overview()["rooms"]} == {None}


def test_the_overview_says_who_can_see_community_and_how_many_people_each_choice_means(db):
    # Ana, Ben and Cat; the moderators Mo and Eve; the admin Ada.
    people = {"admins": 1, "moderators": 3, "everyone": 6}
    for stage in ("moderators", "admins", "everyone"):
        assert as_user(ADA).put(ADMIN, json={"visible_to": stage}).status_code == 200
        found = overview()
        assert (found["visible_to"], found["people"]) == (stage, people)


@pytest.mark.parametrize("user", [ANA, MO])
def test_the_overview_is_only_for_admins(db, user):
    resp = as_user(user).get(ADMIN)
    assert (resp.status_code, resp.json()) == (403, {"detail": "Admin privileges required."})


def test_the_overview_has_nobody_in_it(db):
    join(ANA), post(ANA, "Secret words", BARCA)
    text = as_user(ADA).get(ADMIN).text
    assert "Secret" not in text and "channel" not in text and "@" not in text and ANA["id"] not in text


def test_a_changed_room_shows_in_the_overview(db):
    for state in ("closed", "read_only", "open"):
        assert set_state(ADA, state).status_code == 200
        assert next(r["state"] for r in overview()["rooms"] if r["id"] == BARCA) == state


def test_the_overview_works_without_football_data_and_fails_clearly_without_the_database(db, football, monkeypatch):
    async def broken():
        raise RuntimeError("no football data")

    monkeypatch.setattr(football, "onboarding_catalog", broken)
    assert next(r["name"] for r in overview()["rooms"] if r["id"] == BARCA) == "Club room"
    db.fail = "relation chat_rooms does not exist"
    resp = as_user(ADA).get(ADMIN)
    assert resp.status_code == 503 and "relation" not in resp.text


# -- too old ---------------------------------------------------------------------------------
def test_moderators_do_not_get_a_reported_message_older_than_30_days(db):
    """Also before the clean-up has run. Everyone else's messages: chat_page, tested in tests/sql/test_community.sql."""
    old, newer = write(db, GENERAL, ago(days=30, minutes=1)), write(db, GENERAL, ago(days=29, hours=23))
    db.tables["chat_reports"] += [{"message_id": i, "user_id": BEN["id"], "created_at": ago(days=1)} for i in (old, newer)]
    assert [m["id"] for m in reported(MO)] == [m["id"] for m in reported(ADA)] == [newer]


# -- the clean-up job ------------------------------------------------------------------------
@pytest.mark.parametrize(
    ("gone", "detail"),
    [
        ((0, 0), "Nothing to delete"),
        ((1, 0), "Deleted 1 message"),
        ((1200, 2), "Deleted 1,200 messages and 2 match rooms"),
        ((0, 1), "Deleted 1 match room"),
    ],
)
def test_the_clean_up_says_on_admin_what_it_deleted(db, monkeypatch, gone, detail):
    monkeypatch.setattr(community_cleanup, "supabase", db)
    db.functions["chat_clean_up"] = lambda tables, params: {"messages": gone[0], "match_rooms": gone[1]}
    community_cleanup.run_once()
    job = next(j for j in as_user(ADA).get("/api/v1/admin/jobs").json()["jobs"] if j["name"] == jobs.COMMUNITY)
    assert datetime.now(timezone.utc) - datetime.fromisoformat(job.pop("at")) < timedelta(minutes=1)
    assert job == {"name": "community_cleanup", "label": "Community clean-up", "enabled": True, "state": "ok", "detail": detail}


def test_a_failed_clean_up_shows_as_failed(db, monkeypatch):
    def refuse(tables, params):
        raise database_error("PGRST202", "Could not find the function public.chat_clean_up")

    monkeypatch.setattr(community_cleanup, "supabase", db)
    db.functions["chat_clean_up"] = refuse
    community_cleanup.run_once()
    run = jobs.latest()[jobs.COMMUNITY]
    assert (run["state"], run["detail"]) == ("failed", "Run crashed (APIError)")


def test_the_clean_up_runs_a_minute_after_the_start_and_then_every_hour(db, monkeypatch):
    calls = []

    async def sleep(seconds):
        calls.append(seconds)
        if len(calls) >= 5:
            raise asyncio.CancelledError

    monkeypatch.setattr(community_cleanup, "supabase", db)
    monkeypatch.setattr(community_cleanup.asyncio, "sleep", sleep)
    db.functions["chat_clean_up"] = lambda tables, params: calls.append("clean") or {"messages": 0, "match_rooms": 0}
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(community_cleanup.cleanup_loop())
    assert calls == [60, "clean", 3600, "clean", 3600] and db.loop_calls == 0
