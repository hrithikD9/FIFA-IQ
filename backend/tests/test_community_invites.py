"""Invitations to the favourite club's room (one per person and club, the job when Community opens) and the "say hello" toast."""

import asyncio
import json
from datetime import datetime, timedelta, timezone

import pytest

from app.routers import notifications as notifications_router
from app.services import community_invites, community_online, jobs
from tests.test_community import (  # noqa: F401 (db, football and realtime are fixtures)
    ADA, ANA, BARCA, BAYERN, BEN, CAT, CLOSED, CLUBS, GENERAL, INTER, MO, SEVILLA, SYLHET, URL, answer, as_user, database_error, db, football, join, leave, mute,
    person, post, realtime, rooms, seen, set_stage, uid,
)  # fmt: skip
from tests.test_community_moderation import ADMIN, moderating, set_state  # noqa: F401 (moderating is a fixture)

INVITATION = f"{URL}/invitation"
NOT_THERE = (404, "Community isn't available.")


@pytest.fixture(autouse=True)
def inviting(db, monkeypatch):
    monkeypatch.setattr(notifications_router, "supabase", db)
    db.pages, db.pauses = [], []
    real = db.auth.admin.list_users
    db.auth.admin.list_users = lambda page, per_page: db.pages.append(page) or real(page, per_page)
    monkeypatch.setattr(community_invites.time, "sleep", db.pauses.append)


def ask(user, club=81, **params):
    resp = as_user(user).get(INVITATION, params={"club_id": club, **params} if club else params)
    assert resp.status_code == 200, resp.text
    return resp.json()


def reply(user, value, club=81, **more):
    return as_user(user).put(INVITATION, json={"club_id": club, "answer": value, **more})


def notices(db):
    return [n for n in db.tables["notifications"] if n["kind"] == "community_invite"]


def of(db, user):
    return [n for n in notices(db) if n["user_id"] == user["id"]]


def invites(db):
    return {(i["user_id"], i["club_id"]): i["answer"] for i in db.tables["chat_invites"]}


def open_to(stage):
    resp = as_user(ADA).put(ADMIN, json={"visible_to": stage})
    assert resp.status_code == 200, resp.text


def member(db, user):
    return {m["room_id"] for m in db.tables["chat_members"] if m["user_id"] == user["id"]}


def last_job():
    return jobs.latest().get(jobs.INVITES)


# -- one person ----------------------------------------------------------------------------
def test_a_fan_gets_one_invitation_as_a_question_and_a_notification(db):
    assert ask(ANA) == {"invitation": {"club": CLUBS[0], "leave": []}, "match_invitation": None, "talking": [], "hello": None, "unread": 0, "unread_room": None}
    [n] = of(db, ANA)
    assert (n["title"], n["body"]) == ("Join the Barça community?", "Chat with other Barça fans in a room in the club’s colours.")
    assert (n["link"], n["image"], n["data"]) == ("/community", "https://crests/81.png", {"club_id": 81})
    assert n["read_at"] and not n["dismissed_at"]  # the page asks the question itself: no toast on top of it
    assert invites(db) == {(ANA["id"], 81): None}
    # Asked again by the next page until it is answered, but not sent again.
    assert ask(ANA)["invitation"]["club"]["id"] == 81
    assert len(of(db, ANA)) == 1
    assert member(db, ANA) == set()  # nobody joins without pressing Join


def test_join_puts_them_in_the_room_and_closes_both(db):
    ask(ANA)
    resp = reply(ANA, "join")
    assert resp.status_code == 200
    room = resp.json()["room"]
    assert (room["id"], room["joined"]) == (BARCA, True) and room["channel"]
    assert member(db, ANA) == {BARCA}
    [n] = of(db, ANA)
    assert n["data"] == {"club_id": 81, "answer": "join"} and n["link"] == f"/community/{BARCA}" and n["read_at"]
    assert ask(ANA)["invitation"] is None


