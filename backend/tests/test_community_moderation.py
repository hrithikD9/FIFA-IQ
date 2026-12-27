"""Moderating Community: reported messages, remove, keep, mute, a room's state, notices and the log. The rules are those for comments."""

import json
import re
from types import SimpleNamespace

import httpx
import pytest

from app.main import app
from app.routers import admin as admin_router
from app.services import account_list, community_live, community_moderation, hidden_profiles, mutes
from tests.test_community import (  # noqa: F401 (db, football and realtime are fixtures)
    ADA, ANA, BARCA, BEN, CAT, CLOSED, GENERAL, INTER, MO, PEOPLE, SETTING, SYLHET, URL, answer, as_user, bodies, card, channel, database_error, db, football, hide, join, mute, one,
    person, post, react, read, realtime, report, rooms, set_stage,
)  # fmt: skip

ADMIN = "/api/v1/admin/community"
LOG = "/api/v1/admin/moderation-log"
EVE = person(6, "Eve", role="moderator")
GONE = (404, "That message is no longer there.")
OWN = (403, "You can't moderate your own messages. Another moderator or an admin decides.")


@pytest.fixture(autouse=True)
def moderating(db, monkeypatch):
    db.users[EVE["id"]] = EVE
    db.tables |= {"notifications": [], "match_comments": []}
    for module in (community_moderation, mutes, hidden_profiles):
        monkeypatch.setattr(module, "supabase", db)
    monkeypatch.setattr(admin_router, "_list_all_users", lambda: list(db.users.values()))
    account_list.forget()
    yield
    account_list.forget()


def reported(user):
    resp = as_user(user).get(f"{ADMIN}/reported")
    assert resp.status_code == 200, resp.text
    return resp.json()["messages"]


def remove(user, message_id):
    return as_user(user).delete(f"{ADMIN}/messages/{message_id}")


def keep(user, message_id):
    return as_user(user).delete(f"{ADMIN}/messages/{message_id}/reports")


def mute_author(user, message_id, hours=24):
    return as_user(user).put(f"{ADMIN}/messages/{message_id}/mute", json={"hours": hours})


def set_state(user, state, room=BARCA):
    return as_user(user).put(f"{ADMIN}/rooms/{room}/state", json={"state": state})


def hidden_message(author=ANA, body="Bad", room=GENERAL):
    i = post(author, body, room).json()["id"]
    for user in [u for u in (ANA, BEN, CAT, EVE) if u is not author][:3]:
        assert report(user, i).status_code == 204
    return i


def log(db):
    return [(e["actor_id"], e["action"], e["target_user_id"], e["chat_message_id"], e["room_name"], e["comment_text"]) for e in db.tables["moderation_log"]]


def notices(db):
    return [(n["user_id"], n["title"], n["body"]) for n in db.tables["notifications"]]


def live(realtime):
    """What open pages get now: (channel, event, payload)."""
    realtime.sent.clear()
    community_live.flush()
    return [(m["topic"], m["event"], m["payload"]) for m in realtime.sent]


def update(**what):
    return {"messages": [], "removed": [], "restored": [], "reactions": {}, **what}


# -- who may -----------------------------------------------------------------------------------
CALLS = [
    ("GET", "/reported", None), ("DELETE", "/messages/1", None), ("DELETE", "/messages/1/reports", None),
    ("PUT", "/messages/1/mute", {"hours": 1}), ("PUT", f"/rooms/{BARCA}/state", {"state": "read_only"}),
]  # fmt: skip


def test_only_moderators_and_only_while_they_can_see_community(db, football):
    hidden_message()
    before = json.dumps(db.tables, default=str)

    def answers(user):
        return {(r.status_code, r.json()["detail"]) for r in (as_user(user).request(m, ADMIN + path, json=body) for m, path, body in CALLS)}

    assert answers(ANA) == {(403, "Moderator privileges required.")}
    set_stage(db, "admins")
    assert answers(MO) == {(404, "Community isn't available.")}
    assert football.asked == 0
    set_stage(db, "everyone")
    assert json.dumps(db.tables, default=str) == before
    set_stage(db, "admins")
    assert [as_user(ADA).request(m, ADMIN + path, json=body).status_code for m, path, body in reversed(CALLS)] == [200, 200, 204, 204, 200]


