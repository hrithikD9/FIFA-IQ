"""Community: "people are talking" (what is told, once and to whom), and the switches on /admin."""

import pytest

from tests.test_community import (  # noqa: F401 (db, football and realtime are fixtures)
    ADA, ANA, BARCA, BAYERN, BEN, CAT, GENERAL, MO, SETTING, SYLHET, URL, as_user, db, football, join, person, post, realtime,
)  # fmt: skip
from tests.test_community_admin import moderating, overview  # noqa: F401 (moderating is a fixture)
from tests.test_community_invites import FANS, inviting, online  # noqa: F401 (inviting is a fixture)


def told(user, path="unread"):
    resp = as_user(user).get(f"{URL}/{path}", params={"talking": True})
    assert resp.status_code == 200, resp.text
    return [(r["room_id"], r["name"]) for r in resp.json()["talking"]]


def test_each_message_is_told_once_with_the_names_of_the_rooms(db):
    join(ANA), join(ANA, SYLHET), join(ANA, BAYERN), join(BEN), join(BEN, SYLHET)
    assert told(ANA) == []
    post(BEN, room=BARCA), post(BEN, room=SYLHET), post(BEN)
    assert told(ANA) == [(GENERAL, "General"), (SYLHET, "Sylhet Strikers"), (BARCA, "Barça")]
    assert told(ANA) == [] == told(ANA, "invitation")
    post(BEN, room=BARCA), post(ANA)
    assert told(BEN) == [(GENERAL, "General")]  # not their own
    assert told(CAT) == [(GENERAL, "General")]  # she is in no club room
    assert told(ANA, "invitation") == [(BARCA, "Barça")]


def test_only_when_the_page_asks_for_it(db):
    post(BEN)
    for path in ("unread", "invitation"):
        assert as_user(ANA).get(f"{URL}/{path}").json()["talking"] == []
    assert told(ANA) == [(GENERAL, "General")]


def test_it_comes_with_the_number(db):
    join(ANA), join(BEN), post(BEN, room=BARCA)
    answer = as_user(ANA).get(f"{URL}/unread", params={"talking": True}).json()
    assert answer == {"unread": 1, "unread_room": BARCA, "talking": [{"room_id": BARCA, "name": "Barça"}]}


def test_say_hello_waits_for_another_time(db):
    join(ANA), join(BEN), post(BEN, room=BARCA)
    online(*FANS)
    first = as_user(ANA).get(f"{URL}/invitation", params={"talking": True}).json()
    assert (first["talking"], first["hello"]) == ([{"room_id": BARCA, "name": "Barça"}], None)
    second = as_user(ANA).get(f"{URL}/invitation", params={"talking": True}).json()
    assert second["talking"] == [] and second["hello"]["name"] == "Barça"  # it wasn't used up


def test_who_switched_it_off_isnt_told(db):
    prefs = "/api/v1/notifications/preferences"
    assert as_user(ANA).get(prefs).json()["prefs"]["community_talking"] is True
    assert as_user(ANA).put(prefs, json={"prefs": {"community_talking": False}}).json()["prefs"]["community_talking"] is False
    post(BEN)
    assert told(ANA) == [] and told(CAT) == [(GENERAL, "General")]


# -- the switches on /admin ---------------------------------------------------------------------
SWITCHES = ["talking", "typing", "mentions"]


def switches():
    return overview()["switches"]


@pytest.mark.parametrize("name", SWITCHES)
def test_an_admin_switches_it_off_and_on_and_both_are_logged(db, realtime, name):
    assert switches() == dict.fromkeys(SWITCHES, True)
    for on in (False, False, True):
        resp = as_user(ADA).put(SETTING, json={name: on})
        assert (resp.status_code, resp.json()) == (200, {name: on})
        assert switches() == {**dict.fromkeys(SWITCHES, True), name: on}
    # Setting the same again isn't logged.
    assert [(e["actor_id"], e["action"]) for e in db.tables["moderation_log"]] == [(ADA["id"], f"community_{name}_{o}") for o in ("off", "on")]
    assert db.tables["chat_settings"][0]["visible_to"] == "everyone" and realtime.sent == []


@pytest.mark.parametrize("name", SWITCHES)
def test_only_admins_switch(db, name):
    for user in (ANA, MO):
        assert as_user(user).put(SETTING, json={name: False}).status_code == 403
    db.users[ADA["id"]] = person(5, "Ada")  # no longer an admin, but the sign-in is up to a minute old
    assert as_user(ADA).put(SETTING, json={name: False}).status_code == 403
    assert db.tables["chat_settings"][0][name] is True and db.tables["moderation_log"] == []


def test_switched_off_for_everyone(db):
    post(BEN)
    as_user(ADA).put(SETTING, json={"talking": False})
    assert told(ANA) == []
    as_user(ADA).put(SETTING, json={"talking": True})
    assert told(ANA) == [(GENERAL, "General")]
