"""Asking for a room for a club that isn't in our team list: who may, the club's name, the limits, and what admins decide."""

import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.core.rate_limit import RateLimiter
from app.routers import community as community_router
from app.services import community_requests
from app.services.community_requests import club_key
from tests.test_community import (  # noqa: F401 (db, football and realtime are fixtures)
    ADA, ANA, BARCA, BEN, CAT, CLOSED, CLUBS, MO, SYLHET, URL, as_user, db, football, join, mute, person, realtime, rooms, set_stage,
)  # fmt: skip
from tests.test_community_moderation import ADMIN, EVE, LOG, moderating  # noqa: F401 (moderating is a fixture)

REAL_LIMITER = community_router.request_limiter  # the tests use another
HAS_ROOM = "already has a room. People find it with the search."


def ask(user, name="Mohammedan SC"):
    return as_user(user).post(f"{URL}/requests", json={"name": name})


def take_back(user, request_id):
    return as_user(user).delete(f"{URL}/requests/{request_id}")


def own(user):
    return as_user(user).get(URL).json()["requests"]


def requested():
    resp = as_user(ADA).get(f"{ADMIN}/requests")
    assert resp.status_code == 200, resp.text
    return resp.json()["requests"]


def decide(user=ADA, decision="approved", key="mohammedan sc", **name):
    return as_user(user).put(f"{ADMIN}/requests", json={"key": key, "decision": decision, **name})


def said(resp):
    return resp.status_code, resp.json()["detail"]


def decisions(db):
    return [r["decision"] for r in db.tables["chat_requests"]]


# -- the name --------------------------------------------------------------------------------
@pytest.mark.parametrize("one, other", [
    ("Al-Nassr F.C.", "al  nassr"), ("São Paulo", "sao paulo fc"), ("Queen’s Park", "Queens Park"), ("AFC Wimbledon", "Wimbledon"),
    ("মোহামেডান এসসি", " মোহামেডান   এসসি "), ("আবাহনী এফসি", "আবাহনী"),
    ("ব্রাদার্স\u200c ইউনিয়ন", "ব্রাদার্স ইউনিয়ন"),  # with an invisible joiner, and য় as one character or two
])  # fmt: skip
def test_the_same_club_written_in_two_ways(one, other):
    assert club_key(one) == club_key(other) != ""


@pytest.mark.parametrize("one, other", [
    ("Barcelona SC", "FC Barcelona"), ("Mohammedan SC", "Mohammedan"), ("Inter", "Inter Miami"), ("Real 1", "Real 2"),
    ("আবাহনী", "মোহামেডান"), ("ঢাকা", "ঢাকি"),  # they differ only in a vowel sign
])  # fmt: skip
def test_different_clubs(one, other):
    assert club_key(one) != club_key(other)


def test_a_name_that_is_only_the_word_for_a_football_club_is_still_a_name():
    assert (club_key("FC"), club_key("!?"), club_key("Dhaka ⚽️")) == ("fc", "", "dhaka")


@pytest.mark.parametrize("name, detail", [
    ("", "Write the club’s name first."), ("  \n ", "Write the club’s name first."), ("🏟️!", "Write the club’s name first."), ("\u200d\u200d", "Write the club’s name first."),
    ("X", "A club’s name has 2 to 60 characters."), ("x" * 61, "A club’s name has 2 to 60 characters."),
    ("fuck FC", "This name has a word that isn’t allowed here. Please change it and try again."),
])  # fmt: skip
def test_a_name_that_is_refused(db, name, detail):
    assert said(ask(ANA, name)) == (422, detail)
    assert db.tables["chat_requests"] == []


def test_a_name_is_saved_on_one_line_without_characters_that_change_how_it_looks(db):
    assert ask(ANA, "  Dhaka\n\u202e  XI\u200b ").json()["request"]["name"] == "Dhaka XI"
    joined = "ব্রাদার্স\u200c ইউনিয়ন"  # this one belongs to the word
    assert ask(ANA, joined).json()["request"]["name"] == joined
    assert ask(ANA, "x" * 60).status_code == 200


