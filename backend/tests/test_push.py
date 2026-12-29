"""Notifications on phones and computers: which addresses are accepted, what is sent and how, the endpoints, and the box on /admin."""

import asyncio
import json
import logging
import time
from types import SimpleNamespace

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.main import app
from app.routers import notifications as notifications_router
from app.services import profiles, push_devices, push_sender, web_push
from app.services.push_sender import Sender
from tests.push_db import Browser, PushServices, add_sql, b64, now
from tests.test_community import ADA, ANA, BEN, MO, as_user, db, football, realtime  # noqa: F401 (fixtures)

URL = "/api/v1/notifications/devices"
ADMIN = "/api/v1/admin/push"
SITE = "https://fifa-iq.example"


@pytest.fixture
def push(db, monkeypatch):  # noqa: F811
    """The SQL was run and the keys are there."""
    add_sql(db)
    for module in (push_devices, notifications_router):
        monkeypatch.setattr(module, "supabase", db)
    monkeypatch.setenv("VAPID_PRIVATE_KEY", web_push.new_private_key())
    monkeypatch.setenv("VAPID_SUBJECT", SITE)
    for limiter in ("_adds", "_tests"):
        monkeypatch.setattr(notifications_router, limiter, RateLimiter(1000, 60))
    return db


@pytest.fixture
def services():
    return PushServices()


@pytest.fixture(autouse=True)
def fast(monkeypatch):
    monkeypatch.setattr(push_sender, "RETRY_AFTER", 0.001)
    monkeypatch.setattr(push_sender, "GONE_AFTER", 0.001)


def body(browser, device="Chrome on Android"):
    return {"endpoint": browser.endpoint, "keys": browser.keys, "device": device}


def turn_on(user, browser, device="Chrome on Android"):
    resp = as_user(user).post(URL, json=body(browser, device))
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def listed(user):
    return as_user(user).get(URL).json()["devices"]


def line(db, user, title="Someone liked your comment", kind="comment_like", link="/results/501", key=None, **more):  # noqa: F811
    n = {"user_id": user["id"], "kind": kind, "title": title, "body": "", "link": link, "image": None, "data": {}, "created_at": now(), "dedupe_key": key or title, **more}
    return db.table("notifications").insert(n).execute().data[0]["id"]


def goal(db, user, score="2–1", image="https://crests.football-data.org/81.png", **more):  # noqa: F811
    return line(db, user, f"GOAL! Barça {score} Real Madrid", "goal", body="Barça scored · La Liga", image=image, **more)


def make(services):
    return Sender(web_push.keys(), httpx.MockTransport(services))


async def run(sender, rounds=1):
    for _ in range(rounds):
        await sender.look()
        if sender.underway:
            await asyncio.wait(sender.underway)
        await sender.report()


def send_all(services, rounds=1):
    sender = make(services)
    asyncio.run(run(sender, rounds))
    return sender


