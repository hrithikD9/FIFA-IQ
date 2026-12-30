"""Whole hours of all the server's own jobs (tests/whole_hours.py): how much they send out, and that a restart repeats and loses no notification."""

import logging
import re
from datetime import timedelta

import pytest

from app.core import outbound
from tests.whole_hours import START, Server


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


@pytest.mark.parametrize("minutes, down", [((61.5, 9.7, 24, 9.9, 3, 17.3, 29.5, 1.8, 50), None), ((70, 45, 60, 30), (115, 119))], ids=["many", "without-the-football-data"])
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