# -- asking ----------------------------------------------------------------------------------
def test_ask_and_see_your_own_open_requests(db):
    resp = ask(ANA)
    assert resp.status_code == 200, resp.text
    first = resp.json()["request"]
    assert resp.json()["rooms"] == [] and set(first) == {"id", "name", "created_at"} and first["name"] == "Mohammedan SC"
    second = ask(ANA, "আবাহনী লিমিটেড ঢাকা").json()["request"]
    ask(BEN, "Dhaka XI")
    assert own(ANA) == [second, first]
    assert [r["name"] for r in own(BEN)] == ["Dhaka XI"] and own(CAT) == []
    assert len(db.tables["chat_rooms"]) == 8 and db.loop_calls == 0


def test_one_open_request_per_person_and_club(db):
    ask(ANA)
    assert said(ask(ANA, "mohammedan s.c.")) == (409, "You have already asked for this club.")
    assert ask(BEN, "Mohammedan  Sc").status_code == 200
    decide(decision="declined")
    assert ask(ANA).status_code == 200  # again after a decision


def test_take_a_request_back(db):
    mine, others = ask(ANA).json()["request"]["id"], ask(BEN).json()["request"]["id"]
    gone = (404, "That request is no longer there.")
    assert said(take_back(ANA, others)) == gone and len(db.tables["chat_requests"]) == 2
    assert take_back(ANA, mine).status_code == 204 and own(ANA) == []
    assert said(take_back(ANA, mine)) == gone
    decide(decision="declined")
    assert said(take_back(BEN, others)) == gone and decisions(db) == ["declined"]


@pytest.mark.parametrize("name, room", [
    ("Barça", BARCA), ("barcelona", BARCA), ("F.C. BARCELONA", BARCA), ("sylhet strikers fc", SYLHET), ("Arsenal", None), ("ars", None),
])  # fmt: skip
def test_a_club_with_a_room_is_offered_instead(db, name, room):
    answer = ask(CAT, name).json()
    assert answer["request"] is None and db.tables["chat_requests"] == []
    search = {BARCA: "barca", SYLHET: "sylhet", None: "arsenal"}[room]
    assert answer["rooms"] == list(rooms(CAT, search=search).values())  # as the search shows it
    assert [r["id"] for r in answer["rooms"]] == [room] and (room or answer["rooms"][0]["club_id"] == 57)


def test_two_clubs_with_the_same_short_form_are_both_offered(db):
    assert [r["club_id"] for r in ask(CAT, "FCB").json()["rooms"]] == [81, 5]


def test_national_teams_arent_clubs_in_our_list(db):
    assert ask(ANA, "Spain").json()["request"]["name"] == "Spain"


def test_a_closed_room_isnt_offered(db):
    assert said(ask(ANA, "Closed United")) == (409, "“Closed United” has a room, but it is closed.")
    assert ask(ADA, "Closed United").json()["rooms"][0]["id"] == CLOSED  # admins can open it again


def test_three_new_requests_a_day(db):
    limit = (429, "You can ask for 3 clubs a day. Try again tomorrow.")
    ids = [ask(ANA, f"Club {i}").json()["request"]["id"] for i in range(3)]
    assert said(ask(ANA, "Club 3")) == limit
    assert said(ask(ANA, "Club 1")) == (409, "You have already asked for this club.")
    assert ask(ANA, "Barça").json()["rooms"] and ask(BEN, "Club 3").status_code == 200
    decide(key="club 0", decision="declined")
    assert said(ask(ANA, "Club 3")) == limit  # a decided one still counts
    take_back(ANA, ids[1])
    assert ask(ANA, "Club 3").status_code == 200
    for r in db.tables["chat_requests"]:
        r["created_at"] = (datetime.now(timezone.utc) - timedelta(hours=24, minutes=1)).isoformat()
    assert ask(ANA, "Club 4").status_code == 200