def test_not_now_closes_both_and_is_never_asked_again(db):
    ask(ANA)
    assert reply(ANA, "not_now").json() == {"room": None}
    [n] = of(db, ANA)
    assert n["data"] == {"club_id": 81, "answer": "not_now"} and n["link"] == "/community" and n["read_at"]
    assert member(db, ANA) == set()
    for params in ({}, {"picked": True}):
        assert ask(ANA, **params)["invitation"] is None
    assert len(of(db, ANA)) == 1


def test_not_now_on_an_old_page_does_not_undo_a_join_but_join_counts_after_not_now(db):
    ask(ANA)
    assert reply(ANA, "join").status_code == reply(ANA, "not_now").status_code == 200
    assert invites(db)[(ANA["id"], 81)] == "join" and of(db, ANA)[0]["data"]["answer"] == "join" and member(db, ANA) == {BARCA}
    ask(BEN, 57)
    reply(BEN, "not_now", 57)
    assert reply(BEN, "join", 57).json()["room"]["club_id"] == 57
    assert invites(db)[(BEN["id"], 57)] == "join"


def test_a_room_is_made_when_the_first_fan_joins_not_when_they_are_asked(db):
    n = len(db.tables["chat_rooms"])
    ask(BEN, 57)
    assert len(db.tables["chat_rooms"]) == n
    room = reply(BEN, "join", 57).json()["room"]
    assert len(db.tables["chat_rooms"]) == n + 1 and member(db, BEN) == {room["id"]}


def test_only_who_was_invited_can_answer(db):
    for value in ("join", "not_now"):
        assert answer(reply(ANA, value)) == (404, "That invitation is no longer there.")
    assert member(db, ANA) == set() and invites(db) == {}
    assert reply(ANA, "maybe").status_code == 422


@pytest.mark.parametrize("club", [None, 760, 999999, 5])  # none, a national team, not in our list, not their favourite
def test_no_invitation_to_anything_but_the_favourite_club(db, club):
    assert ask(ANA, club, picked=True) == {"invitation": None, "match_invitation": None, "talking": [], "hello": None, "unread": 0, "unread_room": None}
    assert invites(db) == {} and of(db, ANA) == []


def test_a_national_team_has_no_room_to_be_invited_to(db):
    fan = db.users[ANA["id"]] = person(1, "Ana", 760)
    assert ask(fan, 760, picked=True)["invitation"] is None and invites(db) == {}


def test_who_is_in_the_room_is_not_asked_even_if_their_answer_was_not_saved(db):
    ask(ANA)
    db.tables["chat_members"].append({"room_id": BARCA, "user_id": ANA["id"]})
    assert ask(ANA)["invitation"] is None


def test_nobody_is_invited_to_a_room_they_are_in_or_that_is_closed(db):
    join(ANA)
    assert ask(ANA)["invitation"] is None and of(db, ANA) == []
    ask(BEN, 57), reply(BEN, "join", 57)
    db.tables["chat_rooms"][1]["state"] = "closed"
    fan = person(7, "Fay", 81)
    db.users[fan["id"]] = fan
    assert ask(fan)["invitation"] is None and of(db, fan) == []
    db.tables["chat_rooms"][1]["state"] = "read_only"
    assert ask(fan)["invitation"]


def test_a_room_closed_after_the_invitation_is_not_asked_about_and_nothing_is_left_for_it(db):
    for room in (BAYERN, INTER, SYLHET):
        join(ANA, room)
    ask(ANA)
    db.tables["chat_rooms"][1]["state"] = "closed"
    assert ask(ANA)["invitation"] is None
    assert answer(reply(ANA, "join", leave=BAYERN)) == (409, "This room is closed.")
    assert member(db, ANA) == {BAYERN, INTER, SYLHET} and invites(db)[(ANA["id"], 81)] is None


