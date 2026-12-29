"""How much the server sends out by itself: the counter with its log line (app/core/outbound.py), and whole hours of all its jobs."""

import asyncio
import logging
import re
from datetime import timedelta

import httpx
import pytest

from app.core import outbound
from app.database import init_supabase_client
from app.services import community_live, push_sender, web_push
from app.services.ai.base import post_json
from app.services.providers import ApiFootballProvider, FootballDataProvider, HighlightlyProvider, TheSportsDbProvider, WikipediaProvider, wikipedia_http
from tests.pretend_supabase import PretendSupabase
from tests.whole_hours import START, Server


@pytest.fixture(autouse=True)
def from_zero():
    outbound.take()
    yield
    outbound.take()


@pytest.fixture
def supabase():
    pretend = PretendSupabase()
    yield pretend
    pretend.close()


# -- the counter ---------------------------------------------------------------------------------------------------------
def test_it_counts_what_supabase_really_gets(supabase, monkeypatch):
    client = supabase.client(monkeypatch)
    client.table("api_cache").upsert({"cache_key": "k", "payload": "é" * 500}, on_conflict="cache_key").execute()
    client.table("api_cache").select("payload").eq("cache_key", "a b&c").execute()
    supabase.db.functions["push_claim"] = lambda tables, params: []
    client.rpc("push_claim", {"most": 3}).execute()
    got = supabase.got
    assert outbound.take() == {"supabase api_cache": got["api_cache"], "supabase push_claim": got["rpc/push_claim"]} and min(got.values()) > 0


def test_each_service_has_its_group(monkeypatch):
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", lambda _, request: httpx.Response(200, json={"Key": "avatars/me.png", "Id": "1", "id": "1", "aud": "", "created_at": "2026-12-25T10:00:00Z", "app_metadata": {}, "user_metadata": {}}))
    client = init_supabase_client()
    client.auth.get_user("header.payload.signature")
    client.storage.from_("avatars").upload("me.png", b"x" * 5000)
    sent = outbound.take()
    assert sent.keys() == {"supabase sign-in", "supabase photos"} and sent["supabase photos"] > 5000


def test_the_other_services(monkeypatch):
    answer = httpx.MockTransport(lambda request: httpx.Response(200, json={"response": [], "errors": []}))

    async def go():
        for provider in (FootballDataProvider("key", transport=answer), TheSportsDbProvider("key", transport=answer), HighlightlyProvider("key", transport=answer), ApiFootballProvider("key", transport=answer), WikipediaProvider(transport=answer)):
            await provider.get("x")
            assert outbound.take().keys() == {provider.name}
        await post_json("https://ai.example/x", {"x-goog-api-key": "key"}, {"a": 1}, answer, provider="gemini", model="m")
        assert outbound.take().keys() == {"gemini"}
        wikipedia = wikipedia_http()
        assert len(wikipedia.event_hooks["request"]) == 1
        await wikipedia.aclose()
        sender = push_sender.Sender(web_push.Keys, answer)
        await sender._post({"url": "https://fcm.googleapis.com/fcm/send/device", "content": b"x" * 100, "headers": {}})
        [(group, sent)] = outbound.take().items()
        assert group == "push services" and sent > 100

    asyncio.run(go())


def test_the_live_messages_of_community_are_counted():
    """Tests replace this client, so its own hook is looked up in the code."""
    source = open(community_live.__file__).read()
    assert "event_hooks=outbound.hooks(outbound.SUPABASE)" in source


def test_a_second_try_is_counted_too(monkeypatch):
    errors = [httpx.RemoteProtocolError("Server disconnected")]

    def handle(_, request):
        if errors:
            raise errors.pop()
        return httpx.Response(200, json=[])

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", handle)
    client = init_supabase_client()
    client.table("follows").select("id").execute()
    twice = outbound.take()["supabase follows"]
    client.table("follows").select("id").execute()
    assert twice == 2 * outbound.take()["supabase follows"]


def test_there_are_never_many_groups_and_an_odd_address_is_no_group():
    client = httpx.Client(transport=httpx.MockTransport(lambda request: httpx.Response(200)), event_hooks=outbound.hooks(outbound.SUPABASE))
    for n in range(200):
        client.get(f"https://x.supabase.co/rest/v1/table_{'abcdefghij'[n // 20]}{'abcdefghijklmnopqrst'[n % 20]}")
    client.get("https://x.supabase.co/rest/v1/11111111-1111-1111-1111-111111111111/secret?key=1")
    sent = outbound.take()
    assert len(sent) == outbound.MOST_GROUPS + 1 and sent[outbound.OTHER] > 0 and not any("1111" in group for group in sent)