def test_asking_and_taking_back_many_times(db, monkeypatch):
    monkeypatch.setattr(community_router, "request_limiter", RateLimiter(3, 600))
    assert ask(ANA, "x").status_code == 422  # doesn't count
    i = ask(ANA).json()["request"]["id"]
    assert take_back(ANA, i).status_code == 204 and ask(ANA).status_code == 200
    for resp in (ask(ANA, "Other"), take_back(ANA, 1)):
        assert said(resp) == (429, "Too many requests at once. Try again in a few minutes.")
    assert ask(BEN).status_code == 200


def test_the_real_limit():
    assert (REAL_LIMITER.limit, REAL_LIMITER.window_seconds) == (10, 600)


def test_a_muted_person_cant_ask_but_can_take_back(db):
    i = ask(ANA).json()["request"]["id"]
    mute(db, ANA)
    for name in ("Dhaka XI", "Barça"):
        assert said(ask(ANA, name)) == (403, "A moderator has paused your commenting. You can post again in about 3 hours.")
    assert take_back(ANA, i).status_code == 204


def test_without_the_database(db):
    db.fail = "down"
    for resp in (ask(ANA), take_back(ANA, 1), decide()):
        assert said(resp) == (503, "Community isn't available right now. Please try again in a moment.")


# -- for admins ------------------------------------------------------------------------------
def test_each_club_once_with_how_many_people_asked_and_when(db):
    ask(CAT, "Dhaka XI")
    for user, name in ((ANA, "mohammedan s.c."), (BEN, "Mohammedan SC"), (CAT, "Mohammedan SC"), (EVE, "MOHAMMEDAN SC")):
        ask(user, name)
    ask(MO, "আবাহনী")
    for i, r in enumerate(db.tables["chat_requests"]):
        r["created_at"] = f"2026-12-2{i}T10:00:00+00:00"
    assert requested() == [
        {
            "key": "mohammedan sc", "name": "Mohammedan SC", "other_names": ["mohammedan s.c.", "MOHAMMEDAN SC"], "people": 4,
            "first_asked_at": "2026-12-21T10:00:00+00:00", "last_asked_at": "2026-12-24T10:00:00+00:00",
        },
        {"key": "dhaka xi", "name": "Dhaka XI", "other_names": [], "people": 1, "first_asked_at": "2026-12-20T10:00:00+00:00", "last_asked_at": "2026-12-20T10:00:00+00:00"},
        {"key": "আবাহনী", "name": "আবাহনী", "other_names": [], "people": 1, "first_asked_at": "2026-12-25T10:00:00+00:00", "last_asked_at": "2026-12-25T10:00:00+00:00"},
    ]  # fmt: skip


def test_more_than_a_thousand_requests(db):
    db.tables["chat_requests"] = [{"id": i, "user_id": str(i), "name": "Big", "name_key": "big", "decision": None, "created_at": "x"} for i in range(1, 1202)]
    assert requested()[0]["people"] == 1201


def test_approving_makes_the_room_and_tells_everyone_who_asked(db, realtime):
    ask(ANA, "mohamedan sc"), ask(BEN, "Mohamedan SC"), ask(CAT, "Dhaka XI")
    resp = decide(key="mohamedan sc", name=" Mohammedan  SC ")
    assert resp.status_code == 200, resp.text
    room = resp.json()["room_id"]
    made = db.tables["chat_rooms"][-1]
    assert {k: made[k] for k in ("id", "kind", "state", "club_id", "name", "name_key")} == {
        "id": room, "kind": "club", "state": "open", "club_id": None, "name": "Mohammedan SC", "name_key": "mohammedan sc",
    }  # fmt: skip
    assert db.tables["chat_members"] == []  # nobody joins by itself
    assert decisions(db) == ["approved", "approved", None] and own(ANA) == [] and [c["name"] for c in requested()] == ["Dhaka XI"]
    assert [(n["user_id"], n["kind"], n["title"], n["body"], n["data"]) for n in db.tables["notifications"]] == [
        (user["id"], "account", "Your Community room is open",
         f"You asked for a room for “{asked}”. The room “Mohammedan SC” is open now. You aren’t in it yet: join it to write there.", {"room_id": room})
        for user, asked in ((ANA, "mohamedan sc"), (BEN, "Mohamedan SC"))
    ]  # fmt: skip
    assert [(e["actor_id"], e["action"], e["room_name"], e["target_user_id"]) for e in db.tables["moderation_log"]] == [(ADA["id"], "request_approved", "Mohammedan SC", None)]
    assert as_user(ADA).get(LOG).json()["entries"][0]["room_name"] == "Mohammedan SC"
    assert join(CAT, room).status_code == 200 and rooms(BEN, search="mohammedan")[room]["name"] == "Mohammedan SC"
    assert ask(CAT, "Mohammedan S.C.").json()["rooms"][0]["id"] == room


