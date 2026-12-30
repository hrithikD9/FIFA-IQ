"""Phones get a notification as soon as the server has written it, without asking the database every 3 seconds (app/core/written.py, push_sender.py).
The clock is a pretend one, so the seconds here are those of the app."""

import asyncio
import logging
import re
import threading
import time
from collections import deque
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pytest
from starlette.concurrency import run_in_threadpool

from app.core import written
from app.core.retry_reads import READ_FUNCTIONS
from app.database import init_supabase_client
from app.services import push_devices, push_sender
from tests.pretend_supabase import PretendSupabase
from tests.push_db import now as at
from tests.test_community import ANA, db, football, realtime  # noqa: F401 (fixtures)
from tests.test_push import goal, line, make, push, services, turn_on  # noqa: F401 (fixtures)
from tests.whole_hours import Clock

BACKEND = Path(__file__).resolve().parents[1]


@pytest.fixture
def job(push, services, monkeypatch):  # noqa: F811
    """The push job of a server with one phone. `looks`: at which second it asked the database."""

    class Job:
        during = None

        def seconds(self):
            return time.monotonic() - self.began

        def run(self, work):
            async def go():
                monkeypatch.setattr(push_sender, "_sender", make(services))
                self.began = time.monotonic()
                loop = asyncio.create_task(push_sender.push_loop(None))
                try:
                    await work()
                finally:
                    loop.cancel()
                    await asyncio.gather(loop, return_exceptions=True)

            clock.run(go())

    turn_on(ANA, services.browser("phone"))
    clock, job, claim = Clock(monkeypatch, datetime.now(timezone.utc)), Job(), push.functions["push_claim"]
    job.looks = []

    def noted(tables, params):
        job.looks.append(job.seconds())
        rows = claim(tables, params)
        if job.during:
            job.during()
        return rows

    push.functions |= {"push_claim": noted, "push_busy_rooms": lambda tables, params: []}
    return job


def wake():
    """As the hook does it, from the thread that wrote."""
    if written.tell:
        written.tell()


async def arrives(services, many=1):  # noqa: F811
    while len(services.shown) < many:
        await asyncio.sleep(0.05)


def test_a_wake_sends_at_once(job, push, services):  # noqa: F811
    async def work():
        await asyncio.sleep(24)  # well between two looks
        written_at = job.seconds()
        goal(push, ANA, created_at=at())
        await run_in_threadpool(wake)
        await arrives(services)
        assert job.seconds() - written_at < 1

    job.run(work)
    assert services.told("phone") == ["⚽ GOAL! Barça 2–1 Real Madrid"]


def test_a_wake_during_a_look_is_not_lost(job, push, services):  # noqa: F811
    def once():
        job.during = None
        goal(push, ANA, created_at=at())  # after this look has read the queue
        wake()

    async def work():
        await asyncio.sleep(5)
        job.during = once
        await arrives(services)

    job.run(work)
    first, second = job.looks[:2]
    assert push_sender.EVERY <= second - first < push_sender.EVERY + 1


def test_many_wakes_give_one_look_in_three_seconds(job):
    async def work():
        await asyncio.sleep(20)
        job.looks.clear()
        for _ in range(300):
            await run_in_threadpool(wake)
            await asyncio.sleep(0.1)

    job.run(work)
    gaps = [b - a for a, b in zip(job.looks, job.looks[1:])]
    assert 9 <= len(job.looks) <= 11 and min(gaps) >= push_sender.EVERY


def test_without_a_wake_it_looks_every_30_seconds(job, push, services):  # noqa: F811
    async def work():
        await asyncio.sleep(12)
        goal(push, ANA, created_at=at())  # by another server
        before = job.seconds()
        await arrives(services)
        assert job.seconds() - before <= 31
        services.shown.clear()
        await asyncio.sleep(20)
        job.looks.clear()
        await asyncio.sleep(600)

    job.run(work)
    assert 19 <= len(job.looks) <= 21


