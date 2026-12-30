"""The weekly email's job: who gets one and when, the 240 in 24 hours, never twice, and when it stops. Brevo is a pretend one, and the clock jumps."""

import asyncio
import logging
from collections import Counter
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import httpx
import pytest

from app.services import brevo, club_pictures, jobs, weekly_choices, weekly_email, weekly_facts
from app.services.api_cache import ApiCache
from app.services.football import FootballService
from tests.fake_supabase import FakeSupabase
from tests.weekly_db import BARCA, MADRID, Bucket, PretendBrevo, Season, add_choice, add_person, add_sql, match, switch_on
from tests.whole_hours import Clock

KEY = "xkeysib-secret"
MONDAY = datetime(2027, 1, 11, tzinfo=timezone.utc)
PNG = b"\x89PNG drawn"


class World:
    """The database, football-data, Brevo and the clock."""

    def __init__(self, monkeypatch, start, *answers):
        self.monkeypatch, self.db, self.season, self.brevo = monkeypatch, add_sql(FakeSupabase()), Season(), PretendBrevo(*answers)
        self.bucket, self.drawn = Bucket(self.db), []
        self.clock = Clock(monkeypatch, start)
        for module in (weekly_choices, weekly_facts, club_pictures, jobs):
            monkeypatch.setattr(module, "supabase", self.db)
        monkeypatch.setenv("BREVO_API_KEY", KEY)
        monkeypatch.setenv("RENDER_EXTERNAL_URL", "https://api.example")

        async def draw(picture, *colours):
            self.drawn.append((picture, *colours))
            return PNG

        monkeypatch.setattr(club_pictures, "draw", draw)
        switch_on(self.db)

    def server(self):
        """A new process: nothing in memory."""
        self.monkeypatch.setattr(club_pictures, "_saved", None)
        svc = FootballService(ApiCache(), SimpleNamespace(name="football_data", get=self.season.get), None)
        return weekly_email.Mailer(svc, brevo.Brevo(httpx.MockTransport(self.brevo)))

    def run(self, *hours):
        """The job as the server starts it. With several numbers it is restarted in between."""

        async def go():
            for some in hours:
                self.monkeypatch.setattr(weekly_email, "_mailer", self.server())
                task = asyncio.create_task(weekly_email.weekly_email_loop(None))
                await asyncio.sleep(some * 3600)
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)

        self.clock.run(go())

    def reader(self, n, frequency="weekly", zone="UTC", club=81, **more):
        user_id = add_person(self.db, n, club, **more)
        return user_id, add_choice(self.db, user_id, frequency, zone)

    @property
    def states(self):
        return Counter(s["state"] for s in self.db.tables["email_sends"])

    @property
    def job(self):
        return jobs.latest()[jobs.WEEKLY_EMAIL]


@pytest.fixture
def world(monkeypatch):
    return lambda start=MONDAY, *answers: World(monkeypatch, start, *answers)


# -- who and when -----------------------------------------------------------------------------------------------------
def test_only_people_who_said_yes_and_have_a_club_and_a_confirmed_address(world):
    w = world()
    w.reader(1)
    w.reader(2, "off")  # "No, thanks"
    add_person(w.db, 3)  # never asked
    w.reader(4, club=None)
    w.reader(5, confirmed=False)
    w.run(24)
    assert w.brevo.to == ["reader1@x.io"] and w.states == {"sent": 1}
    assert w.brevo.keys == {KEY}
    mail = w.brevo.mails[0]
    assert mail["sender"] == {"name": "FIFA-IQ", "email": "footballiq.neub@gmail.com"} and mail["subject"] == "Barça’s week: 2–1 against Valencia, 1st in La Liga"


def test_the_address_is_the_one_of_that_moment(world):
    w = world()
    w.reader(1)
    w.db.tables["people"][0]["email"] = "new@x.io"
    w.run(12)
    assert w.brevo.to == ["new@x.io"]


def test_switched_off_nothing_is_sent_and_nothing_is_loaded(world):
    w = world()
    w.reader(1)
    w.db.tables["notifier_state"][0]["value"]["on"] = False
    w.run(24)
    assert not w.brevo.mails and not w.season.asked
    assert (w.job["state"], w.job["detail"]) == ("off", "Switched off.")