def test_the_list_of_calls_above_is_complete():
    routes = {(m.upper(), p) for p, methods in app.openapi()["paths"].items() for m in methods if p.startswith(f"{ADMIN}/")}
    for method in ("GET", "PUT"):
        routes.remove((method, f"{ADMIN}/requests"))  # only for admins: test_community_requests.py
    routes = {(m, p) for m, p in routes if "/match-" not in p and "/next-match" not in p}  # the same: test_community_matches.py
    assert routes == {(m, ADMIN + re.sub(r"/rooms/\d+", "/rooms/{room_id}", re.sub(r"/messages/\d+", "/messages/{message_id}", p))) for m, p, _ in CALLS}


# -- reported messages ----------------------------------------------------------------------
def test_the_reported_messages(db):
    for user in (ANA, BEN):
        join(user)
        join(user, SYLHET)
    hidden = hidden_message(ANA, "Bad", BARCA)
    once, twice, _fine = (post(BEN, text, room).json()["id"] for text, room in (("Once", SYLHET), ("Twice", GENERAL), ("Fine", GENERAL)))
    for user, i in ((ANA, twice), (CAT, twice), (ANA, once)):
        report(user, i)
    found = reported(MO)
    assert [(m["id"], m["body"], m["room_id"], m["room_name"], m["author_name"], m["reports"], m["hidden"]) for m in found] == [
        (hidden, "Bad", BARCA, "Barça", "Ana", 3, True),
        (once, "Once", SYLHET, "Sylhet Strikers", "Ben", 1, False),
        (twice, "Twice", GENERAL, "General", "Ben", 2, False),
    ]
    assert set(found[0]) == {
        "id", "room_id", "room_name", "body", "created_at", "author_name", "author_mute", "author_public_id", "author_hidden", "is_mine",
        "reports", "first_reported_at", "last_reported_at", "hidden",
    }  # fmt: skip
    assert found[2]["first_reported_at"] < found[2]["last_reported_at"] < found[1]["last_reported_at"]
    assert db.loop_calls == 0


def test_no_id_or_email_and_never_who_reported(db):
    hidden_message()
    card(MO, 1)  # so that Ana has a public id
    text = as_user(ADA).get(f"{ADMIN}/reported").text
    assert not any(u["id"] in text or u["email"] in text for u in db.users.values())
    assert not any(u["user_metadata"]["full_name"] in text for u in (BEN, CAT, EVE))


def test_moderators_dont_get_their_own_but_admins_do(db):
    a, b = hidden_message(MO), hidden_message(ADA)
    assert [(m["id"], m["is_mine"]) for m in reported(MO)] == [(b, False)]
    assert [(m["id"], m["is_mine"]) for m in reported(EVE)] == [(b, False), (a, False)]
    assert [(m["id"], m["is_mine"]) for m in reported(ADA)] == [(b, True), (a, False)]


def test_the_author_with_a_mute_or_a_hidden_profile(db):
    i = hidden_message()
    author = reported(MO)[0]
    assert (author["author_mute"], author["author_hidden"]) == (None, False)
    mute(db, ANA)
    db.tables["profiles"] = [{"id": ANA["id"], "public_id": "11111111-2222-4333-8444-555555555555"}]
    assert as_user(MO).put(f"/api/v1/admin/profiles/{db.tables['profiles'][0]['public_id']}/hidden").status_code == 204
    (author,) = reported(MO)
    assert author["author_name"] == f"Fan {ANA['id'][:4]}" and author["author_hidden"] and author["author_mute"]["id"] == 1
    assert author["author_public_id"] == db.tables["profiles"][0]["public_id"]
    assert one(MO, i)["author_name"] == author["author_name"]