def test_a_request_that_cannot_be_counted_is_sent(monkeypatch, caplog):
    monkeypatch.setattr(outbound, "size", lambda request: 1 / 0)
    client = httpx.Client(transport=httpx.MockTransport(lambda request: httpx.Response(200)), event_hooks=outbound.hooks("x"))
    assert client.get("https://x.example/secret").status_code == 200
    assert "ZeroDivisionError" in caplog.text and "secret" not in "".join(r.getMessage() for r in caplog.records if r.name == outbound.__name__)


def test_the_log_line(monkeypatch, caplog):
    caplog.set_level(logging.INFO, outbound.__name__)
    slept = []

    async def sleep(seconds):
        slept.append(seconds)
        if len(slept) > 2:
            raise asyncio.CancelledError
        if len(slept) == 1:
            outbound._sent.update({f"group {n}": n * 100_000 for n in range(1, 8)})

    monkeypatch.setattr(outbound.asyncio, "sleep", sleep)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(outbound.outbound_log_loop())
    assert slept == [3600] * 3
    assert [r.getMessage() for r in caplog.records] == [
        "Sent out in the last hour: 2.80 MB (most: group 7 0.70, group 6 0.60, group 5 0.50, group 4 0.40, group 3 0.30)",
        "Sent out in the last hour: 0.00 MB",
    ]


# -- whole hours of all jobs -----------------------------------------------------------------------------------------------
@pytest.fixture
def server(monkeypatch):
    servers = []

    def start(*args, **more):
        servers.append(Server(monkeypatch, *args, **more))
        return servers[-1]

    yield start
    for each in servers:
        each.supabase.close()


def used(server, hour):
    """MB in this hour, the first is 0."""
    return (server.hourly[hour].total() - (server.hourly[hour - 1].total() if hour else 0)) / 1e6


def test_an_idle_hour(server, caplog):
    """3.2 MB before. The first hour also has what is sent once after a start."""
    caplog.set_level(logging.INFO, outbound.__name__)
    idle = server(0)
    idle.run(121)
    assert used(idle, 1) < 1.2
    lines = [r.getMessage() for r in caplog.records if r.name == outbound.__name__]
    assert len(lines) == 2 and re.fullmatch(r"Sent out in the last hour: \d\.\d\d MB \(most: (supabase \w+ \d\.\d\d(, )?){5}\)", lines[1])
    assert abs(float(lines[1].split()[6]) - used(idle, 1)) < 0.05  # the log says what really arrived
    assert not re.search(r"https?:|127\.0|xxx|\?", lines[1])


def test_an_hour_with_60_matches_live(server):
    """7.8 MB before."""
    live = server(60, START - timedelta(hours=1))
    live.run(120)
    assert used(live, 1) < 3.5
    assert live.football.most_in_a_minute() <= 10


def told(server):
    """What the person got about the two matches of their clubs, and how often."""
    return sorted(n["dedupe_key"].split(":2026")[0] for n in server.supabase.db.tables["notifications"] if n["kind"] in ("goal", "countdown", "match_reminder", "result"))


def due(football):
    keys = []
    for n in (0, 1):
        match, score = 500000 + n, {"h": 0, "a": 0}
        keys += [f"soon60:{match}", f"soon15:{match}", f"live:{match}", f"result:{match}"]
        for _, side in football.goals[n]:
            score[side] += 1
            keys.append(f"goal:{match}:{score['h']}-{score['a']}")
    return sorted(keys)


@pytest.mark.parametrize("minutes, down", [((205,), None), ((61.5, 9.7, 24, 9.9, 3, 17.3, 29.5, 1.8, 50), None), ((70, 45, 60, 30), (115, 119))], ids=["none", "many", "without-the-football-data"])
def test_restarts_repeat_nothing_and_lose_nothing(server, minutes, down):
    """A new process starts with a table that can be 10 minutes behind. `down`: from which to which minute the provider doesn't answer, just after a start."""
    one = server(6, START - timedelta(minutes=70), total=12)
    football = one.football
    if down:
        football.down = [START + timedelta(minutes=m - 70) for m in down]
    one.run(*minutes)
    got = [key for key in told(one) if not key.startswith("upcoming:")]
    assert len(due(football)) >= 11 and got == due(football)
    assert len(one.phone.shown) == len(one.supabase.db.tables["notifications"])  # each once on the phone
    assert football.most_in_a_minute() <= 10
