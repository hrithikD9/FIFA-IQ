"""Community: mentions: who can be mentioned, how a message with names is saved and shown, the notification, and the fan card."""

import json
import re

import pytest

from app.core.rate_limit import RateLimiter
from app.routers import community as community_router
from app.services import community, community_live
from tests.test_community import (  # noqa: F401 (db, football and realtime are fixtures)
    ADA, ANA, BARCA, BEN, CAT, CLOSED, GENERAL, MO, PEOPLE, PROJECT, SETTING, SEVILLA, SYLHET, URL, as_user, db, football, hide, join, mute, person, post,
    read, realtime, report,
)  # fmt: skip
from tests.test_community_invites import inviting  # noqa: F401 (a fixture)
from tests.test_community_moderation import ADMIN, keep, moderating, remove, reported  # noqa: F401 (moderating is a fixture)

M = community.MARK
REAL_LIMIT = (community_router.people_limiter.limit, community_router.people_limiter.window_seconds)


def people(user, room=GENERAL):
    return as_user(user).get(f"{URL}/rooms/{room}/people")


def names(user, room=GENERAL):
    return [p["name"] for p in people(user, room).json()["people"]]


def key(user, room=GENERAL):
    return community.person_key(user["id"], room)


def say(user, body, *who, room=GENERAL):
    return as_user(user).post(f"{URL}/rooms/{room}/messages", json={"body": body, "mentions": [key(w, room) for w in who]})


def marked(message):
    """The parts of the text that are names, as a browser cuts them."""
    units = message["body"].encode("utf-16-le")
    return {m["n"]: units[2 * m["start"] : 2 * m["end"]].decode("utf-16-le") for m in message["mentions"]}


def told(db):
    return [(n["user_id"], n["title"], n["body"], n["link"]) for n in db.tables["notifications"] if n["kind"] == "community_mention"]


def rename(db, user, name):
    db.users[user["id"]] = {**db.users[user["id"]], "user_metadata": {**db.users[user["id"]]["user_metadata"], "full_name": name}}


# -- the list ----------------------------------------------------------------------------------
def test_the_list_has_who_wrote_there_last_first_and_never_members(db):
    join(BEN), join(MO)
    post(BEN), post(CAT), post(ANA), post(BEN), post(MO, room=BARCA)
    assert people(ANA).json() == {"people": [
        {"key": key(BEN), "name": "Ben", "avatar": BEN["user_metadata"]["avatar_url"], "club_id": 57},
        {"key": key(CAT), "name": "Cat", "avatar": CAT["user_metadata"]["avatar_url"], "club_id": None},
    ]}  # fmt: skip
    assert names(BEN, BARCA) == ["Mo"]


def test_hidden_profiles_and_messages_arent_in_it(db):
    post(BEN), post(CAT), post(MO)
    hide(db, BEN)
    db.tables["chat_messages"][1]["hidden_at"] = "x"
    assert names(ANA) == ["Mo"]


@pytest.mark.parametrize("room, status", [(BARCA, 409), (SEVILLA, 409), (CLOSED, 409), (999, 404)])
def test_only_where_you_can_write(db, room, status):
    assert people(ANA, room).status_code == status


def test_the_limit(db, monkeypatch):
    assert REAL_LIMIT == (30, 60)
    monkeypatch.setattr(community_router, "people_limiter", RateLimiter(1, 60))
    assert [people(ANA).status_code for _ in range(2)] == [200, 429] and people(BEN).status_code == 200


# -- writing --------------------------------------------------------------------------------------
def test_it_is_saved_as_the_person_and_shown_with_the_name(db, realtime):
    post(BEN), post(CAT)
    message = say(ANA, f"Hey {M} and 👋 {M}, look", BEN, CAT).json()
    assert (message["body"], marked(message)) == ("Hey @Ben and 👋 @Cat, look", {1: "@Ben", 2: "@Cat"})
    saved = db.tables["chat_messages"][-1]
    assert saved["body"] == f"Hey {M} and 👋 {M}, look"
    assert [(m["n"], m["user_id"]) for m in db.tables["chat_mentions"]] == [(1, BEN["id"]), (2, CAT["id"])]
    community_live.flush()
    live = realtime.sent[-1]["payload"]["messages"][-1]
    shown = read(MO).json()["messages"][0]
    assert [(m["body"], m["mentions"]) for m in (live, shown)] == [(message["body"], message["mentions"])] * 2