def test_someone_in_three_rooms_chooses_one_to_leave(db):
    for room in (BAYERN, INTER):
        join(ANA, room)
    assert ask(ANA)["invitation"]["leave"] == []
    join(ANA, SYLHET)
    assert ask(ANA)["invitation"]["leave"] == [{"id": BAYERN, "name": "Bayern"}, {"id": SYLHET, "name": "Sylhet Strikers"}, {"id": INTER, "name": "Inter"}]
    assert answer(reply(ANA, "join")) == (409, "You can be in 3 club rooms. Leave one to join this one.")
    assert invites(db)[(ANA["id"], 81)] is None and member(db, ANA) == {BAYERN, INTER, SYLHET}
    assert reply(ANA, "join", leave=INTER).status_code == 200
    assert member(db, ANA) == {BAYERN, SYLHET, BARCA}


def test_joining_on_the_community_page_answers_the_invitation(db):
    ask(ANA)
    join(ANA, BAYERN)
    assert invites(db) == {(ANA["id"], 81): None}  # another club's room
    join(ANA)
    assert invites(db) == {(ANA["id"], 81): "join"} and of(db, ANA)[0]["data"]["answer"] == "join"


def test_who_joined_by_themselves_is_not_invited_after_leaving(db):
    join(ANA)
    leave(ANA)
    assert ask(ANA)["invitation"] is None and of(db, ANA) == []
    assert join(ANA, SYLHET).status_code == 200  # a room without a club of our list


def test_an_answer_that_is_not_saved_does_not_break_joining(db, monkeypatch):
    monkeypatch.setattr(community_invites, "_close", lambda *a: 1 / 0)
    assert join(ANA).status_code == 200 and member(db, ANA) == {BARCA}


def test_a_crash_between_the_notification_and_the_invitation_is_repaired(db):
    db.fail_after = "notifications"
    assert as_user(ANA).get(INVITATION, params={"club_id": 81}).status_code == 503
    assert invites(db) == {}
    db.fail_after = None
    assert ask(ANA)["invitation"] and len(of(db, ANA)) == 1 and invites(db) == {(ANA["id"], 81): None}


def test_before_it_opens_only_who_picks_a_club_is_invited(db):
    ada = person(5, "Ada", 81, role="admin")
    db.users[ada["id"]] = ada
    set_stage(db, "admins")
    assert ask(ada)["invitation"] is None and invites(db) == {}
    assert ask(ada, picked=True)["invitation"]["club"]["id"] == 81
    assert ask(ada)["invitation"]  # open until it is answered


def test_a_club_picked_a_moment_ago_counts_before_the_signed_in_identity_knows_it(db):
    db.users[CAT["id"]] = person(3, "Cat", 5)
    assert ask(CAT, 5)["invitation"]["club"]["name"] == "FC Bayern München"
    assert ask(CAT, 81)["invitation"] is None


def test_another_club_is_another_invitation_and_the_first_one_stays(db):
    ask(ANA)
    ana = db.users[ANA["id"]] = person(1, "Ana", 5)
    assert ask(ana, 5, picked=True)["invitation"]["club"]["id"] == 5
    assert {n["data"]["club_id"] for n in of(db, ANA)} == {81, 5}
    assert ask(ana, 81)["invitation"]["club"]["id"] == 81  # its notification still opens it


@pytest.mark.parametrize(("stage", "user"), [("admins", ANA), ("admins", MO), ("moderators", ANA)])
def test_people_who_cannot_see_community_get_nothing(db, stage, user):
    set_stage(db, stage)
    assert answer(as_user(user).get(INVITATION, params={"club_id": 81, "picked": True})) == NOT_THERE
    assert answer(reply(user, "join")) == NOT_THERE
    assert db.tables["notifications"] == [] and invites(db) == {}


# -- "say hello" ------------------------------------------------------------------------------
FANS = [person(n, f"Fan{n}", 81) for n in (6, 7, 8, 9)]


def online(*fans, room=BARCA):
    for f in fans:
        community_online.seen(f["id"], {room})


def test_hello_needs_three_other_people_online_in_the_room(db):
    join(ANA)
    online(*FANS[:2])
    community_online.seen(ANA["id"], {BARCA})  # herself doesn't count
    assert ask(ANA)["hello"] is None
    online(FANS[2])
    assert ask(ANA) == {"invitation": None, "match_invitation": None, "talking": [], "hello": {"room_id": BARCA, "name": "Barça", "others": 3}, "unread": 0, "unread_room": None}