def test_while_more_waits_it_goes_on_at_once(job, push, services, monkeypatch):  # noqa: F811
    monkeypatch.setattr(push_sender, "UNDERWAY", 5)

    async def work():
        await asyncio.sleep(24)
        job.looks.clear()
        for n in range(12):
            line(push, ANA, link=f"/results/{n}", created_at=at())
        await run_in_threadpool(wake)
        await arrives(services, 12)

    job.run(work)
    assert len(job.looks) == 3 and job.looks[-1] - job.looks[0] < 3


def test_what_was_sent_is_saved_soon_after(job, push, services):  # noqa: F811
    """The numbers on /admin, and devices that are gone, don't wait for the next 30 seconds."""

    async def slowly():
        await asyncio.sleep(1)
        return httpx.Response(201)

    services.answers["phone"] = deque([slowly])

    async def work():
        await asyncio.sleep(24)
        goal(push, ANA, created_at=at())
        await run_in_threadpool(wake)
        await arrives(services)
        await asyncio.sleep(4)
        assert push.tables["reports"][0]["good"] == [1]

    job.run(work)


def test_a_wake_from_another_thread_is_noticed_while_the_loop_sleeps(push, services, monkeypatch):  # noqa: F811
    """With the real clock, and nothing else that could wake the loop."""
    for name, seconds in {"START_DELAY": 0, "EVERY": 0.02, "UNTOLD": 5}.items():
        monkeypatch.setattr(push_sender, name, seconds)
    push.functions["push_busy_rooms"] = lambda tables, params: []
    turn_on(ANA, services.browser("phone"))
    written_at = []

    def write():
        time.sleep(0.3)
        goal(push, ANA)
        written_at.append(time.monotonic())
        wake()

    async def go():
        arrived = asyncio.Event()

        async def answer():
            arrived.set()
            return httpx.Response(201)

        services.answers["phone"] = deque([answer])
        monkeypatch.setattr(push_sender, "_sender", make(services))
        loop = asyncio.create_task(push_sender.push_loop(None))
        threading.Thread(target=write).start()
        await arrived.wait()
        loop.cancel()
        await asyncio.gather(loop, return_exceptions=True)

    asyncio.run(go())
    assert time.monotonic() - written_at[0] < 2


def test_a_job_that_has_ended_is_not_woken_any_more(job):
    async def work():
        await asyncio.sleep(12)
        assert written.tell

    job.run(work)
    assert written.tell is None


# -- the hook ------------------------------------------------------------------------------------------------------------------------
@pytest.fixture
def network(monkeypatch):
    """The app's Supabase client on a pretend network, and how often it told that something was written."""

    class Network:
        code, told = 200, 0

        def tell(self):
            self.told += 1

    network = Network()
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", lambda _, request: httpx.Response(network.code, json=[{"id": 1}] if network.code < 300 else {"message": "no", "code": "1"}))
    monkeypatch.setattr(written, "tell", network.tell)
    network.client = init_supabase_client()
    return network


WRITES = [
    lambda c: c.table("notifications").insert({"title": "x"}),
    lambda c: c.table("notifications").upsert([{"title": "x"}], on_conflict="user_id,dedupe_key", ignore_duplicates=True),
    lambda c: c.rpc("match_alerts_send", {"alerts": []}),
    lambda c: c.rpc("chat_post_mentioning", {}),
    lambda c: c.rpc("chat_match_create", {}),
    lambda c: c.rpc("push_talking", {"room": 1, "room_name": "x"}),
    lambda c: c.table("a_table_of_tomorrow").insert({"id": 1}),
]
OTHERS = [
    lambda c: c.table("notifications").select("*"),
    lambda c: c.table("api_cache").upsert({"cache_key": "k"}),
    lambda c: c.table("api_cache").update({"expires_at": "x"}).eq("cache_key", "k"),
    lambda c: c.table("api_request_logs").insert({"provider": "p"}),
    lambda c: c.table("notifier_state").upsert({"key": "k"}),
    lambda c: c.rpc("push_claim", {"most": 1}),
    lambda c: c.rpc("push_report", {}),
    *(lambda c, name=name: c.rpc(name, {}) for name in sorted(READ_FUNCTIONS)),
]