def test_two_people_with_the_same_name(db):
    twin = person(6, "Ben")
    db.users[twin["id"]] = twin
    post(BEN), post(twin)
    assert names(ANA) == ["Ben", "Ben"]
    i = say(ANA, f"{M}, not {M}", twin, BEN).json()["id"]
    assert [m["user_id"] for m in db.tables["chat_mentions"]] == [twin["id"], BEN["id"]]
    assert community.author_id(MO, i, 1) == twin["id"] and community.author_id(MO, i, 2) == BEN["id"]


def test_a_new_name_a_hidden_profile_and_a_deleted_account_show_on_old_messages(db):
    post(BEN), post(CAT), post(MO)
    say(ANA, f"{M} {M} {M}!", BEN, CAT, MO)
    rename(db, BEN, "হৃত্বিক")
    hide(db, CAT)
    del db.users[MO["id"]]
    db.tables["chat_messages"][:] = [m for m in db.tables["chat_messages"] if m["user_id"] != MO["id"]]
    message = read(ANA).json()["messages"][0]
    assert (message["body"], marked(message)) == ("@হৃত্বিক @Fan 3333 @deleted account!", {1: "@হৃত্বিক", 2: "@Fan 3333"})


def test_messages_without_a_mention_dont_ask_for_names(db, monkeypatch):
    post(ANA, "me@home, @Ben")
    monkeypatch.setitem(db.functions, "chat_mentioned", None)
    assert [(m["body"], m["mentions"]) for m in read(BEN).json()["messages"]] == [("me@home, @Ben", [])]


@pytest.mark.parametrize("body, status, saved", [(f"a{M}b", 201, "ab"), (M, 422, None)])
def test_the_character_alone_is_left_out(db, body, status, saved):
    assert post(ANA, body).status_code == status
    assert [m["body"] for m in db.tables["chat_messages"]] == ([saved] if saved else [])


@pytest.mark.parametrize("body, who", [("Hey", [BEN]), (f"{M}{M}", [BEN]), (f"{M}{M}{M}{M}", [BEN, CAT, BEN, CAT])])
def test_as_many_names_as_places_and_at_most_three(db, body, who):
    post(BEN), post(CAT)
    assert say(ANA, body, *who).status_code == 422
    assert len(db.tables["chat_messages"]) == 2 and told(db) == []


def test_a_message_with_only_a_name(db):
    post(BEN)
    assert say(ANA, M, BEN).json()["body"] == "@Ben"


def test_the_length_and_the_word_filter_count_as_always(db):
    post(BEN)
    assert say(ANA, f"{M} fuck", BEN).status_code == 422
    assert say(ANA, M + "x" * 300, BEN).status_code == 422 and say(ANA, M + "x" * 299, BEN).status_code == 201


@pytest.mark.parametrize("why", ["myself", "never wrote here", "another room", "hidden", "message deleted", "made up"])
def test_who_isnt_in_the_list_cant_be_mentioned(db, why):
    join(ANA), join(BEN)
    who = ANA if why == "myself" else BEN
    if why not in ("never wrote here", "another room"):
        post(who)
    if why == "another room":
        post(who, room=BARCA)
    if why == "hidden":
        hide(db, BEN)
    if why == "message deleted":
        as_user(BEN).delete(f"{URL}/messages/{db.tables['chat_messages'][0]['id']}")
    before = len(db.tables["chat_messages"])
    if why == "made up":
        resp = as_user(ANA).post(f"{URL}/rooms/{GENERAL}/messages", json={"body": M, "mentions": [BEN["id"][:32]]})
    else:
        resp = say(ANA, f"Hey {M}", who)
    assert (resp.status_code, resp.json()["detail"]) == (409, "Someone in your message can’t be mentioned here any more. Take the name out and try again.")
    assert len(db.tables["chat_messages"]) == before and told(db) == []


def test_the_rules_for_writing_still_count(db):
    post(BEN)
    assert say(ANA, M, BEN, room=BARCA).status_code == 409
    mute(db, ANA)
    assert say(ANA, M, BEN).status_code == 403 and told(db) == []