def test_without_the_key_or_the_sql_the_job_does_nothing(world, monkeypatch):
    w = world()
    w.reader(1)
    monkeypatch.delenv("BREVO_API_KEY")
    w.run(12)
    monkeypatch.setenv("BREVO_API_KEY", KEY)
    for name in [name for name in w.db.functions if name.startswith("email_")]:
        del w.db.functions[name]
    w.run(12)
    assert not w.brevo.mails and not w.season.asked and jobs.WEEKLY_EMAIL not in jobs.latest()


@pytest.mark.parametrize("start, offset", [(datetime(2027, 3, 20, tzinfo=timezone.utc), 1), (datetime(2027, 3, 27, tzinfo=timezone.utc), 2)])
def test_monday_eight_o_clock_where_they_are_also_with_summer_time(world, start, offset):
    """Italy puts its clocks forward on Sunday 28 March 2027."""
    w = world(start)
    monday = start + timedelta(days=2)
    w.season.matches["PD"] = [match(1, BARCA, w.season.matches["PD"][0]["awayTeam"], (start + timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ"), score=(1, 0))]
    zones = ["Asia/Dhaka", "Europe/Rome", "UTC", "America/New_York", "Pacific/Auckland"]
    for n, zone in enumerate(zones, 1):
        w.reader(n, zone=zone)
    w.run(72)
    assert sorted(w.brevo.to) == [f"reader{n}@x.io" for n in range(1, 6)]
    at = dict(zip(w.brevo.to, w.brevo.at))
    for n, zone in enumerate(zones, 1):
        local = at[f"reader{n}@x.io"].astimezone(ZoneInfo(zone))
        assert local.weekday() == 0 and local.hour == 8 and local.minute <= 8, (zone, local)
    assert at["reader2@x.io"].hour == 8 - offset and at["reader2@x.io"].date() == monday.date()
    assert w.brevo.to[0] == "reader5@x.io" and at["reader5@x.io"].date() < monday.date()  # it is Monday there first


def test_a_server_that_was_asleep_on_monday_sends_later_that_day_but_not_at_the_weekend(world):
    w = world(MONDAY + timedelta(hours=17))
    w.reader(1)
    w.run(1)
    assert len(w.brevo.mails) == 1
    late = world(MONDAY + timedelta(days=5, hours=9))
    late.reader(1)
    late.run(12)
    assert not late.brevo.mails


def test_a_yes_after_monday_morning_starts_with_the_next_one(world):
    w = world(MONDAY + timedelta(hours=10))
    user_id = add_person(w.db, 1)
    add_choice(w.db, user_id, since=(MONDAY + timedelta(hours=9)).isoformat())
    w.run(48)
    assert not w.brevo.mails


# -- 240 in 24 hours -----------------------------------------------------------------------------------------------------
def test_a_thousand_readers_over_the_days_of_a_week_and_who_was_left_out_goes_first(world, monkeypatch):
    monkeypatch.setattr(weekly_email, "EVERY", 1800)
    w = world(MONDAY)
    w.season.matches["PD"].append(match(7, BARCA, w.season.matches["PD"][0]["awayTeam"], "2027-01-16T20:00:00Z", score=(1, 1)))
    for n in range(1, 1301):
        w.reader(n)
    w.run(5 * 24)
    first = list(w.brevo.to)
    assert len(first) == len(set(first)) == 5 * 240 and w.states == {"sent": 1200}
    assert Counter(at.date().isoformat() for at in w.brevo.at) == {f"2027-01-{d}": 240 for d in range(11, 16)}
    assert all(at.hour >= 8 for at in w.brevo.at)
    w.run(2 * 24 + 23)  # the weekend and the next Monday
    later = w.brevo.to[1200:]
    left_out = {f"reader{n}@x.io" for n in range(1, 1301)} - set(first)
    assert len(later) == len(set(later)) == 240 and set(later[:100]) == left_out
    at = w.brevo.at
    assert all(at[i + 240] - at[i] >= timedelta(hours=24) for i in range(len(at) - 240))
    assert min(b - a for a, b in zip(at, at[1:])) >= timedelta(seconds=weekly_email.PACE)


def test_football_data_is_asked_once_per_competition_and_slowly(world):
    w = world()
    w.season.matches["PD"].append(match(7, MADRID, w.season.matches["PD"][0]["awayTeam"], "2027-01-16T20:00:00Z"))
    for n in range(1, 41):
        w.reader(n, club=(81, 109, 95, 86)[n % 4], league=("Primera Division", "Serie A", "Primera Division", None)[n % 4])
    w.run(24)
    assert len(w.brevo.mails) == 40
    asked = [path for path, _ in w.season.asked]
    assert Counter(asked) == {**{f"competitions/{code}/{what}": 1 for code in ("PD", "SA") for what in ("matches", "standings", "scorers", "teams")}, "competitions/CL/matches": 1, "matches": 1}
    times = [at for _, at in w.season.asked]
    assert max(sum(at <= other < at + 60 for other in times) for at in times) <= 5


def test_nothing_is_sent_when_there_is_nothing_to_say(world):
    w = world()
    w.season.matches["PD"] = [match(2, w.season.matches["PD"][1]["homeTeam"], BARCA, "2026-12-20T20:00:00Z", score=(0, 0)), match(3, BARCA, BARCA, "2027-01-30T20:00:00Z")]
    w.season.matches["CL"] = []
    w.reader(1)
    w.run(24, 24)
    assert not w.brevo.mails and w.states == {"no_news": 1}


# -- never twice ---------------------------------------------------------------------------------------------------------
def test_a_restart_in_the_middle_goes_on_without_repeating_anyone(world):
    w = world(MONDAY + timedelta(hours=8))
    for n in range(1, 101):
        w.reader(n)
    w.run(0.05, 0.05, 12)
    assert len(w.brevo.mails) == 100 == len(set(w.brevo.to)) and w.states == {"sent": 100}


def test_a_server_that_is_killed_while_brevo_is_asked(world, monkeypatch):
    """The answer never comes: that one counts as unknown and isn't sent again. The others get theirs."""

    async def forever():
        await asyncio.sleep(10**6)

    w = world(MONDAY + timedelta(hours=8), 201, forever, 201)
    monkeypatch.setattr(weekly_email, "FINISH", 0)  # killed, without the time to finish
    for n in range(1, 6):
        w.reader(n)
    w.run(0.05)
    assert w.states == {"sent": 1, "claimed": 1}
    w.run(12)
    assert len(w.brevo.mails) == 5 == len(set(w.brevo.to)) and w.states == {"sent": 4, "unknown": 1}


def test_a_server_that_stops_finishes_the_email_that_is_underway(world):
    async def slow():
        await asyncio.sleep(5)
        return 201

    w = world(MONDAY + timedelta(hours=8), slow)
    w.reader(1)
    w.run(weekly_email.START_DELAY / 3600 + 62 / 3600, 12)
    assert len(w.brevo.mails) == 1 and w.states == {"sent": 1}


@pytest.mark.parametrize("answer", [httpx.ReadTimeout("slow"), httpx.RemoteProtocolError("Server disconnected"), 500, 503])
def test_a_lost_answer_is_unknown_and_never_sent_again(world, answer):
    w = world(MONDAY, answer, 201)
    for n in range(1, 4):
        w.reader(n)
    w.run(24, 24)
    assert len(w.brevo.mails) == 3 == len(set(w.brevo.to)) and w.states == {"sent": 2, "unknown": 1}


def test_two_servers_during_a_deployment(world):
    w = world(MONDAY + timedelta(hours=9))
    for n in range(1, 61):
        w.reader(n)

    async def go():
        await asyncio.gather(w.server().look(), w.server().look())

    w.clock.run(go())
    assert len(w.brevo.mails) == 60 == len(set(w.brevo.to)) and w.states == {"sent": 60}


# -- when it stops ----------------------------------------------------------------------------------------------------------
BLOCKED = httpx.Response(401, json={"code": "unauthorized", "message": "We have detected you are using an unrecognised IP address 74.220.48.1. If you performed this action make sure to add the new IP address"})


@pytest.mark.parametrize("answer, words", [
    (BLOCKED, "Brevo blocks this server’s IP address (74.220.48.1). Allow it in Brevo under Security, Authorized IPs, then send yourself a test."),
    (401, "Brevo doesn’t accept the key."), (402, "no emails left today"), (403, "doesn’t allow this account to send"), (429, "too many emails"), (418, "(418)"),
])  # fmt: skip
def test_it_stops_at_once_and_says_why(world, answer, words):
    w = world(MONDAY, 201, answer, 201)
    for n in range(1, 6):
        w.reader(n)
    w.run(12)
    assert len(w.brevo.mails) == 2 and w.states == {"sent": 1}  # nothing is saved for the refused one: it is still their turn
    assert weekly_choices.state()["problem"]["text"].count(words) == 1 and (w.job["state"], words in w.job["detail"]) == ("failed", True)
    w.run(24)  # the next day it tries again
    assert w.states == {"sent": 5} and w.job["state"] == "ok" and weekly_choices.state()["problem"] is None
    assert Counter(w.brevo.to).most_common(2)[0][1] == 2  # only the refused one was given to Brevo twice, who hadn't taken it


def test_brevo_cant_be_reached_for_a_moment(world):
    w = world(MONDAY, httpx.ConnectError("no route"), 201)
    w.reader(1)
    w.run(12)
    assert len(w.brevo.mails) == 2 and w.states == {"sent": 1} and weekly_choices.state()["problem"] is None


def test_three_bad_ones_in_a_row_stop_it_too(world):
    w = world(MONDAY + timedelta(hours=8), 400)
    for n in range(1, 11):
        w.reader(n)
    w.run(3)
    assert w.states == {"failed": 3} and weekly_choices.state()["problem"]["text"] == "Brevo refused an email (400). 3 times in a row."


# -- parts that fail --------------------------------------------------------------------------------------------------------
def test_a_club_whose_matches_cant_be_loaded_waits_and_the_others_get_theirs(world):
    w = world(MONDAY + timedelta(hours=8))
    w.season.down = {"SA"}
    w.reader(1, club=109, league="Serie A")
    w.reader(2)
    w.run(1)
    assert w.brevo.to == ["reader2@x.io"] and w.job["state"] == "degraded" and "1 club couldn’t be loaded" in w.job["detail"]
    w.season.down = set()
    w.run(2)
    assert w.brevo.to == ["reader2@x.io", "reader1@x.io"]


def test_one_reader_whose_email_cant_be_made_doesnt_stop_the_others(world, monkeypatch, caplog):
    w = world(MONDAY + timedelta(hours=8))
    broken, _ = w.reader(1)
    w.reader(2)
    real = weekly_facts._picks
    monkeypatch.setattr(weekly_facts, "_picks", lambda user_id, monday: 1 / 0 if user_id == broken else real(user_id, monday))
    w.run(1)
    assert w.brevo.to == ["reader2@x.io"] and "1 couldn’t be made" in w.job["detail"] and "ZeroDivisionError" in caplog.text


def test_without_the_storage_the_email_goes_without_a_picture(world):
    w = world()
    w.bucket.fail = True
    w.reader(1)
    w.run(12)
    assert len(w.brevo.mails) == 1 and "email-art" not in w.brevo.mails[0]["htmlContent"] and "2–1" in w.brevo.mails[0]["htmlContent"]


def test_a_picture_is_drawn_once_for_a_club_and_never_the_same_twice_in_a_row(world):
    w = world()
    valencia = w.season.matches["PD"][0]["awayTeam"]
    w.season.matches["PD"] += [match(10 + n, BARCA, valencia, f"2027-01-{16 + 7 * n}T20:00:00Z", score=(3, 0)) for n in range(2)]
    for n in range(1, 4):
        w.reader(n)
    w.run(12, 7 * 24, 7 * 24)
    pictures = [mail["htmlContent"].split("email-art/")[1].split('"')[0] for mail in w.brevo.mails]
    goal, fans = "v1-goal-A50044-004D98-striped.png", "v1-fans-A50044-004D98-striped.png"
    assert pictures == [goal] * 3 + [fans] * 3 + [goal] * 3
    assert [d[0] for d in w.drawn] == ["goal", "fans"] and set(w.bucket.files) == {goal, fans}


def test_no_address_token_or_key_in_the_log_or_in_the_job(world, caplog):
    caplog.set_level(logging.DEBUG)
    w = world(MONDAY, httpx.ReadTimeout("reader1@x.io"), 400, BLOCKED)
    for n in range(1, 5):
        w.reader(n)
    w.run(12)
    secrets = [KEY, *(c["token"] for c in w.db.tables["email_choices"]), "@x.io"]
    seen = caplog.text + str(jobs.latest()) + str(weekly_choices.state())
    assert not [s for s in secrets if s in seen]


# -- monthly ------------------------------------------------------------------------------------------------------------------
def test_monthly_only_on_the_first_monday_about_the_month_before(world):
    w = world(datetime(2027, 1, 4, tzinfo=timezone.utc))
    w.reader(1, "monthly")
    w.run(7 * 24 + 12)  # with the second Monday
    assert len(w.brevo.mails) == 1 and w.brevo.at[0].date().isoformat() == "2027-01-04"
    mail = w.brevo.mails[0]
    assert mail["subject"] == "Barça’s December: 0–0 at Real Madrid, 1st in La Liga" and "December 2026" in mail["textContent"]
    assert "Once a month" not in mail["textContent"] and "#off=" in mail["textContent"]