def test_approving_without_a_name_takes_the_spelling_used_most(db):
    ask(ANA, "মোহামেডান এসসি")
    key = requested()[0]["key"]
    assert decide(key=key).status_code == 200
    assert (db.tables["chat_rooms"][-1]["name"], db.tables["chat_rooms"][-1]["name_key"]) == ("মোহামেডান এসসি", key)


def test_declining_makes_no_room_and_tells_everyone_who_asked(db):
    ask(ANA), ask(BEN)
    assert decide(decision="declined", name="Something else").json() == {"room_id": None}
    assert len(db.tables["chat_rooms"]) == 8 and decisions(db) == ["declined"] * 2 and requested() == []
    notices = db.tables["notifications"]
    assert [n["user_id"] for n in notices] == [ANA["id"], BEN["id"]]
    assert (notices[0]["title"], notices[0]["data"]) == ("About your Community request", {}) and "“Mohammedan SC”. We won’t open one for now." in notices[0]["body"]
    assert [(e["action"], e["room_name"]) for e in db.tables["moderation_log"]] == [("request_declined", "Mohammedan SC")]


@pytest.mark.parametrize("name, detail", [
    ("Sylhet Strikers FC", f"“Sylhet Strikers” {HAS_ROOM}"), ("Barcelona", f"“Barça” {HAS_ROOM}"), ("arsenal", f"“Arsenal” {HAS_ROOM}"),
    ("Closed United", "“Closed United” already has a room. It is closed: you can open it again under “Rooms”."),
])  # fmt: skip
def test_a_corrected_name_that_has_a_room_makes_no_second_one(db, name, detail):
    ask(ANA)
    before = json.dumps(db.tables, default=str)
    assert said(decide(name=name)) == (409, detail)
    assert json.dumps(db.tables, default=str) == before


def test_a_club_that_came_into_our_list_after_it_was_asked_for(db, football, monkeypatch):
    ask(ANA)

    async def catalog():
        return CLUBS + [{"id": 900, "name": "Mohammedan SC", "short_name": None, "tla": None, "league": "New"}]

    monkeypatch.setattr(football, "onboarding_catalog", catalog)
    assert said(decide()) == (409, f"“Mohammedan SC” {HAS_ROOM}")
    assert ask(BEN).json()["rooms"][0]["club_id"] == 900


@pytest.mark.parametrize("name", ["", "x", "fuck"])
def test_a_corrected_name_has_the_same_rules(db, name):
    ask(ANA)
    assert decide(name=name).status_code == 422 and decisions(db) == [None]


@pytest.mark.parametrize("body", [{}, {"key": "x"}, {"key": "x", "decision": "maybe"}, {"key": "x", "decision": "approved", "more": 1}])
def test_only_the_two_decisions(db, body):
    assert as_user(ADA).put(f"{ADMIN}/requests", json=body).status_code == 422


def test_only_admins_decide(db):
    ask(ANA)
    for user in (ANA, MO):
        assert said(decide(user)) == (403, "Admin privileges required.")
    db.users[ADA["id"]] = person(5, "Ada")  # no longer an admin, but the sign-in is up to a minute old
    assert said(decide()) == (403, "Admin privileges required.")
    assert decisions(db) == [None] and db.tables["moderation_log"] == [] == db.tables["notifications"]