# Who is told, and when a notification goes, is up to the database: tests/sql/test_community_talking_mentions.sql.
# -- the notification ------------------------------------------------------------------------------
def test_each_person_gets_one_notification_that_names_the_room(db):
    join(ANA), join(BEN), join(ANA, SYLHET), join(BEN, SYLHET)
    post(BEN, room=BARCA), post(BEN, room=SYLHET), post(BEN), post(CAT)
    say(ANA, f"{M} {M}", BEN, BEN, room=BARCA)
    say(ANA, f"{M}", BEN, room=SYLHET)
    say(ANA, f"{M} {M} " + "x" * 200, BEN, CAT)
    preview = ("@Ben @Cat " + "x" * 200)[:120] + "…"
    assert told(db) == [
        (BEN["id"], "Ana mentioned you in Barça", "@Ben @Ben", f"/community/{BARCA}"),
        (BEN["id"], "Ana mentioned you in Sylhet Strikers", "@Ben", f"/community/{SYLHET}"),
        (BEN["id"], "Ana mentioned you in General", preview, f"/community/{GENERAL}"),
        (CAT["id"], "Ana mentioned you in General", preview, f"/community/{GENERAL}"),
    ]


def test_it_can_be_switched_off_in_the_settings(db):
    prefs = "/api/v1/notifications/preferences"
    assert as_user(ANA).get(prefs).json()["prefs"]["community_mention"] is True
    assert as_user(ANA).put(prefs, json={"prefs": {"community_mention": False}}).json()["prefs"]["community_mention"] is False


# -- switched off on /admin ----------------------------------------------------------------------------
def test_switched_off_nobody_can_be_mentioned_and_old_mentions_stay(db):
    post(BEN)
    say(ANA, M, BEN)
    as_user(ADA).put(SETTING, json={"mentions": False})
    assert names(ANA) == []
    resp = say(ANA, M, BEN)
    assert (resp.status_code, resp.json()["detail"]) == (409, "Mentioning people is switched off right now. Take the names out and try again.")
    assert as_user(ANA).get(URL).json()["rooms"][0]["mentions"] is False
    assert marked(read(CAT).json()["messages"][0]) == {1: "@Ben"} and len(told(db)) == 1
    assert post(ANA, "@Ben").status_code == 201


# -- the fan card, moderators, and what is never in an answer ----------------------------------------------
def card(user, message_id, mention):
    return as_user(user).get(f"{URL}/messages/{message_id}/author", params={"mention": mention})


def test_the_name_opens_the_fan_card(db):
    post(BEN), post(CAT)
    i = say(ANA, f"{M} {M}", BEN, CAT).json()["id"]
    hide(db, CAT)
    assert [card(MO, i, n).json()["name"] for n in (1, 2)] == ["Ben", "Fan 3333"]
    assert card(ANA, i, 3).status_code == 404 and card(ANA, 1, 1).status_code == 404
    assert card(ANA, i, 4).status_code == 422 and as_user(ANA).get(f"{URL}/messages/{i}/author").json()["name"] == "Ana"


def test_moderators_and_the_log_see_the_names(db):
    post(BEN)
    i = say(ANA, f"Hey {M}", BEN).json()["id"]
    report(CAT, i)
    assert [m["body"] for m in reported(MO)] == ["Hey @Ben"]
    keep(MO, i), remove(MO, i)
    assert {e["comment_text"] for e in db.tables["moderation_log"]} == {"Hey @Ben"}
    notice = next(n for n in db.tables["notifications"] if n["kind"] == "account")
    assert M not in json.dumps(notice, ensure_ascii=False)


def test_no_email_or_user_id_in_any_answer_or_live_message(db, realtime):
    upload = f"{PROJECT}/storage/v1/object/public/avatars/{BEN['id']}/avatar.webp"  # not copied yet
    db.users[BEN["id"]] = {**BEN, "user_metadata": {**BEN["user_metadata"], "custom_avatar_url": upload}}
    for u in PEOPLE.values():
        post(u)
    out = [say(ANA, f"{M} {M} {M}", BEN, CAT, MO), say(ANA, M, ANA)]
    out += [call(u) for u in PEOPLE.values() for call in (people, read)] + [card(CAT, 6, n) for n in (1, 2, 3)]
    community_live.flush()
    texts = [r.text for r in out] + [r.content.decode() for r in realtime.requests]
    for text in texts:
        assert "x.io" not in text and "user_id" not in text and "email" not in text, text
        assert not any(u in text for u in PEOPLE), text
    channels = {r["channel"] for r in db.tables["chat_rooms"]} | {p["public_id"] for p in db.tables["profiles"]}
    assert set(re.findall(r"[0-9a-f]{8}-[0-9a-f-]{27}", " ".join(texts))) <= channels
