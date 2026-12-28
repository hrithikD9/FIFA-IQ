"""Match rooms in Community: making and deleting one, inviting, the app's own message, the room, the end, and requests to the football data.
The database's part is tested in tests/sql/test_community_match_rooms.sql."""

import asyncio
import json
from datetime import datetime, timedelta, timezone

import pytest

from app.routers.notifications import PREFS
from app.services import community, community_invites, community_live, community_matches, jobs
from app.services.community_matches import decide
from tests.test_community import (  # noqa: F401 (db, football and realtime are fixtures)
    ADA, ANA, BARCA, BEN, CAT, GENERAL, MO, URL, answer, as_user, bodies, card, channel, club_match, database_error, db, football, join, person, post, react, read, realtime, report,
    room_row, rooms, set_stage,
)  # fmt: skip
from tests.test_community_moderation import ADMIN, live, log, moderating, reported, set_state, update  # noqa: F401 (moderating is a fixture)

EL_CLASICO, AJAX = 900100, 678
SOON = timedelta(days=2)
SAID = "There is a chat room for Barça vs Arsenal"


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    monkeypatch.setattr(community_matches, "_listed_at", float("-inf"))
    monkeypatch.setattr(community_matches, "_asked", {})


def now():
    return datetime.now(timezone.utc)


def create(user=ADA, home=81, away=57, **body):
    return as_user(user).post(f"{ADMIN}/match-rooms", json={"home_id": home, "away_id": away, **body})


def delete(room, user=ADA):
    return as_user(user).delete(f"{ADMIN}/match-rooms/{room}")


