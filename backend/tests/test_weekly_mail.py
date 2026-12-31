"""What the weekly email says and how it is built, its colours and pictures, and the request to Brevo."""

import asyncio
import json
import re
import struct
import subprocess
import time
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

from app.services import brevo, club_art, club_colours, club_pictures, weekly_choices, weekly_facts, weekly_mail
from app.services.api_cache import ApiCache, CacheEntry
from app.services.football import FootballService, normalize_match
from app.services.weekly_facts import Player
from tests.fake_supabase import FakeSupabase
from tests.weekly_db import BARCA, JUVE, MADRID, VALENCIA, Bucket, PretendBrevo, Season, match, row, scorer

FRONTEND = Path(__file__).resolve().parents[2] / "frontend"
NOW = datetime(2027, 1, 11, 2, tzinfo=timezone.utc)  # Monday 08:00 in Dhaka
READER = "00000000-0000-0000-0000-000000000001"
COLOURS, TOKEN = ("#A50044", "#004D98"), "ab" * 32


@pytest.fixture
def db(monkeypatch):
    fake = FakeSupabase()
    fake.functions |= {}
    for module in (weekly_choices, weekly_facts, club_pictures):
        monkeypatch.setattr(module, "supabase", fake)
    monkeypatch.setattr(weekly_facts, "SPACING", 0)
    return fake


def collect(season=None, club=81, frequency="weekly", zone="Asia/Dhaka", monday="2027-01-11", league="Primera Division", now=NOW, saved=None):
    cache = ApiCache()
    for key, payload in (saved or {}).items():
        cache._memory[key] = CacheEntry(payload, 0, 0)
    svc = FootballService(cache, SimpleNamespace(name="football_data", get=(season or Season()).get), None)
    reader = {"user_id": READER, "frequency": frequency, "time_zone": zone, "monday": monday, "club_id": club, "league": league}
    return asyncio.run(weekly_facts.collect(weekly_facts.Competitions(svc), reader, now))


def mail(facts, picture=("goal", "https://proj.supabase.co/goal.png"), token=TOKEN, now=NOW):
    return weekly_mail.make(facts, picture, COLOURS, token, now)


# -- facts ---------------------------------------------------------------------------------------------------------------
def test_the_whole_week(db, monkeypatch):
    monkeypatch.setattr(weekly_facts, "datetime", type("Now", (datetime,), {"now": classmethod(lambda cls, tz=None: NOW)}))
    monkeypatch.setattr(time, "time", NOW.timestamp)  # when the table is loaded
    db.tables["league_picks"] = [
        {"id": 1, "user_id": READER, "external_match_id": 1, "kickoff": "2027-01-09T20:00:00+00:00", "points": 3},
        {"id": 2, "user_id": READER, "external_match_id": 9, "kickoff": "2027-01-05T20:00:00+00:00", "points": 1},
        {"id": 3, "user_id": READER, "external_match_id": 8, "kickoff": "2027-01-03T20:00:00+00:00", "points": 3},  # the round before
        {"id": 4, "user_id": READER, "external_match_id": 5, "kickoff": "2027-01-13T20:00:00+00:00", "points": None},  # picked, so not open
        {"id": 5, "user_id": "someone else", "external_match_id": 3, "kickoff": "2027-01-17T20:00:00+00:00", "points": None},
    ]
    db.tables["league_model_picks"] = [{"external_match_id": n, "points": p} for n, p in ((1, 1), (9, 1), (8, 3), (2, 3))]
    db.tables["email_sends"] = [{"club_id": 81, "kind": "weekly", "state": "sent", "period": "2027-01-04", "picture": "goal", "place": 1}]
    made = mail(collect())
    assert made.subject == "Barça’s week: 2–1 against Valencia, still 1st"
    assert made.text == f"""Barça’s week
4 to 10 January

Barça 2–1 Valencia
La Liga · Sunday

Also this week
- Juventus 0–3 Barça (Champions League)

1st in La Liga with 46 points, 3 ahead of Real Madrid.

Barça’s top scorer: Lamine Yamal
12 goals and 9 assists in La Liga this season.

Next matches
- Thu 02:00: Juventus (Home · Champions League)
- Mon 18 Jan 02:00: Valencia (Away · La Liga)

You against the AI
You 4, the AI 2 points
1 match is open for your picks this week.
https://fifa-iq.vercel.app/league

You asked for this email on FIFA-IQ.
Once a month instead: https://fifa-iq.vercel.app/weekly-email#monthly={TOKEN}
Unsubscribe: https://fifa-iq.vercel.app/weekly-email#off={TOKEN}
"""