def test_hello_once_in_24_hours_on_all_devices(db):
    join(ANA)
    online(*FANS)
    assert ask(ANA)["hello"]["others"] == 4
    assert ask(ANA)["hello"] is None
    [row] = [n for n in db.tables["notifications"] if n["kind"] == "community_hello"]
    assert row["dismissed_at"] and row["read_at"]  # nobody sees this one: it only remembers the day
    assert as_user(ANA).get("/api/v1/notifications/").json() == {"notifications": [], "unread": 0}
    row["created_at"], row["dedupe_key"] = (datetime.now(timezone.utc) - timedelta(hours=23)).isoformat(), "community_hello:yesterday"
    assert ask(ANA)["hello"] is None  # after midnight, but not a day later
    row["created_at"] = (datetime.now(timezone.utc) - timedelta(hours=25)).isoformat()
    assert ask(ANA)["hello"]


def test_two_pages_opened_at_the_same_moment_say_hello_once(db, monkeypatch):
    join(ANA)
    online(*FANS)
    assert ask(ANA)["hello"]
    # The second page looked before the first one's row was there.
    row = next(n for n in db.tables["notifications"] if n["kind"] == "community_hello")
    row["created_at"] = "2000-01-01T00:00:00+00:00"
    assert ask(ANA)["hello"] is None


def test_hello_names_the_busiest_room_and_never_people(db):
    join(ANA), join(ANA, SYLHET)
    online(*FANS[:3])
    for f in FANS:
        community_online.seen(f["id"], {BARCA, SYLHET} if f in FANS[:3] else {SYLHET})
    body = ask(ANA)
    assert body["hello"] == {"room_id": SYLHET, "name": "Sylhet Strikers", "others": 4}
    assert not any(secret in json.dumps(body) for f in FANS for secret in (f["id"], f["email"], "Fan"))


@pytest.mark.parametrize("why", ["read_only", "closed", "muted", "switched off", "just started", "not a member", "invited"])
def test_no_hello(db, monkeypatch, why):
    if why != "not a member":
        join(ANA, BAYERN if why == "invited" else BARCA)
    online(*FANS, room=BAYERN if why == "invited" else BARCA)
    if why in ("read_only", "closed"):
        db.tables["chat_rooms"][1]["state"] = why
    if why == "muted":
        mute(db, ANA)
    if why == "switched off":
        assert as_user(ANA).put("/api/v1/notifications/preferences", json={"prefs": {"community_hello": False}}).json()["prefs"]["community_hello"] is False
    if why == "just started":
        monkeypatch.setattr(community_online, "_started", community_online.time.monotonic())
    assert ask(ANA)["hello"] is None
    assert not any(n["kind"] == "community_hello" for n in db.tables["notifications"])  # so the day isn't used up


def test_the_switch_is_on_by_default_and_works_with_the_others(db):
    assert as_user(ANA).get("/api/v1/notifications/preferences").json()["prefs"]["community_hello"] is True
    as_user(ANA).put("/api/v1/notifications/preferences", json={"prefs": {"community_hello": False}})
    as_user(ANA).put("/api/v1/notifications/preferences", json={"prefs": {"result": False}})
    prefs = as_user(ANA).get("/api/v1/notifications/preferences").json()["prefs"]
    assert (prefs["community_hello"], prefs["result"], prefs["player"]) == (False, False, True)


def test_opening_a_page_does_not_count_as_online(db):
    join(ANA)
    ask(ANA)
    assert community_online._seen == {}


# -- everyone, when it opens -------------------------------------------------------------------
def crowd(db, n, club=81):
    fans = [{**person(1, f"Fan{i}", club), "id": f"00000000-0000-4000-8000-{i:012d}"} for i in range(n)]
    db.users |= {f["id"]: f for f in fans}
    return fans