def ask(user, **params):
    resp = as_user(user).get(f"{URL}/invitation", params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()


def reply(user, room, value):
    return as_user(user).put(f"{URL}/rooms/{room}/invitation", json={"answer": value})


def opened(user, room, upto=0):
    assert as_user(user).put(f"{URL}/rooms/{room}/read", json={"message_id": upto}).status_code == 204


def invited(db):
    return {n["user_id"]: n for n in db.tables["notifications"] if n["kind"] == "community_match_invite"}


def row(db, room):
    return next((r for r in db.tables["chat_rooms"] if r["id"] == room), None)


@pytest.fixture
def match_room(db, football):
    """Barça vs Arsenal in two days: Ana likes the one, Ben the other."""
    football.games = [club_match(EL_CLASICO, 81, 57, SOON)]
    resp = create(match_id=EL_CLASICO)
    assert resp.status_code == 201, resp.text
    football.calls.clear()
    return resp.json()["room_id"]


def at(db, football, room, ago, status="live", **match):
    """It is `ago` after the kick-off, as far as the room and the football data know."""
    football.games = [club_match(EL_CLASICO, 81, 57, now() - ago, status, **match)]
    row(db, room)["kickoff"] = datetime.fromisoformat(football.games[0]["utc_date"].replace("Z", "+00:00")).isoformat()


def check(football):
    return asyncio.run(community_matches.check(football))


# -- choosing the match ----------------------------------------------------------------------------------------
def test_the_clubs_are_ours_and_those_only_in_the_champions_league(db, football):
    teams = as_user(ADA).get(f"{ADMIN}/match-teams").json()["teams"]
    assert [(t["short_name"], t["league"]) for t in teams] == [
        ("Ajax", "Champions League"), ("Arsenal", "Premier League"), ("Barça", "Primera Division"), ("Bayern", "Bundesliga"), ("Inter", "Serie A"), ("Sevilla FC", "Primera Division"),
    ]  # fmt: skip
    assert teams[0]["logo_url"] == "https://crests/678.png"


def test_the_clubs_without_an_answer_about_the_champions_league(db, football, monkeypatch):
    football.down = True
    assert len(as_user(ADA).get(f"{ADMIN}/match-teams").json()["teams"]) == 5

    async def nothing():
        return []

    monkeypatch.setattr(football, "onboarding_catalog", nothing)
    assert as_user(ADA).get(f"{ADMIN}/match-teams").status_code == 503


def find(home=81, away=57):
    return as_user(ADA).get(f"{ADMIN}/next-match", params={"home_id": home, "away_id": away}).json()


def test_the_next_match_between_two_clubs(db, football):
    football.games = [
        club_match(1, 81, 57, -timedelta(hours=4), "live"), club_match(2, 81, 57, -timedelta(hours=1), "finished"), club_match(3, 81, 57, timedelta(hours=1), "cancelled"),
        club_match(6, 57, 81, timedelta(days=30)), club_match(5, 57, 81, timedelta(days=9), raw="SCHEDULED"), club_match(4, 81, 5, timedelta(days=1)),
    ]  # fmt: skip
    found = {"match_id": 5, "kickoff": football.games[4]["utc_date"], "time_known": False, "competition": "Champions League", "home_id": 57, "away_id": 81}
    assert find() == find(57, 81) == {"match": found, "answered": True}
    football.games.append(club_match(7, 81, 57, -timedelta(hours=3), "live"))
    assert (find()["match"]["match_id"], find()["match"]["time_known"]) == (7, True)  # it is on now


def test_no_next_match_or_no_answer(db, football):
    assert find() == {"match": None, "answered": True}
    football.down = True
    assert find() == {"match": None, "answered": False}


# -- making one ----------------------------------------------------------------------------------------------
def test_making_one_from_the_football_data(db, football, realtime):
    football.games = [club_match(EL_CLASICO, 81, 57, SOON)]
    resp = create(home=57, away=81, match_id=EL_CLASICO)  # the football data knows who is at home
    room = resp.json()["room_id"]
    assert (resp.status_code, resp.json()) == (201, {"room_id": room})
    made = row(db, room)
    assert (made["name"], made["external_match_id"], made["match_key"], made["home_team_id"], made["away_team_id"]) == ("Barça vs Arsenal", EL_CLASICO, f"fd:{EL_CLASICO}", 81, 57)
    kickoff = datetime.fromisoformat(football.games[0]["utc_date"].replace("Z", "+00:00")).isoformat()
    barca = {"id": 81, "name": "FC Barcelona", "short_name": "Barça", "logo_url": "https://crests/81.png", "club_colors": "Red / Navy Blue / Orange"}
    arsenal = {"id": 57, "name": "Arsenal FC", "short_name": "Arsenal", "logo_url": "https://crests/57.png", "club_colors": None}
    assert log(db) == [(ADA["id"], "match_room_created", None, None, "Barça vs Arsenal", None)]

    # It opens at once, for everyone, in no club of theirs too.
    for user in (ANA, CAT, MO):
        shown = rooms(user)[room]
        assert (shown["kind"], shown["state"], shown["joined"], shown["members"], shown["channel"]) == ("match", "open", False, None, channel(db, room))
        assert (shown["kickoff"], shown["ended_at"], shown["end_reason"], shown["deleted_at"]) == (kickoff, None, None, None)
        assert shown["match"] == {"home": barca, "away": arsenal, "competition": "Champions League"}
        assert read(user, room).json()["room"]["match"] == shown["match"]
    assert post(CAT, "Hello", room).status_code == 201 and bodies(MO, room) == ["Hello"]


def test_a_room_from_before_shows_la_liga(db, match_room):
    """Rooms made earlier have football-data's own name for it saved. What is saved stays."""
    row(db, match_room)["about"]["competition"] = "Primera Division"
    assert rooms(ANA)[match_room]["match"]["competition"] == read(ANA, match_room).json()["room"]["match"]["competition"] == "La Liga"
    assert row(db, match_room)["about"]["competition"] == "Primera Division"


def test_who_is_invited(db, match_room):
    assert set(invited(db)) == {ANA["id"], BEN["id"]}
    note = invited(db)[ANA["id"]]
    assert (note["title"], note["body"], note["link"], note["read_at"]) == ("Barça vs Arsenal", "Join the chat?", f"/community/{match_room}", None)


def test_general_says_it_once_also_live(db, football, realtime):
    football.games = [club_match(EL_CLASICO, 81, 57, SOON)]
    room = create(match_id=EL_CLASICO).json()["room_id"]
    message = read(ANA).json()["messages"][0]
    assert message == {
        "id": message["id"], "created_at": message["created_at"], "body": SAID, "mentions": [], "reactions": {}, "author_name": "FIFA-IQ", "author_avatar": None, "author_club_id": None,
        "app": {"room_id": room}, "is_mine": False, "my_reactions": [], "hidden_reports": None, "author_mute": None,
    }  # fmt: skip
    shared = {k: v for k, v in message.items() if k not in ("is_mine", "my_reactions", "hidden_reports", "author_mute")}
    assert live(realtime) == [(channel(db, GENERAL), "update", update(messages=[shared]))]


def test_a_room_that_cant_be_told_live_is_still_made(db, football, monkeypatch):
    football.games = [club_match(EL_CLASICO, 81, 57, SOON)]
    monkeypatch.setattr(community, "posted_by_app", lambda i: 1 / 0)
    assert create(match_id=EL_CLASICO).status_code == 201


def test_one_room_per_match(db, football, match_room):
    for again in (create(match_id=EL_CLASICO), create(home=57, away=81, match_id=EL_CLASICO), create(kickoff=(now() + SOON).isoformat())):
        assert answer(again) == (409, "This match has a room already.")
    assert bodies(ANA) == [SAID] and len(log(db)) == 1 and sum(r["kind"] == "match" for r in db.tables["chat_rooms"]) == 1


def test_setting_the_time_yourself(db, football):
    football.down = True
    kickoff = now().replace(microsecond=0) + timedelta(days=3)
    dhaka = kickoff.astimezone(timezone(timedelta(hours=6)))
    assert answer(create(home=AJAX, away=81, kickoff=dhaka.isoformat())) == (422, "One of these clubs isn't in the list.")  # Ajax isn't known without an answer
    football.down = False
    room = create(home=AJAX, away=81, kickoff=dhaka.isoformat()).json()["room_id"]
    made = row(db, room)
    assert (made["name"], made["external_match_id"], made["match_key"]) == ("Ajax vs Barça", None, f"own:81-678:{kickoff.date()}")
    assert datetime.fromisoformat(made["kickoff"]) == kickoff and made["kickoff"].endswith("+00:00")
    assert made["about"]["competition"] is None and set(invited(db)) == {ANA["id"]}
    assert football.calls == []


@pytest.mark.parametrize("body, status, detail", [
    ({"away": 81, "kickoff": SOON}, 422, "Choose two different clubs."),
    ({}, 422, "Choose a match, or set the kick-off."),
    ({"kickoff": SOON, "match_id": 1}, 422, "Choose a match, or set the kick-off."),
    ({"away": 760, "kickoff": SOON}, 422, "One of these clubs isn't in the list."),
    ({"away": 999, "kickoff": SOON}, 422, "One of these clubs isn't in the list."),
    ({"kickoff": -timedelta(hours=3, minutes=31)}, 422, "This match is over by now. Choose a later kick-off."),
    ({"kickoff": timedelta(days=181)}, 422, "This kick-off is more than half a year away. Choose an earlier one."),
    ({"kickoff": "2027-01-02T20:00:00"}, 422, "The kick-off needs a time zone."),
    ({"match_id": 999}, 409, "The football data has changed. Look for the match again."),
])  # fmt: skip
def test_what_isnt_possible(db, football, body, status, detail):
    football.games = [club_match(EL_CLASICO, 81, 57, SOON)]
    if isinstance(body.get("kickoff"), timedelta):
        body = {**body, "kickoff": (now() + body["kickoff"]).isoformat()}
    assert answer(create(**body)) == (status, detail)
    assert db.tables["moderation_log"] == [] and db.tables["chat_messages"] == []


CALLS = [("GET", "/match-teams"), ("GET", "/next-match?home_id=81&away_id=57"), ("POST", "/match-rooms"), ("DELETE", "/match-rooms/1")]


def test_only_admins(db, football, match_room):
    before = json.dumps(db.tables, default=str)
    for user in (ANA, MO):
        for method, path in CALLS:
            resp = as_user(user).request(method, ADMIN + path, json={"home_id": 81, "away_id": 5, "kickoff": (now() + SOON).isoformat()} if method == "POST" else None)
            assert (resp.status_code, resp.json()) == (403, {"detail": "Admin privileges required."})
    db.users[ADA["id"]] = person(5, "Ada")  # no longer an admin, but the sign-in is up to a minute old
    assert create(away=5, kickoff=(now() + SOON).isoformat()).status_code == 403 and delete(match_room).status_code == 403
    assert json.dumps(db.tables, default=str) == before


def test_no_email_or_user_id_in_any_answer_or_live_message(db, football, realtime, match_room):
    post(ANA, "Visca", match_room), ask(ANA)
    at(db, football, match_room, timedelta(hours=2), "finished")
    check(football)
    texts = [json.dumps(live(realtime), default=str), as_user(ADA).get(ADMIN).text]
    texts += [as_user(BEN).get(f"{URL}{path}").text for path in ("", "/invitation", f"/rooms/{match_room}/messages", f"/rooms/{GENERAL}/messages")]
    for text in texts:
        assert "@" not in text and not any(u["id"] in text for u in (ANA, BEN, ADA))


# -- deleting one -----------------------------------------------------------------------------------------------
def test_deleting_one(db, football, realtime, match_room):
    post(ANA, "Hi", match_room), post(ANA, "Stays")
    said = said_in_general(db)
    was = channel(db, match_room)
    community_live.flush(), realtime.sent.clear()
    assert delete(match_room).status_code == 204
    assert [(m["topic"], m["event"], m["payload"]) for m in realtime.sent] == [(was, "moved", {})]
    assert live(realtime) == [(channel(db, GENERAL), "update", update(removed=[said]))]
    assert row(db, match_room) is None and bodies(ANA) == ["Stays"] and invited(db) == {}
    assert answer(read(ANA, match_room)) == (404, "That room isn't there.")
    assert log(db)[-1] == (ADA["id"], "match_room_deleted", None, None, "Barça vs Arsenal", None)
    for room in (match_room, BARCA, GENERAL, 999):
        assert delete(room).status_code == 404
    assert len(log(db)) == 2 and create(match_id=EL_CLASICO).status_code == 201


# -- the app's own messages ---------------------------------------------------------------------------------------
def said_in_general(db):
    return next(m["id"] for m in db.tables["chat_messages"] if m["user_id"] is None)


def test_nobody_can_react_to_or_report_or_mute_the_app(db, match_room):
    i = said_in_general(db)
    assert answer(react(ANA, i)) == (409, "You can only react to other people’s messages.")
    assert answer(report(ANA, i)) == (409, "You can only report other people’s messages.")
    assert card(ANA, i).status_code == 404
    assert as_user(ADA).put(f"{ADMIN}/messages/{i}/mute", json={"hours": 1}).status_code == 404
    assert as_user(ANA).delete(f"{URL}/messages/{i}").status_code == 404
    assert reported(ADA) == [] and db.tables["user_mutes"] == []
    for user in (ANA, MO, ADA):
        assert bodies(user) == [SAID]
    assert as_user(ANA).get(f"{URL}/rooms/{GENERAL}/people").json() == {"people": []}


def test_the_app_is_neither_unread_nor_talking(db, football):
    opened(ANA, GENERAL)
    football.games = [club_match(EL_CLASICO, 81, 57, SOON)]
    create(match_id=EL_CLASICO)
    assert ask(CAT, talking=True)["talking"] == []
    assert as_user(ANA).get(f"{URL}/unread", params={"talking": True}).json() == {"unread": 0, "unread_room": None, "talking": []}
    assert rooms(ANA)[GENERAL]["unread"] == 0


def test_an_old_app_message_without_a_room(db):
    db.table("chat_messages").insert({"room_id": GENERAL, "user_id": None, "body": "Hello"}).execute()
    assert read(ANA).json()["messages"][0]["app"] == {"room_id": None}


# -- inviting ------------------------------------------------------------------------------------------------------
def test_the_question_has_what_the_notification_has(db, match_room):
    asked = ask(ANA)["match_invitation"]
    note = invited(db)[ANA["id"]]
    assert asked == {**note["data"], "name": note["title"]}
    assert set(asked) == {"room_id", "name", "kickoff", "home", "away"}
    assert ask(ANA)["match_invitation"] == asked  # until it is answered
    assert ask(CAT)["match_invitation"] is None and ask(ADA)["match_invitation"] is None


def test_someone_who_comes_later_is_asked_too(db, match_room):
    dan = person(6, "Dan", 57)
    db.users[dan["id"]] = dan
    assert ask(dan)["match_invitation"]["room_id"] == match_room
    assert invited(db)[dan["id"]]["read_at"]  # in the bell, without popping up on top of the question


def test_not_now_is_never_asked_again_for_this_match(db, football, match_room):
    assert reply(ANA, match_room, "not_now").status_code == 204
    assert ask(ANA)["match_invitation"] is None and invited(db)[ANA["id"]]["data"]["answer"] == "not_now"
    delete(match_room)
    assert create(match_id=EL_CLASICO).status_code == 201
    assert ask(ANA)["match_invitation"] is None and set(invited(db)) == {BEN["id"]}
    football.games = [club_match(EL_CLASICO + 1, 81, 5, SOON)]
    create(away=5, match_id=EL_CLASICO + 1)  # another match
    assert ask(ANA)["match_invitation"]["name"] == "Barça vs Bayern"


@pytest.mark.parametrize("how", ["answer", "open"])
def test_join_or_just_opening_the_room(db, match_room, how):
    assert reply(ANA, match_room, "join").status_code == 204 if how == "answer" else opened(ANA, match_room) is None
    assert ask(ANA)["match_invitation"] is None and invited(db)[ANA["id"]]["data"]["answer"] == "join"
    room = next(r for r in as_user(ADA).get(ADMIN).json()["rooms"] if r["id"] == match_room)
    assert (room["invited"], room["joined"], room["not_now"], room["followed"]) == (2, 1, 0, True)


def test_join_when_the_room_is_closed_or_gone(db, match_room):
    set_state(ADA, "closed", match_room)
    assert answer(reply(ANA, match_room, "join")) == (409, "This room is closed.")
    delete(match_room)
    assert reply(ANA, match_room, "join").status_code == 404 and reply(ANA, match_room, "not_now").status_code == 204
    assert as_user(ANA).put(f"{URL}/rooms/{BARCA}/invitation", json={"answer": "maybe"}).status_code == 422


def test_the_order_of_questions(db, match_room, monkeypatch):
    """The club's invitation and the match's come together: the page asks one after the other. "Say hello" waits for both."""
    asked = []
    monkeypatch.setattr(community_invites, "_hello", lambda *a: asked.append(1))
    found = ask(ANA, club_id=81)
    assert found["invitation"]["club"]["id"] == 81 and found["match_invitation"] and found["hello"] is None and asked == []
    found = ask(ANA)
    assert found["invitation"] is None and found["match_invitation"] and asked == []
    reply(ANA, match_room, "not_now")
    ask(ANA)
    assert asked == [1]


def test_the_switch(db, football):
    assert PREFS["community_match_invite"] is True
    db.tables["notification_prefs"].append({"user_id": ANA["id"], "prefs": {"community_match_invite": False}})
    football.games = [club_match(EL_CLASICO, 81, 57, SOON)]
    create(match_id=EL_CLASICO)
    assert set(invited(db)) == {BEN["id"]} and ask(ANA)["match_invitation"] is None


def test_closing_community_takes_the_notifications_away(db, match_room):
    assert as_user(ADA).put(ADMIN, json={"visible_to": "admins"}).status_code == 200
    assert invited(db)[ANA["id"]]["dismissed_at"]


# -- the room ------------------------------------------------------------------------------------------------------
def test_everything_works_as_in_other_rooms(db, football, match_room):
    message = post(ANA, "Gol!", match_room).json()["id"]
    assert react(CAT, message).status_code == 200 and card(CAT, message).json()["name"] == "Ana"
    assert [p["name"] for p in as_user(CAT).get(f"{URL}/rooms/{match_room}/people").json()["people"]] == ["Ana"]
    assert as_user(CAT).post(f"{URL}/rooms/{match_room}/typing").status_code == 204
    assert report(CAT, message).status_code == 204 and [m["room_name"] for m in reported(MO)] == ["Barça vs Arsenal"]
    assert answer(join(CAT, match_room)) == (409, "Everyone is in this room already.")


def test_unread_and_talking_only_after_opening_it(db, match_room):
    post(ANA, "1", match_room)
    assert rooms(BEN)[match_room]["unread"] == 0 and ask(BEN, talking=True)["talking"] == []
    opened(BEN, match_room, 99)
    post(ANA, "2", match_room)
    assert rooms(BEN)[match_room]["unread"] == 1
    assert as_user(BEN).get(f"{URL}/unread", params={"talking": True}).json() == {"unread": 1, "unread_room": match_room, "talking": [{"room_id": match_room, "name": "Barça vs Arsenal"}]}


def test_an_admin_can_make_it_read_only_and_close_it(db, match_room):
    assert set_state(MO, "read_only", match_room).status_code == 200
    assert answer(post(ANA, "Hi", match_room)) == (409, "This room is read-only right now.")
    assert set_state(ADA, "closed", match_room).status_code == 200
    assert match_room not in rooms(ANA) and rooms(ADA)[match_room]["state"] == "closed"


# -- the end -------------------------------------------------------------------------------------------------------
def test_at_full_time_it_is_read_only_and_says_when_it_goes(db, football, realtime, match_room):
    message = post(ANA, "Gol!", match_room).json()["id"]
    at(db, football, match_room, timedelta(hours=2, minutes=50), "finished", raw="FINISHED")  # after penalties
    community_live.flush(), realtime.sent.clear()
    assert check(football) == "No match room is open"
    assert [(m["topic"], m["event"]) for m in realtime.sent] == [(channel(db, match_room), "moved")]  # open pages ask again
    room = read(BEN, match_room).json()["room"]
    ended = datetime.fromisoformat(room["ended_at"])
    assert (room["state"], room["end_reason"]) == ("read_only", "finished") and now() - ended < timedelta(seconds=10)
    assert datetime.fromisoformat(room["deleted_at"]) == ended + timedelta(hours=24)
    for refused in (post(ANA, "Hi", match_room), react(BEN, message), as_user(ANA).post(f"{URL}/rooms/{match_room}/typing")):
        assert answer(refused) == (409, "This match is over. You can’t write or react here any more.")
    assert report(BEN, message).status_code == 204 and row(db, match_room)["state"] == "open"  # what an admin chose is kept


def test_24_hours_later_it_is_gone_also_before_the_clean_up(db, football, match_room):
    message = post(ANA, "Gol!", match_room).json()["id"]
    opened(BEN, match_room)
    row(db, match_room).update(ended_at=(now() - timedelta(hours=23, minutes=59)).isoformat(), end_reason="finished")
    assert match_room in rooms(BEN) and read(BEN, match_room).status_code == 200
    row(db, match_room)["ended_at"] = (now() - timedelta(hours=24, minutes=1)).isoformat()
    assert match_room not in rooms(BEN) and match_room not in rooms(ADA)
    for resp in (read(BEN, match_room), post(BEN, "Hi", match_room), react(BEN, message), report(BEN, message), reply(BEN, match_room, "join")):
        assert resp.status_code == 404
    assert as_user(BEN).get(f"{URL}/unread").json()["unread"] == 0


def test_a_room_that_nobody_ended_is_gone_too(db, match_room):
    row(db, match_room)["kickoff"] = (now() - timedelta(hours=27, minutes=31)).isoformat()
    assert match_room not in rooms(ANA) and read(ANA, match_room).status_code == 404


T = datetime(2027, 1, 2, 20, 0, tzinfo=timezone.utc)


def game(status="scheduled", starts=T, **more):
    return club_match(1, 81, 57, starts, status, **more)


def a_room(**columns):
    return {"kickoff": T.isoformat(), "ended_at": None, "end_reason": None, **columns}


def ends(reason, when):
    return {"ended_at": when.isoformat(), "end_reason": reason}


H = timedelta(hours=1)


@pytest.mark.parametrize("what, room, match, stale, when, changes", [
    ("nothing new", a_room(), game(), False, T - 5 * H, {}),
    ("on", a_room(), game("live"), False, T + H, {}),
    ("extra time and penalties", a_room(), game("live"), False, T + 3 * H, {}),
    ("still on after 3.5 hours", a_room(), game("live"), False, T + 4 * H, {}),
    ("on for ever", a_room(), game("live"), False, T + 6 * H, ends("time", T + 3.5 * H)),
    ("interrupted", a_room(), game("suspended"), False, T + 2 * H, {}),
    ("over", a_room(), game("finished"), False, T + 2 * H, ends("finished", T + 2 * H)),
    ("over, from an old copy", a_room(), game("finished"), True, T + 2 * H, ends("finished", T + 2 * H)),
    ("over while the server slept", a_room(), game("finished"), False, T + 14 * H, ends("finished", T + 3.5 * H)),
    ("no answer, too early", a_room(), None, False, T + 3.4 * H, {}),
    ("no answer", a_room(), None, False, T + 3.5 * H, ends("time", T + 3.5 * H)),
    ("only an old copy", a_room(), game("live"), True, T + 3.5 * H, ends("time", T + 3.5 * H)),
    ("later", a_room(), game(starts=T + 2 * H), False, T - H, {"kickoff": (T + 2 * H).isoformat()}),
    ("earlier", a_room(), game(starts=T - 2 * H), False, T - 9 * H, {"kickoff": (T - 2 * H).isoformat()}),
    ("later, from an old copy", a_room(), game(starts=T + 2 * H), True, T - H, {}),
    ("moved by days while the server slept", a_room(), game(starts=T + 99 * H), False, T + 40 * H, {"kickoff": (T + 99 * H).isoformat()}),
    ("postponed", a_room(), game("postponed"), False, T - 9 * H, ends("postponed", T - 9 * H)),
    ("cancelled", a_room(), game("cancelled"), False, T - 9 * H, ends("cancelled", T - 9 * H)),
    ("postponed, from an old copy", a_room(), game("postponed"), True, T - 9 * H, {}),
    ("still postponed", a_room(**ends("postponed", T - 9 * H)), game("postponed"), False, T - 8 * H, {}),
    ("postponed, then cancelled", a_room(**ends("postponed", T - 9 * H)), game("cancelled"), False, T - 8 * H, {}),
    ("a new time after all", a_room(**ends("postponed", T - 9 * H)), game(starts=T + 24 * H), False, T - 8 * H, {"kickoff": (T + 24 * H).isoformat(), "ended_at": None, "end_reason": None}),
    ("the old time after all", a_room(**ends("cancelled", T - 9 * H)), game(), False, T - 8 * H, {"ended_at": None, "end_reason": None}),
    ("ended by the clock, moved in fact", a_room(**ends("time", T + 3.5 * H)), game(starts=T + 24 * H), False, T + 4 * H, {"kickoff": (T + 24 * H).isoformat(), "ended_at": None, "end_reason": None}),
    ("ended by the clock, still on", a_room(**ends("time", T + 3.5 * H)), game("live"), False, T + 4 * H, {}),
    ("ended by the clock, no answer", a_room(**ends("time", T + 3.5 * H)), None, False, T + 4 * H, {}),
])  # fmt: skip
def test_what_changes(what, room, match, stale, when, changes):
    assert decide(room, match, stale, when) == changes, what


def test_a_new_kick_off_time_is_taken_over(db, football, match_room):
    later = now().replace(microsecond=0) + timedelta(days=1)
    football.games = [club_match(EL_CLASICO, 81, 57, later)]
    assert check(football) == "1 match room is open"
    assert datetime.fromisoformat(rooms(ANA)[match_room]["kickoff"]) == later


def test_postponed_then_a_new_time(db, football, match_room):
    football.games = [club_match(EL_CLASICO, 81, 57, SOON, "postponed")]
    check(football)
    room = rooms(ANA)[match_room]
    assert (room["state"], room["end_reason"]) == ("read_only", "postponed") and post(ANA, "Oh", match_room).status_code == 409
    community_matches._asked.clear()
    football.games = [club_match(EL_CLASICO, 81, 57, timedelta(days=9))]
    check(football)
    assert rooms(ANA)[match_room]["state"] == "open" and post(ANA, "Yes", match_room).status_code == 201


def test_a_set_time_ends_after_3_and_a_half_hours_without_asking_anyone(db, football):
    room = create(kickoff=(now() - timedelta(hours=3, minutes=29)).isoformat()).json()["room_id"]
    football.calls.clear()
    check(football)
    assert rooms(ANA)[room]["state"] == "open"
    row(db, room)["kickoff"] = (now() - timedelta(hours=3, minutes=31)).isoformat()
    check(football)
    assert (rooms(ANA)[room]["end_reason"], football.calls) == ("time", [])


def test_nothing_is_done_twice(db, football, realtime, match_room):
    at(db, football, match_room, timedelta(hours=2), "finished")
    before = community_matches._rooms(now())
    check(football)
    ended = row(db, match_room)["ended_at"]
    realtime.sent.clear()
    check(football), check(football)
    # The same room, read by another run before it was ended.
    assert community_matches._apply(before[0], ends("time", T)) is False
    assert row(db, match_room)["ended_at"] == ended and realtime.sent == []


def test_after_a_long_sleep_a_moved_match_keeps_its_room(db, football, match_room):
    row(db, match_room)["kickoff"] = (now() - timedelta(days=2)).isoformat()
    football.games = [club_match(EL_CLASICO, 81, 57, timedelta(days=3))]
    check(football)
    assert rooms(ANA)[match_room]["state"] == "open"


def test_the_football_data_doesnt_answer(db, football, match_room):
    at(db, football, match_room, timedelta(hours=3))
    football.down = True
    assert check(football) == "1 match room is open"
    at(db, football, match_room, timedelta(hours=3, minutes=31))
    check(football)
    assert rooms(ANA)[match_room]["end_reason"] == "time"


# -- requests to football-data.org ---------------------------------------------------------------------------------------
def runs(football, monkeypatch, minutes):
    """What it asks in so many minutes, one run in each."""
    clock = [1000.0]
    monkeypatch.setattr(community_matches.time, "monotonic", lambda: clock[0])
    football.calls.clear()
    for _ in range(minutes):
        check(football)
        clock[0] += 60
    return football.calls


def test_nothing_is_asked_without_a_match_room(db, football, monkeypatch):
    assert runs(football, monkeypatch, 60) == []


def test_days_before_the_match_it_asks_seldom(db, football, monkeypatch, match_room):
    football.games = [club_match(EL_CLASICO, 81, 57, timedelta(days=5))]
    row(db, match_room)["kickoff"] = (now() + timedelta(days=5)).isoformat()
    calls = runs(football, monkeypatch, 24 * 60)
    assert (calls.count("list"), calls.count(("match", EL_CLASICO)), len(calls)) == (48, 4, 52)


def test_during_the_match_it_asks_for_the_shared_list_only(db, football, monkeypatch, match_room):
    at(db, football, match_room, timedelta(hours=1))
    assert runs(football, monkeypatch, 30) == ["list"] * 30
    at(db, football, match_room, timedelta(hours=2), "finished")
    assert runs(football, monkeypatch, 30) == ["list"]  # and then no more


def test_many_rooms_dont_ask_more_than_three_times_a_minute(db, football, monkeypatch):
    football.games = [club_match(900200 + i, 81, 57, timedelta(days=5)) for i in range(20)]
    for i, match in enumerate(football.games):
        db.tables["chat_rooms"].append(room_row(200 + i, "match", external_match_id=match["id"], kickoff=match["utc_date"]))
    clock = [1000.0]
    monkeypatch.setattr(community_matches.time, "monotonic", lambda: clock[0])
    for _ in range(15):
        football.calls.clear()
        check(football)
        assert len(football.calls) <= 3
        clock[0] += 60
    assert len(community_matches._asked) == 20  # each had its turn


def test_the_loop_runs_every_minute_and_survives_errors(db, football, monkeypatch):
    waits, recorded = [], []

    async def sleep(seconds):
        waits.append(seconds)
        if len(waits) == 5:
            raise asyncio.CancelledError

    monkeypatch.setattr(community_matches.asyncio, "sleep", sleep)
    monkeypatch.setattr(jobs, "record", lambda *what: recorded.append(what) or db.tables.__setitem__("chat_rooms", None if len(recorded) == 1 else []))
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(community_matches.matches_loop(football))
    assert waits == [15, 60, 60, 60, 60]
    assert [r[:2] for r in recorded] == [("match_rooms", "ok"), ("match_rooms", "failed"), ("match_rooms", "ok")]  # not every minute


def test_an_error_of_the_database_is_told_and_not_logged(db, football):
    def refuse(tables, params):
        raise database_error("PGRST202", "Could not find the function public.chat_match_create")

    db.functions["chat_match_create"] = refuse
    assert create(kickoff=(now() + SOON).isoformat()).status_code == 503 and db.tables["moderation_log"] == []


def test_it_works_while_community_is_for_admins_only(db, football):
    set_stage(db, "admins")
    assert create(kickoff=(now() + SOON).isoformat()).status_code == 201 and invited(db) == {}