def test_without_football_data_everything_still_works(db, football, monkeypatch):
    async def down():
        raise httpx.ConnectError("no football data")

    monkeypatch.setattr(football, "onboarding_catalog", down)
    join(ANA)
    i = hidden_message(ANA, room=BARCA)
    assert reported(MO)[0]["room_name"] == "Club room" and remove(MO, i).status_code == 204


def test_reported_messages_unavailable(db):
    db.fail = "down"
    assert as_user(ADA).get(f"{ADMIN}/reported").status_code == 503


# -- remove and keep ------------------------------------------------------------------------
def test_remove(db, realtime):
    join(ANA)
    i = post(ANA, "Bad  \n words", BARCA).json()["id"]
    live(realtime)
    assert remove(MO, i).status_code == 204
    assert live(realtime) == [(channel(db, BARCA), "update", update(removed=[i]))]
    assert db.tables["chat_messages"] == [] and answer(remove(MO, i)) == GONE
    assert log(db) == [(MO["id"], "remove_message", ANA["id"], i, "Barça", "Bad  \n words")]
    assert notices(db) == [(ANA["id"], "Your message was removed", "A moderator removed your message in Barça.\n\nYour message: “Bad words”")]


def test_keep_shows_it_again_to_everyone_at_once(db, realtime):
    i = hidden_message()
    live(realtime)
    assert bodies(CAT) == [] and one(MO, i)["hidden_reports"] == 3
    assert keep(MO, i).status_code == 204
    assert bodies(CAT) == ["Bad"] and one(MO, i)["hidden_reports"] is None
    assert db.tables["chat_reports"] == [] == reported(MO)
    assert live(realtime) == [(channel(db, GENERAL), "update", update(restored=[i]))]
    assert log(db) == [(MO["id"], "keep_message", ANA["id"], i, "General", "Bad")]
    assert notices(db) == []  # as for comments: they were never told that it was hidden


def test_keeping_one_that_wasnt_hidden_sends_nothing(db, realtime):
    i = post(ANA).json()["id"]
    report(BEN, i)
    live(realtime)
    assert keep(MO, i).status_code == 204 and live(realtime) == []
    assert keep(MO, i).status_code == 204 and len(log(db)) == 1  # no reports left: nothing to do, nothing logged
    assert answer(keep(MO, 999)) == GONE


def test_hidden_kept_and_removed_within_a_second(db, realtime):
    i, j = hidden_message(), hidden_message(BEN)
    keep(MO, i)
    keep(MO, j)
    remove(MO, j)
    ((_, _, payload),) = live(realtime)
    assert (payload["removed"], payload["restored"]) == ([j], [i])


def test_your_own_messages(db):
    mine, admins, hidden = post(MO).json()["id"], post(ADA).json()["id"], hidden_message(MO)
    for call in (remove, keep):
        assert answer(call(MO, mine)) == OWN == answer(call(MO, hidden))
    assert log(db) == []
    assert remove(ADA, admins).status_code == 204 and notices(db) == []  # admins can, and get no notice about it
    assert remove(EVE, hidden).status_code == 204 and [n[0] for n in notices(db)] == [MO["id"]]  # another moderator decides


def test_messages_in_a_closed_room_can_still_be_removed(db):
    join(ANA)
    i = hidden_message(ANA, room=BARCA)
    set_state(ADA, "closed")
    assert reported(MO)[0]["id"] == i and remove(MO, i).status_code == 204


def test_the_apps_own_message(db):
    i = post(ANA).json()["id"]
    db.tables["chat_messages"][0]["user_id"] = None
    assert answer(mute_author(MO, i)) == GONE
    assert remove(MO, i).status_code == 204 and notices(db) == []


def test_two_removing_the_same_message_give_one_entry(db, monkeypatch):
    i = post(ANA).json()["id"]
    find = community_moderation._find

    def then_removed(*args):
        found = find(*args)
        db.tables["chat_messages"].clear()
        return found

    monkeypatch.setattr(community_moderation, "_find", then_removed)
    assert answer(remove(MO, i)) == GONE and log(db) == [] == notices(db)