@pytest.mark.parametrize("before, place, words", [(1, 1, "still 1st"), (3, 2, "up to 2nd"), (1, 4, "down to 4th"), (None, 2, "2nd in La Liga")])
def test_the_place_in_the_subject_only_says_what_we_know(db, before, place, words):
    facts = collect()
    facts.table.place, facts.table.before = place, before
    assert mail(facts).subject == f"Barça’s week: 2–1 against Valencia, {words}"


@pytest.mark.parametrize("league, words", [
    ("Premier League", "in the Premier League"), ("Bundesliga", "in the Bundesliga"), ("Champions League", "in the Champions League"),
    ("La Liga", "in La Liga"), ("Serie A", "in Serie A"), ("Ligue 1", "in Ligue 1"),
])  # fmt: skip
def test_the_league_in_a_sentence_and_alone(db, league, words):
    facts = collect()
    facts.table.league = facts.last.competition = league
    facts.player.line = weekly_facts._season({"goals": 12, "assists": 9}, league)
    made = mail(facts)
    assert made.subject == f"Barça’s week: 2–1 against Valencia, 1st {words}"
    for line in (f"{words} with 46 points, 3 ahead of Real Madrid.", f"12 goals and 9 assists {words} this season.", f"{league} · Sunday"):
        assert line in made.text and line in made.html
    assert f"1st {words} with" in made.text and f"the {league} · " not in made.text + made.html


def test_a_place_from_two_weeks_ago_isnt_compared(db):
    db.tables["email_sends"] = [{"club_id": 81, "kind": "weekly", "state": "sent", "period": "2026-12-28", "picture": "goal", "place": 1}]
    assert collect().table.before is None


@pytest.mark.parametrize("ours, theirs, line", [
    (46, 43, "1st in La Liga with 46 points, 3 ahead of Real Madrid."), (43, 43, "1st in La Liga with 43 points, level with Real Madrid."),
])  # fmt: skip
def test_the_gap_of_the_first_is_to_the_second(db, ours, theirs, line):
    season = Season()
    season.tables["PD"] = [row(1, BARCA, ours), row(2, MADRID, theirs)]
    assert line in mail(collect(season)).text


def test_a_defeat_of_a_club_with_one_colour(db):
    made = mail(facts := collect(club=109, league="Serie A"), ("shot", "https://x/shot.png"))
    assert not facts.won and made.subject.startswith("Juventus’ week: 0–2 against Milan, 2nd in Serie A")
    assert "2nd in Serie A with 33 points, 7 behind Milan." in made.text and "Scored" not in made.text and "top scorer" not in made.text


def test_a_win_on_penalties_is_a_win(db):
    season = Season()
    cup = match(4, BARCA, JUVE, "2027-01-10T20:00:00Z", "CL", (1, 1))
    cup["score"] = {"winner": "HOME_TEAM", "duration": "PENALTY_SHOOTOUT", "fullTime": {"home": 5, "away": 4}, "regularTime": {"home": 1, "away": 1}, "extraTime": {"home": 0, "away": 0}, "penalties": {"home": 4, "away": 3}, "halfTime": {}}
    season.matches["CL"] = [cup]
    facts = collect(season)
    assert facts.won and "Barça 1–1 Juventus\nChampions League · Monday · 4–3 on penalties" in mail(facts, now=NOW).text


def test_no_match_this_week_but_one_in_the_next_seven_days(db):
    season = Season()
    season.matches["PD"], season.matches["CL"] = season.matches["PD"][1:], []
    made = mail(collect(season))
    assert made.subject == "Barça’s week: Valencia on Monday, 1st in La Liga" and "Also this week" not in made.text
    season.matches["PD"][1]["utcDate"] = "2027-01-19T20:00:00Z"  # more than seven days away
    assert collect(season) is None


def test_parts_without_data_are_left_out(db):
    season = Season()
    season.tables, season.scorers = {}, {}
    made = mail(collect(season))
    assert made.subject == "Barça’s week: 2–1 against Valencia"
    for words in ("points", "top scorer", "None", "null"):
        assert words not in made.text and words not in made.html
    assert "are open for your picks" not in made.text or "You against the AI" in made.text