NOBODY = (404, "Nobody asks for this club any more, or another admin has decided.")


def test_nothing_to_decide(db):
    i = ask(ANA).json()["request"]["id"]
    take_back(ANA, i)
    assert said(decide()) == NOBODY == said(decide(decision="declined"))
    assert db.tables["moderation_log"] == [] == db.tables["notifications"] and len(db.tables["chat_rooms"]) == 8


def test_two_admins_decide_at_the_same_moment(db, monkeypatch):
    ask(ANA)
    seen = community_requests.overview()
    decide(decision="declined")
    monkeypatch.setattr(community_requests, "overview", lambda: seen)  # the second one still saw it
    assert said(decide()) == NOBODY
    assert decisions(db) == ["declined"] and len(db.tables["chat_rooms"]) == 8
    assert len(db.tables["moderation_log"]) == 1 == len(db.tables["notifications"])


def test_two_admins_make_the_same_room_at_the_same_moment(db):
    ask(ANA), ask(BEN, "Mohammedan")
    listed = db.functions["chat_room_list"]
    old = listed(db.tables, {})
    decide()
    db.functions["chat_room_list"] = lambda tables, params: old  # the second one didn't see the new room yet
    assert said(decide(key="mohammedan", name="Mohammedan SC")) == (409, f"“Mohammedan SC” {HAS_ROOM}")
    assert decisions(db) == ["approved", None] and len(db.tables["moderation_log"]) == 1 == len(db.tables["notifications"])


def test_if_the_room_cant_be_made_the_requests_stay_open(db, monkeypatch):
    ask(ANA)
    real = db.table

    def table(name):
        query = real(name)
        if name == "chat_rooms":
            query.insert = lambda row: (_ for _ in ()).throw(httpx.ConnectError("down"))
        return query

    monkeypatch.setattr(db, "table", table)
    assert decide().status_code == 503
    assert decisions(db) == [None] and db.tables["notifications"] == []


def test_people_who_cant_see_community_any_more_hear_nothing(db):
    ask(ANA), ask(MO), ask(EVE), ask(ADA)
    for stage, key, told in (("moderators", "mohammedan sc", [MO, EVE, ADA]), ("admins", "dhaka xi", [ADA])):
        set_stage(db, stage)
        db.tables["notifications"].clear()
        assert decide(key=key).status_code == 200
        assert [n["user_id"] for n in db.tables["notifications"]] == [u["id"] for u in told]
        set_stage(db, "everyone")
        ask(ANA, "Dhaka XI"), ask(MO, "Dhaka XI"), ask(ADA, "Dhaka XI")


def test_a_failed_notice_changes_nothing_for_the_admin(db, monkeypatch, caplog):
    ask(ANA)
    monkeypatch.setattr(community_requests.account_list, "by_id", lambda *_: 1 / 0)
    assert decide().status_code == 200 and decisions(db) == ["approved"] and "nobody was told" in caplog.text


def test_only_admins_see_the_requests_and_the_overview_doesnt_repeat_them(db):
    ask(ANA)
    for user in (ANA, MO):
        assert said(as_user(user).get(f"{ADMIN}/requests")) == (403, "Admin privileges required.")
    assert [r["name"] for r in requested()] == ["Mohammedan SC"]
    assert "requests" not in as_user(ADA).get(ADMIN).json()


def test_no_id_or_email_and_never_who_asked(db):
    texts = [ask(user).text for user in (ANA, BEN)] + [as_user(ANA).get(URL).text, as_user(ADA).get(f"{ADMIN}/requests").text, decide().text]
    for text in texts:
        assert "@" not in text and not any(u["id"] in text or u["user_metadata"]["full_name"] in text for u in (ANA, BEN))
    assert "Ada" not in json.dumps(db.tables["notifications"]) and ADA["id"] not in json.dumps(db.tables["notifications"])