def test_opening_it_invites_everyone_with_a_club_once(db):
    set_stage(db, "admins")
    open_to("everyone")
    assert invites(db) == {(ANA["id"], 81): None, (BEN["id"], 57): None}  # Cat, Mo, Eve and Ada have no club
    assert {n["user_id"]: (n["title"], n["read_at"], n["link"]) for n in notices(db)} == {
        ANA["id"]: ("Join the Barça community?", None, "/community"), BEN["id"]: ("Join the Arsenal community?", None, "/community"),
    }  # fmt: skip
    assert db.tables["chat_members"] == []
    run = last_job()
    assert (run["state"], run["detail"]) == ("ok", "Community opened to everyone: 2 people invited")
    assert not any(r["key"] == community_invites.TO_DO for r in db.tables["notifier_state"])
    # The question in the app is the same invitation.
    assert ask(ANA)["invitation"] and len(of(db, ANA)) == 1


def test_closing_and_opening_again_sends_nothing_twice(db):
    set_stage(db, "admins")
    open_to("everyone")
    reply(BEN, "not_now", 57)
    open_to("admins")
    assert all(n["dismissed_at"] and n["read_at"] for n in notices(db))
    assert as_user(ANA).get("/api/v1/notifications/").json() == {"notifications": [], "unread": 0}
    before = json.dumps(notices(db))
    open_to("everyone")
    assert json.dumps(notices(db)) == before and last_job()["detail"] == "Community opened to everyone: 0 people invited"
    assert ask(ANA)["invitation"] and ask(BEN, 57)["invitation"] is None  # only who hasn't answered is asked


@pytest.mark.parametrize(("before", "after", "gone"), [("admins", "moderators", False), ("moderators", "admins", True), ("admins", "admins", False)])
def test_notifications_go_away_only_when_fewer_people_can_see_it(db, before, after, gone):
    ada = db.users[ADA["id"]] = person(5, "Ada", 81, role="admin")
    set_stage(db, before)
    ask(ada, picked=True)
    other = {**of(db, ada)[0], "id": 999, "kind": "result", "dedupe_key": "result:1"}
    db.tables["notifications"].append(other)
    open_to(after)
    assert bool(of(db, ada)[0]["dismissed_at"]) is gone
    assert other["dismissed_at"] is None  # only invitations, never other notifications
    assert last_job() is None  # nobody else is invited before it opens to everyone


def test_members_and_closed_rooms_and_the_invited_are_skipped(db):
    set_stage(db, "everyone")
    fans = crowd(db, 3)
    bayern = crowd(db, 5, 5)[3:]
    db.users |= {f["id"]: f for f in fans}
    db.tables["chat_members"].append({"room_id": BARCA, "user_id": fans[0]["id"]})
    db.tables["chat_members"].append({"room_id": BAYERN, "user_id": fans[1]["id"]})  # another club's room
    db.tables["chat_rooms"][2]["state"] = "closed"
    db.users[CAT["id"]] = person(3, "Cat", 760)  # a national team has no room
    ask(ANA), reply(ANA, "not_now")
    open_to("everyone")
    assert {u for u, _ in invites(db)} == {ANA["id"], BEN["id"], fans[1]["id"], fans[2]["id"]} and bayern
    assert last_job()["detail"] == "Community opened to everyone: 3 people invited"


def test_it_works_in_steps_with_pauses(db):
    set_stage(db, "admins")
    crowd(db, 250)
    open_to("everyone")
    assert db.pages == [1, 2, 3] and db.pauses == [community_invites.PAUSE_SECONDS] * 2
    assert len(invites(db)) == len(notices(db)) == 252
    assert last_job()["detail"] == "Community opened to everyone: 252 people invited"


def test_a_restart_halfway_goes_on_and_nobody_gets_two(db, football, monkeypatch):
    set_stage(db, "admins")
    crowd(db, 250)

    class Killed(BaseException):
        """The process ends: nothing after it runs."""

    def sleep(seconds):
        raise Killed

    monkeypatch.setattr(community_invites.time, "sleep", sleep)
    with pytest.raises(BaseException):  # noqa: B017, PT011
        open_to("everyone")
    first = len(invites(db))
    assert 0 < first < 252 and last_job() is None
    # The new process: the loop looks a minute after the start.
    monkeypatch.setattr(community_invites.time, "sleep", lambda s: None)
    asyncio.run(community_invites.run(football))
    assert len(invites(db)) == len(notices(db)) == 252
    assert len({(n["user_id"], n["dedupe_key"]) for n in notices(db)}) == 252
    assert last_job()["detail"] == "Community opened to everyone: 252 people invited"  # with those before the restart