@pytest.mark.parametrize("zone, kickoff, before, after", [
    ("Asia/Dhaka", "2027-01-10T20:00:00Z", True, False),  # Sunday 21:00 in Spain is Monday 02:00 in Dhaka: it is in this Monday's email
    ("Asia/Tokyo", "2027-01-10T20:00:00Z", True, False), ("Pacific/Auckland", "2027-01-10T20:00:00Z", False, True),  # 05:00, and 09:00: in the next one
    ("America/New_York", "2027-01-10T20:00:00Z", True, False), ("America/New_York", "2027-01-04T20:00:00Z", True, False),
])  # fmt: skip
def test_each_match_is_in_one_weeks_email(db, zone, kickoff, before, after):
    season = Season()
    season.matches["PD"], season.matches["CL"] = [match(8, BARCA, MADRID, kickoff, score=(4, 0)), match(9, BARCA, MADRID, "2027-01-20T20:00:00Z")], []

    def told(monday, now):
        facts = collect(season, zone=zone, monday=monday, now=now)
        return bool(facts and facts.last)

    assert (told("2027-01-11", NOW), told("2027-01-18", NOW + timedelta(days=7))) == (before, after)


def test_the_dates_reach_to_the_last_match(db):
    season = Season()
    season.matches["PD"][0]["utcDate"] = "2027-01-10T20:00:00Z"
    assert "4 to 11 January\n\nBarça 2–1 Valencia\nLa Liga · Monday" in mail(collect(season)).text


def test_a_postponed_or_running_match_is_not_a_result(db):
    season = Season()
    season.matches["PD"][0] |= {"status": "POSTPONED"}
    season.matches["CL"][0] |= {"status": "IN_PLAY"}
    assert collect(season).results == []


def test_an_hour_that_isnt_fixed_yet_is_not_shown(db):
    season = Season()
    season.matches["PD"][2] |= {"status": "SCHEDULED", "utcDate": "2027-01-17T00:00:00Z"}
    assert "- Sun: Valencia" in mail(collect(season)).text


def test_times_in_utc_say_so_and_an_unknown_zone_counts_as_utc(db):
    for zone in ("UTC", "Mars/Olympus"):
        assert "Next matches (times in UTC)\n- Wed 20:00: Juventus" in mail(collect(zone=zone)).text


def test_monthly_has_the_whole_month_and_no_other_days(db):
    season = Season()
    season.matches["PD"] += [match(20 + n, BARCA, VALENCIA, f"2026-12-{n:02d}T20:00:00Z", score=(n % 2, 0)) for n in range(1, 20, 2)] + [match(40, BARCA, VALENCIA, "2026-11-30T12:00:00Z", score=(9, 9))]
    facts = collect(season, frequency="monthly", monday="2027-01-04", now=datetime(2027, 1, 4, 8, tzinfo=timezone.utc), zone="UTC")
    made = mail(facts)
    assert made.subject == "Barça’s December: 10 wins in 11 matches, 1st in La Liga"
    assert made.html.count("Also in December") == 1 and "9–9" not in made.text and "2–1" not in made.text
    assert facts.start == date(2026, 12, 1) and facts.end == date(2026, 12, 31)


def test_a_club_whose_league_isnt_known_is_found_and_one_of_no_league_we_have_isnt(db):
    assert collect(league=None).table.league == "La Liga" == collect(league="<script>").table.league
    assert collect(club=4444, league=None) is None


# -- the player ----------------------------------------------------------------------------------------------------------------
def events(*goals):
    return [{"type": kind, "side": side, "player": name} for name, side, kind in goals]


@pytest.mark.parametrize("goals, label, name, line", [
    ([("L. Yamal", "home", "goal"), ("L. Yamal", "home", "penalty_goal"), ("H. Duro", "away", "goal")], "Scored against Valencia", "L. Yamal (2)", "12 goals and 9 assists in La Liga this season."),
    ([("Raphinha", "home", "goal"), ("Pedri", "home", "goal"), ("H. Duro", "away", "goal")], "Scored against Valencia", "Raphinha and Pedri", None),
    ([("Raphinha", "home", "goal")], "Barça’s top scorer", "Lamine Yamal", "12 goals and 9 assists in La Liga this season."),  # not every goal is there
    ([("C. Tárrega", "home", "own_goal"), ("M. Diakhaby", "home", "own_goal"), ("H. Duro", "away", "goal")], "Barça’s top scorer", "Lamine Yamal", "12 goals and 9 assists in La Liga this season."),
])  # fmt: skip
def test_who_scored_only_if_the_saved_details_have_every_goal(db, monkeypatch, goals, label, name, line):
    async def saved(self, match):
        assert match["id"] == 1
        return events(*goals)

    monkeypatch.setattr(FootballService, "saved_events", saved)
    assert collect().player == Player(label, name, line)