@pytest.mark.parametrize("write", WRITES)
def test_a_write_is_told_once(network, write):
    write(network.client).execute()
    assert network.told == 1


@pytest.mark.parametrize("other", OTHERS)
def test_what_cannot_cause_a_notification_is_not_told(network, other):
    other(network.client).execute()
    assert network.told == 0


def test_a_write_that_was_refused_is_not_told(network):
    network.code = 409
    with pytest.raises(Exception, match="no"):
        network.client.table("notifications").insert({"title": "x"}).execute()
    assert network.told == 0


def test_a_failing_hook_does_not_touch_the_write(network, monkeypatch, caplog):
    def broken():
        raise RuntimeError("a secret address")

    monkeypatch.setattr(written, "tell", broken)
    assert network.client.table("notifications").insert({"title": "x"}).execute().data == [{"id": 1}]
    assert "RuntimeError" in caplog.text and "secret" not in caplog.text


def test_a_write_after_the_loop_has_closed_still_works(network, monkeypatch):
    loop = asyncio.new_event_loop()
    monkeypatch.setattr(written, "tell", lambda: loop.call_soon_threadsafe(print))
    loop.close()
    assert network.client.table("notifications").insert({"title": "x"}).execute().data == [{"id": 1}]


def test_every_place_that_can_queue_a_notification_wakes_it():
    """From the SQL files: functions that add to the bell or the queue, directly or through another one, and the triggers. None of them is left out."""
    sql = "".join(path.read_text() for path in sorted(BACKEND.glob("supabase_*.sql")))
    bodies = re.findall(r"create or replace function (?:public|private)\.(\w+)\((?:.*?)\bas (\$\w*\$)(.*?)\2", sql, re.S | re.I)
    adds = {name for name, _, body in bodies if re.search(r"insert into public\.(notifications|push_queue)\b", body, re.I)}
    assert adds == {"match_alerts_send", "chat_post_mentioning", "chat_match_invite", "push_talking", "push_queue_new"}
    callers = {name for name, _, body in bodies if re.search(r"\b(chat_match_invite|match_alerts_send|chat_post_mentioning|push_talking)\(", body) and name not in adds}
    assert callers == {"chat_match_create", "chat_match_question"}
    triggers = set(re.findall(r"create trigger \w+ [^;]*?execute function public\.(\w+)", sql, re.S | re.I))
    assert triggers & (adds | callers) == {"push_queue_new"}  # so writing to no other table adds to the bell
    quiet = {what.removeprefix("rpc/") for what in written.QUIET} | READ_FUNCTIONS
    assert not quiet & (adds | callers | {"notifications", "push_queue"})


def test_from_the_real_client_to_the_phone(job, push, services, monkeypatch):  # noqa: F811
    """The write goes over a real connection and in a worker thread, as in the app."""
    supabase = PretendSupabase()
    supabase.db = push
    client = supabase.client(monkeypatch)
    threads = set()

    def write():
        threads.add(threading.current_thread())
        client.table("notifications").insert({"user_id": ANA["id"], "kind": "system", "title": "Hello", "body": "", "link": None, "image": None, "data": {}, "dedupe_key": "x", "created_at": at()}).execute()

    async def work():
        await asyncio.sleep(24)
        before = job.seconds()
        await run_in_threadpool(write)
        await arrives(services)
        assert job.seconds() - before < 1

    try:
        job.run(work)
    finally:
        supabase.close()
    assert services.told("phone") == ["Hello"] and threading.main_thread() not in threads


def test_a_database_without_the_sql_is_asked_as_rarely_as_before(job, push, caplog):  # noqa: F811
    def missing(tables, params):
        job.looks.append(job.seconds())
        raise push_devices.NotReady()

    push.functions["push_claim"] = missing
    caplog.set_level(logging.WARNING)

    async def work():
        for _ in range(12):
            await asyncio.sleep(100)
            await run_in_threadpool(wake)

    job.run(work)
    assert len(job.looks) == 2