def test_closing_it_halfway_stops_the_job(db, monkeypatch):
    set_stage(db, "admins")
    crowd(db, 250)
    monkeypatch.setattr(community_invites.time, "sleep", lambda s: set_stage(db, "admins"))
    open_to("everyone")
    assert db.pages == [1] and len(invites(db)) == 96  # four of the first 100 have no club
    assert all(n["dismissed_at"] for n in notices(db))
    assert last_job()["detail"] == "Stopped: Community isn’t open to everyone any more"


def test_a_failure_shows_on_admin_and_is_tried_again(db, football, monkeypatch):
    set_stage(db, "admins")
    real = db.auth.admin.list_users
    db.auth.admin.list_users = lambda **k: 1 / 0
    open_to("everyone")
    assert (last_job()["state"], last_job()["detail"]) == ("failed", "Stopped halfway (ZeroDivisionError), trying again in 10 minutes")
    db.auth.admin.list_users = real
    asyncio.run(community_invites.run(football))
    assert last_job()["state"] == "ok" and len(invites(db)) == 2


def test_no_club_list_is_a_failure_not_a_finished_job(db, football, monkeypatch):
    set_stage(db, "admins")
    monkeypatch.setattr(type(football), "onboarding_catalog", lambda self: asyncio.sleep(0, []))
    open_to("everyone")
    assert last_job()["state"] == "failed" and any(r["key"] == community_invites.TO_DO for r in db.tables["notifier_state"])


def test_nothing_changes_if_the_note_for_the_job_cannot_be_saved(db, monkeypatch):
    set_stage(db, "admins")
    monkeypatch.setattr(community_invites, "_note", lambda sent: 1 / 0)
    assert as_user(ADA).put(ADMIN, json={"visible_to": "everyone"}).status_code == 503
    assert db.tables["chat_settings"][0]["visible_to"] == "admins"


def test_the_loop_looks_a_minute_after_the_start_and_every_ten_minutes(db, football, monkeypatch):
    calls = []

    async def sleep(seconds, result=None):
        if not seconds:
            return result
        calls.append(seconds)
        if len(calls) >= 3:
            raise asyncio.CancelledError

    monkeypatch.setattr(community_invites.asyncio, "sleep", sleep)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(community_invites.invites_loop(football))
    assert calls == [60, 600, 600] and db.loop_calls == 0
    assert invites(db) == {} and last_job() is None  # open to everyone, but there was nothing to do


def test_only_one_run_at_a_time(db, football):
    community_invites.opening()
    with community_invites._one_at_a_time:
        asyncio.run(community_invites.run(football))
    assert invites(db) == {}


def test_admin_shows_the_job_and_what_people_answered(db):
    set_stage(db, "admins")
    open_to("everyone")
    reply(ANA, "join"), reply(BEN, "not_now", 57)
    assert as_user(ADA).get(ADMIN).json()["invitations"] == {"sent": 2, "joined": 1, "not_now": 1}
    job = next(j for j in as_user(ADA).get("/api/v1/admin/jobs").json()["jobs"] if j["name"] == jobs.INVITES)
    assert (job["name"], job["label"], job["enabled"], job["state"]) == ("community_invites", "Community invitations", True, "ok")


def test_the_number_of_unread_messages_comes_with_it(db):
    for user in (ANA, BEN):
        join(user)
    seen(CAT, post(BEN).json()["id"], GENERAL)  # she is in no club room, and Ana has never opened General
    post(BEN), post(BEN, room=BARCA), post(BEN, room=BARCA)
    assert [[ask(user, club=None)[k] for k in ("unread", "unread_room")] for user in (ANA, BEN, CAT)] == [[2, BARCA], [0, None], [1, GENERAL]]