# -- the standard ------------------------------------------------------------------------------------------------------
def test_the_example_of_the_standard():
    """RFC 8291, section 5 and appendix A."""
    sender = ec.derive_private_key(int.from_bytes(web_push._bytes("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), "big"), ec.SECP256R1())
    sealed = web_push.encrypt(
        b"When I grow up, I want to be a watermelon",
        "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", "BTBZMqHH6r4Tts7J_aSIgg",
        sender, web_push._bytes("DGv6ra1nlYgDCS1FRnbzlw"),
    )  # fmt: skip
    assert b64(sealed) == (
        "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4M"
        "qgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
    )


def test_the_request(push, services):
    turn_on(ANA, services.browser("phone"))
    goal(push, ANA)
    send_all(services)
    [request] = services.requests
    assert request.method == "POST" and request.headers["Content-Encoding"] == "aes128gcm"
    assert 590 <= int(request.headers["TTL"]) <= 600 and request.headers["Urgency"] == "high"
    assert "Barça".encode() not in request.content and b"GOAL" not in request.content  # the push service can't read it
    assert web_push.keys().public in request.headers["Authorization"]
    token = request.headers["Authorization"].removeprefix("vapid t=").split(",")[0]
    claims = json.loads(web_push._bytes(token.split(".")[1]))
    assert claims["aud"] == "https://fcm.googleapis.com" and claims["sub"] == SITE and claims["exp"] - web_push.time.time() <= 24 * 3600


def test_the_push_service_cannot_see_which_match_it_is(push, services):
    """It is told only that a newer one takes the place of the older one, for each device on its own."""
    turn_on(ANA, services.browser("phone"))
    turn_on(ANA, services.browser("laptop"))
    for match in ("501", "501", "502"):
        goal(push, ANA, link=f"/results/{match}", key=str(len(services.requests)))
        send_all(services)
    topics = [r.headers["Topic"] for r in sorted(services.requests, key=lambda r: r.url.path)]
    one, same, other = topics[:3]
    assert one == same != other and len(set(topics)) == 4
    assert all(len(t) == 32 and "501" not in t and "match" not in t for t in topics)


def test_the_longest_texts_fit(push, services):
    turn_on(ANA, services.browser("phone"))
    line(push, ANA, "🧤" * 300, body="🧤" * 900, link="/community/" + "9" * 400, image="https://x.example/" + "a" * 500)
    send_all(services)
    [(_, message)] = services.shown
    assert len(message["title"]) == 121 and message["title"].endswith("…") and len(message["body"]) == 241


# -- the keys ------------------------------------------------------------------------------------------------------------
def test_the_command_makes_keys_that_work(monkeypatch):
    private = web_push.new_private_key()
    monkeypatch.setenv("VAPID_PRIVATE_KEY", private)
    monkeypatch.setenv("VAPID_SUBJECT", SITE)
    ours = web_push.keys()
    assert len(web_push._bytes(ours.public)) == 65 and private not in repr(ours) and private not in str(vars(ours))
    assert web_push.new_private_key() != private


@pytest.mark.parametrize("private, subject", [("", SITE), ("GOOD", ""), ("abc", SITE), ("not base64 !!", SITE), ("GOOD", "someone@example.org"), ("A" * 43, SITE)])
def test_missing_or_wrong_keys_mean_not_ready_and_are_not_logged(monkeypatch, caplog, private, subject):
    good = web_push.new_private_key()
    monkeypatch.setenv("VAPID_PRIVATE_KEY", private.replace("GOOD", good))
    monkeypatch.setenv("VAPID_SUBJECT", subject)
    assert web_push.keys() is None
    assert good not in caplog.text and "not base64" not in caplog.text


# -- which addresses ------------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("address, name", [
    ("https://fcm.googleapis.com/fcm/send/abc:def", "Google"), ("https://fcm.googleapis.com/wp/abc", "Google"), ("https://jmt17.google.com/fcm/send/abc", "Google"), ("https://web.push.apple.com/QGuQyavXutnMH", "Apple"),
    ("https://updates.push.services.mozilla.com/wpush/v2/gAAAA", "Mozilla"), ("https://wns2-par02p.notify.windows.com/w/?token=BQYAAAD%2f", "Microsoft"),
])  # fmt: skip
def test_the_real_push_services(address, name):
    assert web_push.service(address) == name


FOREIGN = [
    "http://fcm.googleapis.com/fcm/send/a", "https://evil.example/fcm/send/a", "https://fcm.googleapis.com.evil.example/a", "https://evilfcm.googleapis.com/a",
    "https://fcm.googleapis.com@evil.example/a", "https://evil.example#fcm.googleapis.com", "https://evil.example\\.fcm.googleapis.com/a", "https://push.apple.com/a",
    "https://fcm.googleapis.com:8443/a", "https://user:pw@fcm.googleapis.com/a", "https://localhost/a", "https://127.0.0.1/a", "https://[::1]/a", "https://169.254.169.254/latest",
    "https://notpush.apple.com/a", "https://x.notify.windows.com.evil.example/", "https://googleapis.com/a", "https://google.com/a", "https://x.jmt17.google.com/a", "https://jmt17.google.com.evil.example/a", "https://firebase.googleapis.com/a", "file:///etc/passwd", "ftp://fcm.googleapis.com/a",
    "//fcm.googleapis.com/a", "fcm.googleapis.com/a", "", "https://", "https://fcm.googleapis.com/a b", "https://fcm.googleapis.com/a\r\nHost: evil.example", "https://fcm.googleapis.com/a#b",
    "https://fcm.googleapis.com/" + "a" * 2000, "https://fcm.googleapis.com。evil.example/a", "https://ｆcm.googleapis.com/a",
]  # fmt: skip


@pytest.mark.parametrize("address", FOREIGN)
def test_foreign_addresses_are_refused(push, services, address):
    resp = as_user(ANA).post(URL, json={**body(Browser("x")), "endpoint": address})
    assert resp.status_code == 422 and listed(ANA) == []


@pytest.mark.parametrize("address", FOREIGN)
def test_and_never_called_even_if_one_is_in_the_table(push, services, address):
    device = {"id": 9, "user_id": ANA["id"], "endpoint": address, **Browser("x").keys, "device": "?"}
    push.tables["push_devices"] = [device]
    line(push, ANA)
    sender = send_all(services)
    assert services.requests == [] and push.tables["reports"][0]["failures"] == 1 and sender.failed == 0


def test_a_redirect_is_not_followed(push, services):
    turn_on(ANA, services.browser("phone", "fcm.googleapis.com", httpx.Response(307, headers={"Location": "https://evil.example/"})))
    line(push, ANA)
    send_all(services)
    assert [r.url.host for r in services.requests] == ["fcm.googleapis.com"] and push.tables["reports"][0]["failures"] == 1


@pytest.mark.parametrize("keys", [{"p256dh": "abc", "auth": "abc"}, {"p256dh": "", "auth": ""}, {"p256dh": "A" * 87, "auth": b64(b"1" * 16)}, {"auth": b64(b"1" * 15)}, {"auth": "é"}])
def test_wrong_keys_of_a_device_are_refused(push, keys):
    good = Browser("x")
    resp = as_user(ANA).post(URL, json={**body(good), "keys": {**good.keys, **keys}})
    assert resp.status_code == 422 and listed(ANA) == []


# -- the devices of a person ------------------------------------------------------------------------------------------------
def test_the_list_has_no_address_keys_or_user_id(push, services):
    phone = services.browser("phone")
    device = turn_on(ANA, phone)
    resp = as_user(ANA).get(URL)
    assert resp.json() == {"key": web_push.keys().public, "on": True, "ask": True, "devices": [{"id": device, "device": "Chrome on Android", "created_at": "2026-12-28T10:00:00+00:00", "last_ok_at": None}]}
    for secret in (phone.endpoint, phone.keys["auth"], phone.keys["p256dh"], ANA["id"]):
        assert secret not in resp.text


def test_the_kind_of_device_is_only_from_our_own_words(push, services):
    turn_on(ANA, services.browser("a"), "Samsung Internet on Android")
    turn_on(ANA, services.browser("b"), "<b>Free money</b> on Android")
    turn_on(ANA, services.browser("c"), "Safari")
    assert [d["device"] for d in listed(ANA)] == ["Another browser", "Another browser", "Samsung Internet on Android"]


def test_the_same_device_again_is_one(push, services):
    phone = services.browser("phone")
    assert turn_on(ANA, phone) == turn_on(ANA, phone) and len(listed(ANA)) == 1


def test_signing_in_as_someone_else_replaces_it(push, services):
    phone = services.browser("phone")
    turn_on(ANA, phone)
    turn_on(BEN, phone)
    assert listed(ANA) == [] and len(listed(BEN)) == 1
    line(push, ANA, "For Ana")
    line(push, BEN, "For Ben")
    send_all(services)
    assert services.told("phone") == ["For Ben"]


def test_signing_out_removes_only_this_device(push, services):
    phone, laptop = services.browser("phone"), services.browser("laptop")
    turn_on(ANA, phone)
    turn_on(ANA, laptop)
    assert as_user(BEN).post(f"{URL}/off", json={"endpoint": phone.endpoint}).json() == {"removed": False}
    assert len(listed(ANA)) == 2  # someone else can't
    assert as_user(ANA).post(f"{URL}/off", json={"endpoint": phone.endpoint}).json() == {"removed": True}
    assert as_user(ANA).post(f"{URL}/off", json={"endpoint": phone.endpoint}).json() == {"removed": False}  # as if it was removed on another device
    line(push, ANA, "Hello")
    send_all(services)
    assert services.told("phone") == [] and services.told("laptop") == ["Hello"]


def test_signing_out_everywhere_removes_all(push, services):
    for name in ("a", "b"):
        turn_on(ANA, services.browser(name))
    turn_on(BEN, services.browser("c"))
    assert as_user(ANA).post(f"{URL}/all-off").status_code == 204
    assert listed(ANA) == [] and len(listed(BEN)) == 1


def test_remove_from_the_list(push, services):
    device = turn_on(ANA, services.browser("phone"))
    assert as_user(BEN).delete(f"{URL}/{device}").status_code == 204 and len(listed(ANA)) == 1
    assert as_user(ANA).delete(f"{URL}/{device}").status_code == 204 and listed(ANA) == []


def test_deleting_the_account_deletes_them():
    assert {("push_devices", "user_id"), ("push_queue", "user_id"), ("push_talks", "user_id")} <= set(profiles.USER_TABLES)


def test_signed_out(push):
    app.dependency_overrides.pop(get_current_user, None)
    client = TestClient(app)
    for method, path in (("GET", ""), ("POST", ""), ("POST", "/all-off"), ("POST", "/off"), ("DELETE", "/1"), ("POST", "/1/test")):
        assert client.request(method, URL + path, json=body(Browser("x"))).status_code in (401, 403)


def test_too_many_tries(push, services, monkeypatch):
    monkeypatch.setattr(notifications_router, "_adds", RateLimiter(1, 60))
    turn_on(ANA, services.browser("a"))
    assert as_user(ANA).post(URL, json=body(services.browser("b"))).status_code == 429


# -- without the keys, without the SQL ------------------------------------------------------------------------------------------
def test_without_the_keys_it_says_so(push, services, monkeypatch):
    monkeypatch.delenv("VAPID_PRIVATE_KEY")
    assert as_user(ANA).get(URL).json() == {"key": None, "on": True, "ask": True, "devices": []}
    assert as_user(ANA).post(URL, json=body(services.browser("phone"))).status_code == 503
    assert as_user(ADA).get(ADMIN).json()["ready"] is False


def test_without_the_sql_the_page_and_the_rest_work(db, monkeypatch):  # noqa: F811
    monkeypatch.setenv("VAPID_PRIVATE_KEY", web_push.new_private_key())
    monkeypatch.setenv("VAPID_SUBJECT", SITE)
    monkeypatch.setattr(push_devices, "supabase", SimpleNamespace(table=lambda name: db.table(name) if name == "notifier_state" else missing(), rpc=missing))
    assert as_user(ANA).get(URL).json() == {"key": None, "on": True, "ask": True, "devices": []}
    assert as_user(ANA).post(URL, json=body(Browser("x"))).status_code == 503
    assert as_user(ANA).post(f"{URL}/off", json={"endpoint": "https://fcm.googleapis.com/a"}).status_code == 200  # signing out goes on
    assert as_user(ANA).post(f"{URL}/all-off").status_code == 204
    resp = as_user(ADA).get(ADMIN)
    assert resp.status_code == 503 and push_devices.SQL_FILE in resp.json()["detail"]


def missing(*_):
    from postgrest.exceptions import APIError

    def fail():
        raise APIError({"message": "not there", "code": "PGRST205", "details": None, "hint": None})

    query = SimpleNamespace(execute=fail)
    for name in ("select", "eq", "order", "limit", "delete"):
        setattr(query, name, lambda *a, **k: query)
    return query


@pytest.mark.parametrize("keys", [True, False])
def test_the_job_goes_on_without_the_sql(monkeypatch, keys):
    if keys:
        monkeypatch.setenv("VAPID_PRIVATE_KEY", web_push.new_private_key())
        monkeypatch.setenv("VAPID_SUBJECT", SITE)
    monkeypatch.setattr(push_sender, "START_DELAY", 0)
    monkeypatch.setattr(push_sender, "NOT_READY", 0.01)

    async def go():
        job = asyncio.create_task(push_sender.push_loop(None))
        await asyncio.sleep(0.2)
        assert not job.done()
        job.cancel()
        with pytest.raises(asyncio.CancelledError):
            await job

    asyncio.run(go())


def test_without_the_keys_nothing_is_taken_out(push, monkeypatch):
    monkeypatch.delenv("VAPID_PRIVATE_KEY")
    monkeypatch.setattr(push_sender, "START_DELAY", 0)
    asked = []
    push.functions["push_claim"] = lambda tables, p: asked.append(p) or []

    async def go():
        job = asyncio.create_task(push_sender.push_loop(None))
        await asyncio.sleep(0.2)
        job.cancel()

    asyncio.run(go())
    assert asked == [{"most": 0}]  # only what is too old goes


# -- what the devices get ----------------------------------------------------------------------------------------------------------
CREST = "https://crests.football-data.org/81.png"
KINDS = [
    (dict(kind="goal", title="GOAL! Barça 2–1 Real Madrid", body="Barça scored · La Liga", image=CREST),
     dict(title="⚽ GOAL! Barça 2–1 Real Madrid", body="Barça scored · La Liga", icon=CREST, tag="match-501", link="/results/501")),
    (dict(kind="goal", title="Red card: Vini Jr. (Real Madrid)", body="67’ · Barça 1–0 Real Madrid · La Liga", image=CREST, data={"card": "red"}),
     dict(kind="red_card", title="🟥 Red card: Vini Jr. (Real Madrid)", body="67’ · Barça 1–0 Real Madrid · La Liga", icon=CREST, link="/results/501")),
    (dict(kind="countdown", title="15 minutes to kick-off: Barça vs Real Madrid", body="La Liga", image=CREST, data={"kickoff": "2026-12-28T20:00:00Z"}),
     dict(title="15 minutes to kick-off", body="Barça vs Real Madrid · La Liga", icon=CREST, tag="match-501", kickoff="2026-12-28T20:00:00Z", link="/results/501")),
    (dict(kind="match_reminder", title="Kick-off: Barça vs Real Madrid", body="La Liga · live now"), dict(title="Kick-off: Barça vs Real Madrid", tag="match-501", link="/results/501")),
    (dict(kind="result", title="FT: Barça 2–1 Real Madrid", body="La Liga · Barça win"), dict(title="FT: Barça 2–1 Real Madrid", body="La Liga · Barça win", tag="match-501")),
    (dict(kind="schedule_change", title="Barça vs Real Madrid postponed"), dict(tag="match-501")),
    (dict(kind="player", title="Lamine Yamal scored", body="12 goals · 9 assists in La Liga this season", link="/players/7"), dict(title="Lamine Yamal scored", link="/players/7")),
    (dict(kind="standings", title="Barça up to 1st in La Liga", link="/teams/81"), dict(link="/teams/81")),
    (dict(kind="prediction", title="Prediction graded", link="/dashboard"), dict(link="/dashboard")),
    (dict(kind="comment_like", title="Ben liked your comment", link="/results/501"), dict(link="/results/501")),
    (dict(kind="comment_reply", title="Ben replied to you", link="/results/501?comment=4"), dict(link="/results/501?comment=4")),
    (dict(kind="community_mention", title="Ben mentioned you in Barça", body="“@Ana hi”", link="/community/12"), dict(title="Ben mentioned you in Barça", link="/community/12")),
    (dict(kind="community_invite", title="Join the Barça community?", link="/community"), dict(link="/notifications")),
    (dict(kind="community_match_invite", title="Barça vs Real Madrid", body="Join the chat?", link="/community/12"), dict(link="/notifications")),
    (dict(kind="announcement", title="We have news", link=None), dict(title="We have news", link="/notifications")),
    (dict(kind="account", title="Your commenting is paused", link=None), dict(link="/notifications")),
    (dict(kind="system", title="Notifications are working", link="/notifications"), dict(link="/notifications")),
]  # fmt: skip


@pytest.mark.parametrize("row, shown", KINDS, ids=[row["kind"] + str(i) for i, (row, _) in enumerate(KINDS)])
def test_every_kind_arrives(push, services, row, shown):
    turn_on(ANA, services.browser("phone"))
    saved = line(push, ANA, **{"link": "/results/501", **row})
    send_all(services)
    [(_, message)] = services.shown
    assert message["id"] == saved and message["kind"] == shown.get("kind", row["kind"]) and message.items() >= shown.items()
    if not message["kind"] in push_sender.OF_A_MATCH:
        assert message["tag"] == f"line-{saved}"  # only the lines of a match replace each other
    assert ANA["id"] not in str(message)


def test_a_crest_no_system_can_show_is_left_out(push, services):
    turn_on(ANA, services.browser("phone"))
    goal(push, ANA, image="https://crests.football-data.org/760.svg")
    send_all(services)
    assert "icon" not in services.shown[0][1]


def test_people_are_talking(push, services):
    turn_on(ANA, services.browser("phone"))
    push.tables["push_messages"] = [{"user_id": ANA["id"], "data": {"room_id": 12, "name": "Barça"}}]
    send_all(services)
    [(_, message)] = services.shown
    assert message == {"kind": "community_talking", "title": "People are talking in Barça", "body": "Have a look when you like", "tag": "talking-12", "link": "/community/12"}
    assert "Urgency" not in services.requests[0].headers


def test_the_job_asks_for_busy_rooms_with_their_names(push, monkeypatch):
    told = []
    rooms = [{"id": 1, "kind": "general", "club_id": None, "name": None}, {"id": 12, "kind": "club", "club_id": 81, "name": None}, {"id": 13, "kind": "match", "club_id": None, "name": "Barça vs Real Madrid"}]
    push.functions |= {"push_busy_rooms": lambda t, p: rooms, "push_talking": lambda t, p: told.append((p["room"], p["room_name"])) or 2}
    svc = SimpleNamespace(onboarding_catalog=catalog)
    assert asyncio.run(push_sender.tell_talking(svc)) == 6
    assert told == [(1, "General"), (12, "Barça"), (13, "Barça vs Real Madrid")]
    push.functions["push_busy_rooms"] = lambda t, p: []
    assert asyncio.run(push_sender.tell_talking(None)) == 0  # then it asks for nothing else


async def catalog():
    return [{"id": 81, "name": "FC Barcelona", "short_name": "Barça", "league": "La Liga"}]


# -- sending -----------------------------------------------------------------------------------------------------------------------------
def test_to_all_devices_of_the_right_person(push, services):
    for user, name in ((ANA, "phone"), (ANA, "laptop"), (BEN, "tablet")):
        turn_on(user, services.browser(name))
    goal(push, ANA)
    send_all(services)
    assert sorted(name for name, _ in services.shown) == ["laptop", "phone"]
    assert all(d["last_ok_at"] for d in listed(ANA)) and listed(BEN)[0]["last_ok_at"] is None
    assert as_user(ADA).get(ADMIN).json()["sent"] == 2


def test_two_servers_and_a_restart_send_it_once(push, services):
    turn_on(ANA, services.browser("phone"))
    for i in range(30):
        line(push, ANA, f"Line {i}")

    async def two():
        await asyncio.gather(run(make(services), 3), run(make(services), 3))

    asyncio.run(two())
    send_all(services, 2)  # and again after a restart
    assert sorted(services.told("phone")) == sorted(f"Line {i}" for i in range(30))


def test_of_one_match_only_the_last_goes_out(push, services):
    turn_on(ANA, services.browser("phone"))
    goal(push, ANA, "1–0")
    goal(push, ANA, "2–0")
    line(push, ANA, "Ben liked your comment")
    send_all(services)
    assert sorted(services.told("phone")) == ["Ben liked your comment", "⚽ GOAL! Barça 2–0 Real Madrid"]


def test_red_cards_stay_beside_the_goal(push, services):  # noqa: F811
    turn_on(ANA, services.browser("phone"))
    goal(push, ANA, "1–0")
    for player in ("Vini Jr.", "Rodrygo"):
        line(push, ANA, f"Red card: {player} (Real Madrid)", "goal", data={"card": "red"})
    goal(push, ANA, "2–0")
    send_all(services)
    assert sorted(services.told("phone")) == ["⚽ GOAL! Barça 2–0 Real Madrid", "🟥 Red card: Rodrygo (Real Madrid)", "🟥 Red card: Vini Jr. (Real Madrid)"]


def test_what_became_too_old_on_the_way_is_not_sent(push, services):
    turn_on(ANA, services.browser("phone"))
    goal(push, ANA, created_at=now(601))
    line(push, ANA, "An hour ago", created_at=now(3600))
    line(push, ANA, "Too long ago", created_at=now(7201))
    send_all(services)
    assert services.told("phone") == ["An hour ago"]
    assert 3590 <= int(services.requests[0].headers["TTL"]) <= 3600


@pytest.mark.parametrize("code", [404, 410])
def test_a_gone_address_is_deleted(push, services, code):
    turn_on(ANA, services.browser("old", "fcm.googleapis.com", code))
    turn_on(ANA, services.browser("phone"))
    line(push, ANA)
    send_all(services)
    assert len(listed(ANA)) == 1 and services.told("phone") == ["Someone liked your comment"]
    numbers = as_user(ADA).get(ADMIN).json()
    assert (numbers["sent"], numbers["failed"], numbers["problem"]) == (1, 0, None)


@pytest.mark.parametrize("answer", [404, 410, 429, 503, httpx.ConnectError("no"), httpx.ConnectTimeout("no")])
def test_a_second_try_when_it_surely_was_not_taken(push, services, answer):
    turn_on(ANA, services.browser("phone", "fcm.googleapis.com", answer, 201))
    line(push, ANA)
    send_all(services)
    assert len(services.requests) == 2 and len(services.shown) == 1 and len(listed(ANA)) == 1


@pytest.mark.parametrize("answer, problem", [
    (httpx.ReadTimeout("no"), "The push service of Google took too long to answer."),
    (httpx.ReadError("no"), "The push service of Google couldn’t be reached."),
    (500, "The push service of Google refused a notification (500)."),
    (400, "The push service of Google refused a notification (400)."),
    (httpx.Response(429, headers={"Retry-After": "120"}), "The push service of Google asks us to send less (429)."),
    (403, "The push service of Google doesn’t accept our keys (403). Were they changed? Devices get the new ones when their person opens the site."),
])  # fmt: skip
def test_no_second_try_when_it_may_have_been_taken_or_makes_no_sense(push, services, answer, problem):
    turn_on(ANA, services.browser("phone", "fcm.googleapis.com", answer, 201))
    line(push, ANA)
    send_all(services)
    assert len(services.requests) == 1
    numbers = as_user(ADA).get(ADMIN).json()
    assert (numbers["sent"], numbers["failed"], numbers["problem"]) == (0, 1, problem)
    assert len(listed(ANA)) == 1  # the device stays


def test_gone_only_if_it_says_so_twice_and_nobody_waits_for_that(push, services, monkeypatch):
    monkeypatch.setattr(push_sender, "GONE_AFTER", 0.2)
    for i in range(20):
        turn_on({"id": f"old{i}"}, services.browser(f"old{i}", "fcm.googleapis.com", 410))
        line(push, {"id": f"old{i}"})
    turn_on(BEN, services.browser("new", "fcm.googleapis.com", 410, 201))  # just turned on: Google knows it a moment later
    turn_on(ANA, services.browser("phone"))
    line(push, BEN)
    line(push, ANA)
    began = push_sender.time.monotonic()
    arrived = {}
    services.shown = SimpleNamespace(append=lambda it: arrived.setdefault(it[0], push_sender.time.monotonic() - began))
    send_all(services)
    assert arrived["phone"] < 0.2 <= arrived["new"] < 1  # with 8 turns, 20 that wait would take 3 rounds
    assert [d["user_id"] for d in push.tables["push_devices"]] == [BEN["id"], ANA["id"]]


def test_a_service_that_is_down_is_left_alone_for_a_minute(push, services, monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(push_sender.time, "monotonic", lambda: clock[0])
    for i in range(40):
        user = {"id": f"m{i}"}
        turn_on(user, services.browser(f"m{i}", "updates.push.services.mozilla.com", httpx.ReadTimeout("no")))
        line(push, user)
    turn_on(ANA, services.browser("phone"))
    line(push, ANA)
    sender = make(services)
    asyncio.run(run(sender))
    asked = sum(r.url.host.endswith("mozilla.com") for r in services.requests)
    assert push_sender.FAILURES <= asked <= push_sender.FAILURES + push_sender.AT_ONCE and services.told("phone")
    assert as_user(ADA).get(ADMIN).json()["failed"] == 40
    services.answers["m0"][0] = 201
    line(push, {"id": "m0"}, "Still down")
    asyncio.run(run(sender))
    assert services.told("m0") == []
    clock[0] += 61
    line(push, {"id": "m0"}, "Up again")
    asyncio.run(run(sender))
    assert services.told("m0") == ["Up again"]


def test_a_slow_service_holds_up_only_its_own(push, services):
    async def slowly():
        nonlocal most, there
        there += 1
        most = max(most, there)
        await asyncio.sleep(0.05)
        there -= 1
        return 201

    most = there = 0
    for i in range(24):
        turn_on({"id": f"m{i}"}, services.browser(f"m{i}", "updates.push.services.mozilla.com", slowly))
        line(push, {"id": f"m{i}"})
    for i in range(24):
        turn_on({"id": f"g{i}"}, services.browser(f"g{i}"))
        line(push, {"id": f"g{i}"})
    send_all(services)
    assert most == push_sender.AT_ONCE and len(services.shown) == 48
    order = [name[0] for name, _ in services.shown]
    assert "m" not in order[:24]  # Google's were all done before the first slow one


def test_never_more_underway_than_fit_into_memory(push, services, monkeypatch):
    monkeypatch.setattr(push_sender, "UNDERWAY", 5)
    hold = {}

    async def wait():
        await hold["open"].wait()
        return 201

    turn_on(ANA, services.browser("phone", "fcm.googleapis.com", wait))
    for i in range(12):
        line(push, ANA, f"Line {i}")

    async def go():
        hold["open"] = asyncio.Event()
        sender = make(services)
        assert await sender.look() is True and len(sender.underway) == 5
        assert await sender.look() is True and len(sender.underway) == 5  # full: the others stay in the queue
        hold["open"].set()
        await asyncio.wait(sender.underway)
        await sender.look()
        await asyncio.wait(sender.underway)
        assert await sender.look() is False  # the last two
        await asyncio.wait(sender.underway)

    asyncio.run(go())
    assert len(services.told("phone")) == 12


def test_when_the_server_stops_what_is_underway_is_finished(push, services, monkeypatch):
    async def slowly():
        await asyncio.sleep(0.1)
        return 201

    turn_on(ANA, services.browser("phone", "fcm.googleapis.com", slowly))
    line(push, ANA)
    monkeypatch.setattr(push_sender, "START_DELAY", 0)

    async def go():
        monkeypatch.setattr(push_sender, "_sender", make(services))
        job = asyncio.create_task(push_sender.push_loop(None))
        while not services.requests:
            await asyncio.sleep(0.001)
        job.cancel()
        with pytest.raises(asyncio.CancelledError):
            await job

    asyncio.run(go())
    assert len(services.shown) == 1 and as_user(ADA).get(ADMIN).json()["sent"] == 1


def test_when_the_server_stops_while_it_takes_them_out_they_are_still_sent(push, services, monkeypatch):
    turn_on(ANA, services.browser("phone"))
    line(push, ANA)
    monkeypatch.setattr(push_sender, "START_DELAY", 0)
    claimed, rpc = [], push_devices.rpc

    def slowly(name, params):
        rows = rpc(name, params)
        if name == "push_claim":
            claimed.append(rows)  # the database has given them out, but the answer is still on its way
            time.sleep(0.1)
        return rows

    monkeypatch.setattr(push_devices, "rpc", slowly)

    async def go():
        monkeypatch.setattr(push_sender, "_sender", make(services))
        job = asyncio.create_task(push_sender.push_loop(None))
        while not claimed:
            await asyncio.sleep(0.001)
        job.cancel()
        with pytest.raises(asyncio.CancelledError):
            await job

    asyncio.run(go())
    assert len(services.told("phone")) == 1


def test_one_that_became_too_old_on_the_way_is_not_sent(push, services):
    turn_on(ANA, services.browser("phone"))

    async def go():
        sender = make(services)
        for seconds in (601, 5):  # a goal is of use for 10 minutes
            row = {"id": 1, "user_id": ANA["id"], "notification_id": 1, "kind": "goal", "title": f"{seconds} s old", "body": "", "link": None, "image": None, "data": {}, "created_at": now(seconds), "urgent": True}
            await sender._row({**row, "devices": push.tables["push_devices"]})
        assert sender.failed == 0  # it isn't a failure

    asyncio.run(go())
    assert services.told("phone") == ["⚽ 5 s old"]


def test_nothing_in_demo_mode(push, services, monkeypatch):
    turn_on(ANA, services.browser("phone"))
    line(push, ANA)
    monkeypatch.setattr(push_sender, "START_DELAY", 0)
    monkeypatch.setattr(push_sender, "demo_mode", lambda: True)
    monkeypatch.setattr(push_sender, "_sender", make(services))
    asyncio.run(asyncio.wait_for(push_sender.push_loop(None), 1))
    assert not services.requests


def test_the_job_never_dies_and_sends_within_seconds(push, services, monkeypatch):
    monkeypatch.setattr(push_sender, "START_DELAY", 0)
    monkeypatch.setattr(push_sender.asyncio, "sleep", quickly)
    turn_on(ANA, services.browser("phone"))
    push.fail = "the database is away"

    async def go():
        monkeypatch.setattr(push_sender, "_sender", make(services))
        job = asyncio.create_task(push_sender.push_loop(None))
        await real_sleep(0.05)
        push.fail = None
        goal(push, ANA)
        await real_sleep(0.1)
        assert not job.done()
        job.cancel()

    asyncio.run(go())
    assert services.told("phone") == ["⚽ GOAL! Barça 2–1 Real Madrid"] and push_sender.EVERY <= 5


real_sleep = asyncio.sleep


async def quickly(seconds):
    await real_sleep(min(seconds, 0.01))


def test_the_database_is_never_asked_on_the_event_loop(push, services):
    turn_on(ANA, services.browser("phone"))
    goal(push, ANA)
    before = push.loop_calls
    send_all(services)
    assert push.loop_calls == before and services.shown


def test_numbers_that_could_not_be_saved_do_not_stop_it_and_gone_devices_go_later(push, services):
    turn_on(ANA, services.browser("old", "fcm.googleapis.com", 410))
    line(push, ANA)
    report = push.functions.pop("push_report")
    sender = send_all(services)
    assert len(listed(ANA)) == 1
    push.functions["push_report"] = report
    asyncio.run(sender.report())
    assert listed(ANA) == []


def test_no_addresses_and_no_tokens_in_the_log(push, services, caplog):
    caplog.set_level(logging.DEBUG)
    for name, answer in (("good", 201), ("gone", 410), ("bad", 403), ("slow", httpx.ReadTimeout("https://fcm.googleapis.com/fcm/send/slow")), ("odd", ValueError("https://fcm.googleapis.com/fcm/send/odd"))):
        turn_on(ANA, services.browser(name, "fcm.googleapis.com", answer))
    line(push, ANA)
    send_all(services)
    assert len(services.requests) == 6 and "fcm/send" not in caplog.text and "vapid" not in caplog.text and "eyJ" not in caplog.text
    assert "Push: " in caplog.text
    assert "/fcm/" not in str(push.tables["reports"])


def test_looking_every_few_seconds_does_not_fill_the_log(caplog):
    caplog.set_level(logging.INFO)

    async def answer(request):
        return httpx.Response(200)

    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as client:
            await client.post("https://db.example/rest/v1/rpc/push_claim")
            await client.post("https://db.example/rest/v1/rpc/chat_page")

    asyncio.run(go())
    assert "push_claim" not in caplog.text and "chat_page" in caplog.text


# -- the test button -----------------------------------------------------------------------------------------------------------------------
def test_a_test_is_not_for_everyone(push, services, monkeypatch):
    phone = turn_on(ANA, services.browser("phone"))
    monkeypatch.setattr(push_sender, "_sender", make(services))
    assert as_user(ANA).post(f"{URL}/{phone}/test").status_code == 403
    assert services.shown == [] and len(listed(ANA)) == 1


@pytest.mark.parametrize("user, other", [(MO, ADA), (ADA, MO)])
def test_a_test_goes_only_to_that_device(push, services, monkeypatch, user, other):
    phone, laptop = turn_on(user, services.browser("phone")), turn_on(user, services.browser("laptop"))
    monkeypatch.setattr(push_sender, "_sender", make(services))
    assert as_user(user).post(f"{URL}/{phone}/test").status_code == 204
    assert [(name, m["kind"]) for name, m in services.shown] == [("phone", "test")]
    assert push.tables.get("notifications", []) == []  # not a line in the bell
    assert as_user(other).post(f"{URL}/{laptop}/test").status_code == 410 and len(services.shown) == 1


def test_a_test_says_what_went_wrong(push, services, monkeypatch):
    gone = turn_on(MO, services.browser("gone", "fcm.googleapis.com", 410))
    bad = turn_on(MO, services.browser("bad", "fcm.googleapis.com", 400))
    monkeypatch.setattr(push_sender, "_sender", make(services))
    assert as_user(MO).post(f"{URL}/{gone}/test").status_code == 410
    resp = as_user(MO).post(f"{URL}/{bad}/test")
    assert (resp.status_code, resp.json()["detail"]) == (502, "The push service of Google refused a notification (400).")
    monkeypatch.setattr(notifications_router, "_tests", RateLimiter(0, 60))
    assert as_user(MO).post(f"{URL}/{bad}/test").status_code == 429
    monkeypatch.delenv("VAPID_PRIVATE_KEY")
    monkeypatch.setattr(notifications_router, "_tests", RateLimiter(9, 60))
    assert as_user(MO).post(f"{URL}/{bad}/test").status_code == 503


# -- /admin ----------------------------------------------------------------------------------------------------------------------------------
USUAL = {"on": True, "ask": True, "people": 15, "minutes": 30, "per_day": 7, "gap": 60}


def log(db):  # noqa: F811
    return [(e["action"], e["room_name"]) for e in db.tables.get("moderation_log", [])]


def test_the_box(push, services):
    for user, name in ((ANA, "a"), (ANA, "b"), (BEN, "c")):
        turn_on(user, services.browser(name))
    assert as_user(ADA).get(ADMIN).json() == {
        "ready": True, "settings": USUAL, "people": 2, "devices": 3, "sent": 0, "failed": 0, "problem": None, "problem_at": None,
        "limits": {"people": {"least": 3, "most": 100}, "minutes": {"least": 5, "most": 120}, "per_day": {"least": 1, "most": 20}, "gap": {"least": 15, "most": 720}},
    }  # fmt: skip


def test_the_switch_for_everyone(push, services):
    turn_on(ANA, services.browser("phone"))
    assert as_user(ADA).put(ADMIN, json={"on": False}).json() == {**USUAL, "on": False}
    assert as_user(ANA).get(URL).json()["on"] is False
    goal(push, ANA)
    send_all(services)
    assert services.requests == []
    as_user(ADA).put(ADMIN, json={"on": False})  # nothing to change, nothing in the log
    as_user(ADA).put(ADMIN, json={"on": True})
    assert log(push) == [("push_off", None), ("push_on", None)]


def test_the_switch_for_asking(push, services):
    device = turn_on(ANA, services.browser("phone"))
    assert as_user(ADA).put(ADMIN, json={"ask": False}).json() == {**USUAL, "ask": False}
    mine = as_user(ANA).get(URL).json()
    assert (mine["on"], mine["ask"], [d["id"] for d in mine["devices"]]) == (True, False, [device])
    goal(push, ANA)
    send_all(services)
    assert len(services.requests) == 1  # it is only about the question
    as_user(ADA).put(ADMIN, json={"ask": False})
    as_user(ADA).put(ADMIN, json={"on": False, "ask": True, "people": 20})
    assert [action for action, _ in log(push)] == ["push_ask_off", "push_off", "push_ask_on", "push_talking"]
    assert as_user(ADA).get(ADMIN).json()["settings"] == {**USUAL, "on": False, "people": 20}


def test_the_numbers(push):
    assert as_user(ADA).put(ADMIN, json={"people": 20, "gap": 90}).json() == {**USUAL, "people": 20, "gap": 90}
    assert as_user(ADA).get(ADMIN).json()["settings"] == {**USUAL, "people": 20, "gap": 90}
    assert log(push) == [("push_talking", "20 people within 30 minutes, at most 7 a day, 90 minutes between two")]
    as_user(ADA).put(ADMIN, json={"on": False, "per_day": 3})
    assert log(push)[1:] == [("push_off", None), ("push_talking", "20 people within 30 minutes, at most 3 a day, 90 minutes between two")]
    assert as_user(ADA).get(ADMIN).json()["settings"] == {"on": False, "ask": True, "people": 20, "minutes": 30, "per_day": 3, "gap": 90}


@pytest.mark.parametrize("wrong", [{"people": 2}, {"people": 101}, {"minutes": 4}, {"minutes": 121}, {"per_day": 0}, {"per_day": 21}, {"gap": 14}, {"gap": 721}, {"people": "20"}, {"people": 20.5}, {"on": 1}, {"ask": 0}, {"other": 1}])
def test_only_sensible_numbers(push, wrong):
    assert as_user(ADA).put(ADMIN, json=wrong).status_code == 422 and log(push) == []


def test_the_limits_are_those_of_the_sql():
    sql = open(push_devices.SQL_FILE.removeprefix("backend/")).read()
    for name, numbers in push_devices.LIMITS.items():
        assert sql.count(f"push_number('{name}', {', '.join(map(str, numbers))})") == sql.count(f"push_number('{name}'") > 0


def test_only_admins(push):
    for user in (ANA, MO):
        assert as_user(user).get(ADMIN).status_code == 403 and as_user(user).put(ADMIN, json={"on": False}).status_code == 403