# -- mute ---------------------------------------------------------------------------------------
@pytest.mark.parametrize("hours, lasts", [(1, "1 hour"), (24, "24 hours"), (168, "7 days")])
def test_mute(db, hours, lasts):
    i = post(ANA, "Bad").json()["id"]
    resp = mute_author(MO, i, hours)
    (row,) = db.tables["user_mutes"]
    assert (resp.status_code, resp.json()) == (200, {"id": row["id"], "muted_until": row["muted_until"]})
    assert post(ANA).status_code == 403 and read(ANA).json()["muted_until"] == row["muted_until"]
    assert log(db) == [(MO["id"], "mute", ANA["id"], i, "General", "Bad")] and db.tables["moderation_log"][0]["muted_until"] == row["muted_until"]
    text = f"A moderator has paused your commenting for {lasts}, also in Community. Reports still work.\n\nYour message: “Bad”"
    assert notices(db) == [(ANA["id"], "Your commenting is paused", text)] and db.tables["notifications"][0]["data"] == {"muted_until": row["muted_until"]}
    assert mute_author(ADA, i, 1).status_code == 200 and len(db.tables["user_mutes"]) == 1
    assert [n[1] for n in notices(db)] == ["Your commenting is paused", "Your pause has changed"]


def test_who_cant_be_muted(db):
    moderators, admins, own = post(EVE).json()["id"], post(ADA).json()["id"], post(MO).json()["id"]
    staff = (409, "This person is an admin or a moderator, so they can't be muted.")
    assert answer(mute_author(MO, moderators)) == staff == answer(mute_author(MO, admins)) == answer(mute_author(ADA, moderators))
    assert answer(mute_author(MO, own)) == (409, "You can't mute yourself.")
    assert answer(mute_author(MO, 999)) == GONE and mute_author(MO, own, 5).status_code == 422
    assert db.tables["user_mutes"] == [] == log(db) == notices(db)


def test_only_moderators_see_who_is_muted(db):
    i, j = post(ANA).json()["id"], post(BEN).json()["id"]
    mute(db, ANA)
    assert one(MO, i)["author_mute"]["id"] == 1 == one(ADA, i)["author_mute"]["id"] and one(MO, j)["author_mute"] is None
    assert one(BEN, i)["author_mute"] is None and one(ANA, i)["author_mute"] is None


# -- a room's state ------------------------------------------------------------------------------
def test_a_moderator_makes_a_room_read_only_and_opens_it_again(db, realtime):
    join(ANA)
    i = post(ANA, room=BARCA).json()["id"]
    live(realtime)
    for state in ("read_only", "open"):
        at, realtime.sent[:] = channel(db, BARCA), []
        assert (set_state(MO, state).status_code, set_state(MO, state).json()) == (200, {"state": state})  # the second one changes nothing
        assert [(m["topic"], m["event"], m["payload"]) for m in realtime.sent] == [(at, "moved", {})]  # at once, and once
        assert channel(db, BARCA) == at and read(ANA, BARCA).json()["room"]["state"] == state
        assert post(ANA, room=BARCA).status_code == (409 if state == "read_only" else 201)
    assert react(BEN, i).status_code == 409  # not in the room
    assert log(db) == [(MO["id"], "room_read_only", None, None, "Barça", None), (MO["id"], "room_open", None, None, "Barça", None)]
    assert notices(db) == []


def test_only_admins_close_and_reopen(db, realtime):
    join(ANA)
    only = (403, "Only admins can close a room or open a closed one.")
    assert answer(set_state(MO, "closed")) == only == answer(set_state(MO, "open", CLOSED)) == answer(set_state(MO, "read_only", CLOSED)) == answer(set_state(MO, "closed", CLOSED))
    assert log(db) == [] == realtime.sent
    before = channel(db, BARCA)
    assert set_state(ADA, "closed").status_code == 200
    assert [(m["topic"], m["event"], m["payload"]) for m in realtime.sent] == [(before, "moved", {})] and channel(db, BARCA) != before
    assert answer(read(ANA, BARCA)) == (409, "This room is closed.")
    assert rooms(ADA)[BARCA]["state"] == "closed" and set_state(ADA, "open").status_code == 200 and read(ANA, BARCA).status_code == 200
    assert [e[1] for e in log(db)] == ["room_closed", "room_open"]