def test_scorers_come_from_what_is_saved_and_nobody_is_asked_for_them(db):
    team = {"id": 1, "name": "Barcelona"}
    other = {"id": 2, "name": "Valencia"}
    listing = {"data": [{"id": 77, "date": "2027-01-09T20:00:00.000Z", "homeTeam": team, "awayTeam": other, "state": {"score": {"current": "2 - 1"}}}]}
    happened = [{"team": t, "type": "Goal", "time": "10", "player": p} for t, p in ((team, "Raphinha"), (team, "Raphinha"), (other, "Hugo Duro"))]
    saved = {"hl:matches?date=2027-01-09&leagueName=La Liga&timezone=UTC": listing, "hl:events/77?": happened}
    assert collect(saved=saved).player.name == "Raphinha (2)"


# -- how it is built ---------------------------------------------------------------------------------------------------------------
class Reader(HTMLParser):
    VOID = {"meta", "img", "br"}

    def __init__(self, html):
        super().__init__()
        self.tags, self.open = [], []
        self.feed(html)
        assert not self.open, self.open

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))
        if tag not in self.VOID:
            self.open.append(tag)

    def handle_endtag(self, tag):
        assert self.open.pop() == tag


def test_it_is_built_for_mail_programs(db):
    made = mail(collect())
    tags = Reader(made.html).tags
    assert {tag for tag, _ in tags} <= {"html", "head", "meta", "title", "style", "body", "table", "tr", "td", "div", "p", "h1", "h2", "a", "b", "br", "img"}
    assert all("alt" in attrs and attrs["src"].startswith("https://") and attrs.get("width") for tag, attrs in tags if tag == "img")
    assert "@font-face" not in made.html and "url(" not in made.html and "max-width:600px" in made.html
    assert all(attrs.get("style") for tag, attrs in tags if tag in ("p", "h1", "h2", "td") and attrs != {} and "class" in attrs)
    assert {attrs["href"] for tag, attrs in tags if tag == "a"} == {weekly_mail.PICKS, f"{weekly_mail.SITE}/weekly-email#off={TOKEN}", f"{weekly_mail.SITE}/weekly-email#monthly={TOKEN}"}
    for words in ("Barça’s week", "2–1", "1st", "Lamine Yamal", "Unsubscribe".lower()):  # readable without pictures: none of it is only in one
        assert words in re.sub(r"<img[^>]*>", "", made.html)


def test_only_png_crests_and_a_name_without_one(db):
    html = mail(collect()).html
    assert "81.png" in html and "109.png" in html and "95.svg" not in html and ">Valencia<" in html


def test_every_name_is_escaped(db):
    evil = '<script>alert("1")</script> & <b>Söhne</b>'
    season = Season()
    for m in season.matches["PD"]:
        for side in ("homeTeam", "awayTeam"):
            if m[side]["id"] == 95:
                m[side] = {**VALENCIA, "shortName": evil, "crest": 'https://x/"onerror="1.png'}
    season.tables["PD"][1]["team"] = {**MADRID, "shortName": evil}
    season.scorers["PD"] = [scorer(evil, BARCA, 3)]
    made = mail(collect(season))
    assert "<script" not in made.html and "<b>S" not in made.html and '"onerror' not in made.html
    assert made.html.count("&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &amp; &lt;b&gt;") >= 4
    assert evil in made.text and evil in made.subject  # those aren't HTML
    Reader(made.html)


def test_a_name_cant_add_a_line_to_the_subject(db):
    season = Season()
    season.matches["PD"][0]["awayTeam"] = {**VALENCIA, "shortName": "Val\r\nBcc: x@x.io"}
    assert "\n" not in (subject := mail(collect(season)).subject) and "\r" not in subject


def test_far_under_the_size_that_gmail_cuts(db):
    season = Season()
    long = "A Club With A Very Long Name & Another One " * 3
    season.matches["PD"] += [match(20 + n, BARCA, {**VALENCIA, "shortName": long, "crest": f"https://crests.football-data.org/{long[:40].replace(' ', '')}.png"}, f"2026-12-{n:02d}T20:00:00Z", score=(1, 0)) for n in range(1, 31)]
    made = mail(collect(season, frequency="monthly", monday="2027-01-04", now=datetime(2027, 1, 4, 8, tzinfo=timezone.utc)))
    assert len(made.html.encode()) < 45_000


def test_without_a_token_the_links_go_to_the_settings(db):
    made = mail(collect(), token=None)
    assert "#" not in "".join(re.findall(r'href="([^"]*)"', made.html)) and made.html.count("/profile?tab=notifications") == 2


