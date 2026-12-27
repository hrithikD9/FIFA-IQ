"""Community: "is typing": who may, who hears it, when it switches itself off, and that nothing is stored."""

import json

import pytest

from app.core.rate_limit import RateLimiter
from app.routers import community as community_router
from app.services import community, community_live, community_online
from tests.test_community import (  # noqa: F401 (db, football and realtime are fixtures)
    ADA, ANA, BARCA, BEN, CAT, CLOSED, GENERAL, MO, PEOPLE, SETTING, SEVILLA, URL, as_user, channel, db, football, hide, join, mute, post, read, realtime, rooms, set_stage,
)  # fmt: skip

REAL_LIMIT = (community_router.typing_limiter.limit, community_router.typing_limiter.window_seconds)


def typing(user, room=GENERAL):
    return as_user(user).post(f"{URL}/rooms/{room}/typing")


def online(*users, room=BARCA):
    for u in users:
        community_online.seen(u["id"], {room})


@pytest.fixture
def heard(realtime):
    """What the listeners of the rooms get for "is typing" since the last time: [(channel, {key: name})]."""

    def hear():
        realtime.sent.clear()
        community_live.flush()
        assert {m["event"] for m in realtime.sent} <= {"update"}
        return [(m["topic"], m["payload"]["typing"]) for m in realtime.sent if "typing" in m["payload"]]

    return hear


def key(user, room=GENERAL):
    return rooms(user)[room]["you"]


def test_the_listeners_of_the_room_hear_it_and_nothing_is_stored(db, realtime, heard):
    online(ANA, BEN), key(ANA)
    before = json.dumps(db.tables, default=str)
    resp = typing(ANA)
    assert (resp.status_code, resp.content) == (204, b"")
    assert heard() == [(channel(db, GENERAL), {key(ANA): "Ana"})]
    [event] = realtime.sent
    assert event["private"] is True and set(event["payload"]) == {"messages", "removed", "restored", "reactions", "typing"}
    assert json.dumps(db.tables, default=str) == before
    assert heard() == []  # once


def test_several_people_are_one_live_message(db, heard, realtime):
    online(ANA, BEN, CAT)
    typing(ANA), typing(BEN), typing(ANA)
    assert heard() == [(channel(db, GENERAL), {key(ANA): "Ana", key(BEN): "Ben"})]


def test_a_key_is_not_the_id_and_another_one_in_each_room(db):
    join(ANA)
    keys = {key(u, r) for u in (ANA, BEN) for r in (GENERAL, BARCA)}
    assert len(keys) == 4 and all(len(k) == 16 and k not in u for k in keys for u in PEOPLE)
    assert read(ANA).json()["room"]["you"] == key(ANA)  # the same everywhere


def test_a_message_ends_it_in_the_same_live_message(db, realtime, heard):
    online(ANA, BEN)
    typing(ANA)
    community_live.flush()
    post(ANA, "Here it is")
    assert heard() == [(channel(db, GENERAL), {key(ANA): None})]
    assert [m["body"] for m in realtime.sent[0]["payload"]["messages"]] == ["Here it is"]
    post(BEN)  # who wasn't typing
    assert heard() == []


def test_a_hidden_profile_is_neutral(db, heard):
    online(ANA, BEN)
    hide(db, ANA)
    typing(ANA)
    assert heard() == [(channel(db, GENERAL), {key(ANA): "Fan 1111"})]


@pytest.mark.parametrize("why, room, status", [
    ("not in the club room", BARCA, 409), ("read-only", SEVILLA, 409), ("closed", CLOSED, 409), ("no such room", 999, 404), ("muted", GENERAL, 403),
])  # fmt: skip
def test_only_who_may_write_there(db, heard, why, room, status):
    online(ANA, BEN)
    if why == "muted":
        mute(db, ANA)
    if why == "read-only":
        join(ANA, SEVILLA)
    assert typing(ANA, room).status_code == status == post(ANA, room=room).status_code
    assert heard() == []


def test_a_member_in_a_club_room(db, heard):
    join(ANA), join(BEN)
    rooms(ANA), rooms(BEN)
    typing(ANA, BARCA)
    assert heard() == [(channel(db, BARCA), {key(ANA, BARCA): "Ana"})]


def test_writing_in_one_room_doesnt_count_for_another(db, heard):
    online(ANA, BEN)
    assert typing(ANA).status_code == 204
    assert typing(ANA, BARCA).status_code == 409  # asked again, although she was just checked


@pytest.mark.parametrize("people, sent", [(0, False), (1, False), (2, True), (20, True), (21, False), (300, False)])
def test_not_alone_and_not_with_many_listeners(db, heard, people, sent):
    for n in range(people):
        community_online.seen(f"someone-{n}", set())
    typing(ANA)
    assert bool(heard()) is sent


def test_not_while_nobody_knows_who_is_online(db, heard, monkeypatch):
    online(ANA, BEN)
    monkeypatch.setattr(community_online, "_started", community_online.time.monotonic())
    typing(ANA)
    assert heard() == []


def test_pages_in_a_room_with_many_people_dont_send_it(db):
    join(ANA)
    for n in range(20):
        community_online.seen(f"someone-{n}", {BARCA} if n < 19 else set())
    found = rooms(ANA)  # she is one of them
    assert (found[GENERAL]["online"], found[GENERAL]["typing"]) == (21, False)
    assert (found[BARCA]["online"], found[BARCA]["typing"]) == (20, True)


def test_switched_off_at_once(db, heard):
    online(ANA, BEN)
    typing(ANA)
    assert heard()
    assert as_user(ADA).put(SETTING, json={"typing": False}).status_code == 200
    assert typing(ANA).status_code == 204 and heard() == [] and rooms(ANA)[GENERAL]["typing"] is False
    as_user(ADA).put(SETTING, json={"typing": True})
    typing(ANA)
    assert heard() and rooms(ANA)[GENERAL]["typing"] is True


def test_closing_community_counts_at_once(db, heard):
    online(ANA, BEN)
    typing(ANA)
    as_user(ADA).put(SETTING, json={"visible_to": "admins"})
    community_live.flush()
    assert typing(ANA).status_code == 404 and heard() == []


def test_the_database_is_asked_once_in_half_a_minute(db, monkeypatch):
    online(ANA, BEN)
    now = [1000.0]
    monkeypatch.setattr(community.time, "monotonic", lambda: now[0])
    monkeypatch.setattr(community_online, "_started", 0)
    monkeypatch.setattr(community_online, "_seen", {u["id"]: (1000.0, set()) for u in (ANA, BEN)})
    asked = []
    table = db.table
    monkeypatch.setattr(db, "table", lambda name: asked.append(name) or table(name))
    typing(ANA)
    first = len(asked)
    for _ in range(9):
        now[0] += 3
        assert typing(ANA).status_code == 204
    assert 0 < first == len(asked)
    mute(db, ANA)
    now[0] += 3
    assert typing(ANA).status_code == 403


def test_the_limit(db, monkeypatch):
    assert REAL_LIMIT == (30, 60)
    monkeypatch.setattr(community_router, "typing_limiter", RateLimiter(2, 60))
    assert [typing(ANA).status_code for _ in range(3)] == [204, 204, 429] and typing(BEN).status_code == 204


@pytest.mark.parametrize("stage, status", [("everyone", 204), ("moderators", 404)])
def test_people_who_cant_see_community(db, stage, status):
    set_stage(db, stage)
    assert typing(ANA).status_code == status and typing(MO).status_code == 204