def test_general_and_rooms_that_arent_there(db):
    assert set_state(MO, "read_only", GENERAL).status_code == 200 and answer(post(ANA)) == (409, "This room is read-only right now.")
    assert answer(set_state(MO, "open", 999)) == (404, "That room isn't there.") and set_state(MO, "gone", INTER).status_code == 422


def test_a_moderator_cant_open_a_room_that_an_admin_closes_at_that_moment(db, monkeypatch):
    set_state(MO, "read_only")
    real = community_moderation.moderation.logged

    def closed_first(*args):
        db.tables["chat_rooms"][BARCA - 1]["state"] = "closed"
        return real(*args)

    monkeypatch.setattr(community_moderation, "moderation", SimpleNamespace(logged=closed_first))
    assert answer(set_state(MO, "open")) == (409, "Someone else changed this room at the same moment. Look at it again.")
    assert db.tables["chat_rooms"][BARCA - 1]["state"] == "closed" and len(log(db)) == 1


def test_without_realtime_the_state_still_changes(db, realtime):
    realtime.answer = httpx.ConnectError("down")
    assert set_state(MO, "read_only").status_code == 200 and db.tables["chat_rooms"][BARCA - 1]["state"] == "read_only"


# -- the log, notices ---------------------------------------------------------------------------
def test_the_log_for_admins(db):
    i, j = post(ANA, "Bad").json()["id"], post(BEN, "Fine").json()["id"]
    report(CAT, j)
    remove(MO, i), keep(MO, j), mute_author(MO, j, 1), set_state(MO, "read_only"), as_user(ADA).put(SETTING, json={"visible_to": "moderators"})
    entries = as_user(ADA).get(LOG).json()["entries"]
    seen = [(e["action"], (e["target"] or {}).get("name"), e["room_name"], e["comment_text"], e["chat_message_id"]) for e in entries]
    assert seen == [
        ("community_moderators", None, None, None, None),
        ("room_read_only", None, "Barça", None, None),
        ("mute", "Ben", "General", "Fine", j),
        ("keep_message", "Ben", "General", "Fine", j),
        ("remove_message", "Ana", "General", "Bad", i),
    ]
    assert {e["actor"]["name"] for e in entries} == {"Mo", "Ada"}


@pytest.mark.parametrize("call, table, op", [(remove, "chat_messages", "delete"), (keep, "chat_reports", "delete"), (mute_author, "user_mutes", "upsert"), (None, "chat_rooms", "update")])
def test_a_refused_change_leaves_no_entry_notice_or_live_message(db, realtime, monkeypatch, call, table, op):
    i = hidden_message()
    live(realtime)
    query = type(db.table(table))
    real = query.execute

    def execute(self):
        if (self.name, self.op) == (table, op):
            raise database_error("XX000", "no")
        return real(self)

    monkeypatch.setattr(query, "execute", execute)
    resp = call(MO, i) if call else set_state(ADA, "closed")
    assert resp.status_code == 503 and log(db) == [] == notices(db) and live(realtime) == []


def test_nobody_is_told_who_did_it(db, realtime):
    out = []
    i, j, k = (post(ANA, t).json()["id"] for t in ("One", "Two", "Three"))
    for user in (BEN, CAT, EVE):
        report(user, j)
    out += [remove(MO, i), keep(MO, j), mute_author(MO, k), set_state(MO, "read_only", GENERAL)]
    community_live.flush()
    out += [as_user(ANA).get(URL), read(ANA), read(BEN)]
    texts = [r.text for r in out] + [r.content.decode() for r in realtime.requests] + [json.dumps(n) for n in db.tables["notifications"]]
    texts[-1] = texts[-1].replace(ANA["id"], "")
    texts[-2] = texts[-2].replace(ANA["id"], "")
    assert len(db.tables["notifications"]) == 2
    for text in texts:
        assert not any(u in text for u in (*PEOPLE, EVE["id"])) and "Mo" not in text and "@" not in text