# -- colours and pictures ------------------------------------------------------------------------------------------------------------
def test_the_colours_are_those_of_the_site():
    script = "import('./src/utils/clubTheme.js').then(m => console.log(JSON.stringify([m.COLOUR_NAMES, Object.entries(m.CLUB_OVERRIDES).map(([id, c]) => [+id, c.colours])])))"
    out = subprocess.run(["node", "--input-type=module", "-e", script], cwd=FRONTEND, capture_output=True, text=True, check=True).stdout
    names, clubs = json.loads(out)
    assert names == club_colours.COLOUR_NAMES and {i: tuple(c) for i, c in clubs} == club_colours.CLUBS


@pytest.mark.parametrize("club, text, pair", [
    (81, "Green", ("#A50044", "#004D98")), (1, "Red / Navy Blue", ("#D71920", "#1B2A57")), (1, "Red", ("#D71920", "#FFFFFF")), (1, "White", ("#FFFFFF", "#111111")),
    (1, "Navy Blue / Dark Blue", ("#1B2A57", "#FFFFFF")), (1, "White / Cream", ("#FFFFFF", "#111111")), (1, None, ("#3B47C2", "#FFFFFF")), (1, "Octarine", ("#3B47C2", "#FFFFFF")),
])  # fmt: skip
def test_two_colours_that_can_be_told_apart(club, text, pair):
    assert club_colours.pair(club, text) == pair


def test_after_a_win_and_otherwise():
    assert [club_pictures.choose(True, last) for last in (None, "goal", "fans", "shot")] == ["goal", "fans", "goal", "goal"]
    assert [club_pictures.choose(False, last) for last in (None, "shot", "shirt", "goal")] == ["shot", "shirt", "shot", "shot"]
    assert {*club_pictures.AFTER_A_WIN, *club_pictures.OTHERWISE} == set(weekly_mail.ALT)


def test_a_real_picture_is_drawn_saved_and_used_again(db, monkeypatch):
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "secret")
    bucket = Bucket(db)

    async def go():
        return [await club_pictures.link("shot", 81, COLOURS) for _ in range(2)]

    first, second = asyncio.run(go())
    assert first == second == "https://proj.supabase.co/storage/v1/object/public/email-art/v1-shot-A50044-004D98-striped.png" and bucket.listed == 1
    (png,) = bucket.files.values()
    assert png.startswith(b"\x89PNG") and struct.unpack(">II", png[16:24]) == (1040, 520) and len(png) < 250_000


def test_a_drawing_that_fails_gives_no_picture(db):
    Bucket(db)
    assert asyncio.run(club_pictures.link("no such picture", 81, COLOURS)) is None


def test_colours_are_checked_before_they_are_drawn():
    assert "<svg" in club_art.svg("goal", *COLOURS, True)


# -- Brevo ---------------------------------------------------------------------------------------------------------------------------
def send(pretend, headers=None, times=1):
    async def go():
        post = brevo.Brevo(httpx.MockTransport(pretend))
        return [await post.send("a@x.io", "Subject", "<p>x</p>", "x", headers or {}) for _ in range(times)][-1]

    return asyncio.run(go())


UNSUBSCRIBE = {"List-Unsubscribe": "<https://api.example/x>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"}


def test_what_brevo_gets(monkeypatch):
    monkeypatch.setenv("BREVO_API_KEY", " key ")
    pretend = PretendBrevo(201)
    assert send(pretend, UNSUBSCRIBE).result == "sent" and pretend.keys == {"key"}
    assert pretend.mails == [{"sender": brevo.SENDER, "to": [{"email": "a@x.io"}], "subject": "Subject", "htmlContent": "<p>x</p>", "textContent": "x", "headers": UNSUBSCRIBE}]


def test_if_brevo_doesnt_take_our_headers_it_goes_without_them(monkeypatch):
    monkeypatch.setenv("BREVO_API_KEY", "key")
    pretend = PretendBrevo(httpx.Response(400, json={"code": "invalid_parameter", "message": "Invalid header: List-Unsubscribe"}), 201)
    assert send(pretend, UNSUBSCRIBE, times=2).result == "sent"
    assert ["headers" in mail for mail in pretend.mails] == [True, False, False]


def test_without_the_key_nothing_is_asked():
    pretend = PretendBrevo()
    assert send(pretend).result == "refused" and not pretend.mails


def test_a_season_from_a_day_on(db):
    svc = FootballService(ApiCache(), SimpleNamespace(name="football_data", get=Season().get), None)
    found = asyncio.run(svc.season_since("PD", "2027-01-01"))
    assert [m["id"] for m in found["matches"]] == [1, 3] and found["matches"][0] == normalize_match(Season().matches["PD"][0])
    assert datetime.fromisoformat(found["meta"]["fetched_at"]) > datetime.now(timezone.utc) - timedelta(minutes=1)
