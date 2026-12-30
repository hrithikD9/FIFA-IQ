"""In-memory stand-ins for the functions in supabase_weekly_email.sql, a pretend Brevo that remembers what it was given, and the lists of matches that
the email is made from. The real functions have their own test: tests/sql/test_weekly_email.sql."""

from __future__ import annotations

import json
import time
import uuid
from collections import deque
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo, available_timezones

import httpx

from tests.test_football_api import fd_match

MOST = 240
BARCA = {"id": 81, "name": "FC Barcelona", "shortName": "Barça", "tla": "FCB", "crest": "https://crests.football-data.org/81.png"}
VALENCIA = {"id": 95, "name": "Valencia CF", "shortName": "Valencia", "tla": "VAL", "crest": "https://crests.football-data.org/95.svg"}
MADRID = {"id": 86, "name": "Real Madrid CF", "shortName": "Real Madrid", "tla": "RMA", "crest": "https://crests.football-data.org/86.png"}
JUVE = {"id": 109, "name": "Juventus FC", "shortName": "Juventus", "tla": "JUV", "crest": "https://crests.football-data.org/109.png"}
LEAGUES = {"PD": "Primera Division", "PL": "Premier League", "BL1": "Bundesliga", "SA": "Serie A", "FL1": "Ligue 1", "CL": "UEFA Champions League"}


def now() -> datetime:
    return datetime.fromtimestamp(time.time(), timezone.utc)


def add_sql(db):
    """`db.tables["people"]`: {id, email, confirmed, club}, as in auth.users."""
    t = db.tables
    t.setdefault("people", [])
    t.setdefault("email_choices", [])
    t.setdefault("email_sends", [])

    def person(user_id):
        return next((p for p in t["people"] if p["id"] == user_id and p["email"] and p["confirmed"]), None)

    def chosen(user_id):
        return next((c for c in t["email_choices"] if c["user_id"] == user_id), None)

    def when(row):
        return datetime.fromisoformat(row["claimed_at"])

    def on_since():
        value = next((r["value"] for r in t.get("notifier_state", []) if r["key"] == "weekly_email"), {})
        return datetime.fromisoformat(value["since"]) if value.get("on") is True else None

    def used():
        return sum(s["state"] in ("claimed", "sent", "unknown") and when(s) > now() - timedelta(hours=24) for s in t["email_sends"])

    def due(_, p):
        for s in t["email_sends"]:
            if s["state"] == "claimed" and when(s) < now() - timedelta(minutes=10):
                s["state"] = "unknown"
        room, start = max(0, MOST - used()), on_since()
        if start is None or not room:
            return []
        had, waiting = {(s["user_id"], s["period"]) for s in t["email_sends"]}, []
        latest = {}
        for s in t["email_sends"]:
            latest[s["user_id"]] = max(latest.get(s["user_id"], ""), s["period"] or "")
        for c in t["email_choices"]:
            who = person(c["user_id"])
            club = (who or {}).get("club") or {}
            if c["frequency"] == "off" or not isinstance(club.get("id"), int) or club["id"] in p["not_clubs"]:
                continue
            zone = ZoneInfo(c["time_zone"])
            clock, since, switched = now().astimezone(zone), datetime.fromisoformat(c["since"]).astimezone(zone), start.astimezone(zone).date()
            shifted = clock.date() + timedelta(days=2)
            monday = shifted - timedelta(days=shifted.weekday())
            before = monday - timedelta(days=7)
            if c["frequency"] == "monthly":
                first = (monday.replace(day=1) - timedelta(days=1)).replace(day=1)
                before = first + timedelta(days=-first.weekday() % 7)

            def counts(day, zone=zone, since=since, switched=switched):
                return switched <= day and since <= datetime(day.year, day.month, day.day, 8, tzinfo=zone)

            if (c["frequency"] == "monthly" and monday.day > 7) or not counts(monday) or (c["user_id"], monday.isoformat()) in had:
                continue
            without = counts(before) and (c["user_id"], before.isoformat()) not in had
            order = (not without, latest.get(c["user_id"]) or since.date().isoformat(), c["user_id"])
            row = {"user_id": c["user_id"], "frequency": c["frequency"], "time_zone": c["time_zone"], "monday": monday.isoformat(), "club_id": club["id"], "league": club.get("league")}
            waiting.append((order, clock.weekday() < 5 and clock.hour >= 8, without, row))
        kept = sum(without and not ready for _, ready, without, _ in waiting)
        turn = sorted((w for w in waiting if w[1]), key=lambda w: w[0])
        return [row for place, (_, _, without, row) in enumerate(turn, 1) if place <= room - (0 if without else kept)][: p["most"]]

    def claim(_, p):
        def answer(what, **more):
            return [{"answer": what, "id": None, "address": None, "token": None, **more}]

        who, test = person(p["person"]), p["sort"] == "test"
        if test and any(s["user_id"] == p["person"] and s["kind"] == "test" and when(s) > now() - timedelta(minutes=1) for s in t["email_sends"]):
            return answer("wait")
        if used() >= MOST:
            return answer("full")
        if test and who and not chosen(p["person"]):
            add_choice(db, p["person"], "off")
        mine = chosen(p["person"])
        if not who or not mine or not (test or (mine["frequency"] != "off" and on_since())):
            return answer("gone")
        if not test and any(s["user_id"] == p["person"] and s["period"] == p["monday"] for s in t["email_sends"]):
            return answer("had")
        row = {"id": next(db.ids), "user_id": p["person"], "period": p["monday"], "kind": p["sort"], "state": "claimed", "claimed_at": now().isoformat(),
               "club_id": p["club"], "picture": p["art"], "place": p["rank"]}  # fmt: skip
        t["email_sends"].append(row)
        return answer("ok", id=row["id"], address=who["email"], token=mine["token"])

    def report(_, p):
        row = next((s for s in t["email_sends"] if s["id"] == p["claim"] and s["state"] == "claimed"), None)
        if row and p["result"] == "refused":
            t["email_sends"].remove(row)
        elif row:
            row["state"] = p["result"]

    def put(mine, choice, place, zone):
        was = mine["frequency"] if mine["frequency"] != "off" else None
        new = (was or mine["last_frequency"] or "weekly") if choice == "back" else choice
        if new != mine["frequency"]:
            mine["since"] = None if new == "off" else now().isoformat()
        if not was and new != "off":
            mine["consent_at"], mine["consent_place"] = now().isoformat(), place
        mine["stopped_at"] = None if new != "off" else now().isoformat() if was else mine["stopped_at"]
        mine |= {"frequency": new, "last_frequency": was or mine["last_frequency"], "time_zone": zone or mine["time_zone"]}
        return new

    def choose(_, p):
        mine = chosen(p["person"]) or add_choice(db, p["person"], "off")
        if p["choice"] == "off" and p["place"] in ("dashboard", "welcome"):
            return mine["frequency"]
        return put(mine, p["choice"], p["place"], p["zone"] if p["zone"] in available_timezones() else "UTC")

    def link(_, p):
        mine = next((c for c in t["email_choices"] if c["token"] == p["code"]), None)
        return put(mine, p["choice"], "link", None) if mine else None

    def numbers(_, p):
        today = now().date()
        monday = (today - timedelta(days=today.weekday())).isoformat()
        states = [s["state"] for s in t["email_sends"] if s["period"] == monday]
        rows = t["email_choices"]
        stopped = sum(c["frequency"] == "off" and bool(c["stopped_at"]) and datetime.fromisoformat(c["stopped_at"]) > now() - timedelta(days=30) for c in rows)
        return {"weekly": sum(c["frequency"] == "weekly" for c in rows), "monthly": sum(c["frequency"] == "monthly" for c in rows), "unsubscribed": stopped, "monday": monday,
                "day": used(), "most": MOST, "sent": states.count("sent"), "no_news": states.count("no_news"), "failed": states.count("failed"),
                "unknown": states.count("unknown") + states.count("claimed")}  # fmt: skip

    db.functions |= {"email_due": due, "email_claim": claim, "email_report": report, "email_choose": choose, "email_link": link, "email_numbers": numbers}
    return db


def add_person(db, n, club=81, email=None, confirmed=True, league="Primera Division"):
    user_id = str(uuid.UUID(int=n))
    row = {"id": user_id, "email": email or f"reader{n}@x.io", "confirmed": confirmed, "club": {"id": club, "name": "Typed", "league": league} if club else None}
    db.tables["people"].append(row)
    return user_id


def add_choice(db, user_id, frequency="weekly", zone="UTC", since="2026-12-30T00:00:00+00:00"):
    on = frequency != "off"
    row = {"user_id": user_id, "token": uuid.uuid4().hex * 2, "frequency": frequency, "time_zone": zone, "since": since if on else None, "consent_at": since if on else None,
           "consent_place": "settings" if on else None, "stopped_at": None, "last_frequency": None}  # fmt: skip
    db.tables["email_choices"].append(row)
    return row


def switch_on(db, since="2026-12-30T00:00:00+00:00"):
    db.tables.setdefault("notifier_state", []).append({"key": "weekly_email", "value": {"on": True, "since": since}})


class Bucket:
    """The storage of the pictures."""

    def __init__(self, db):
        self.files, self.fail, self.listed = {}, False, 0
        db.storage = SimpleNamespace(from_=lambda name: self if name == "email-art" else None)

    def list(self, path, options):
        self.listed += 1
        return [{"name": name} for name in self.files]

    def upload(self, name, data, options):
        if self.fail:
            raise RuntimeError("storage is down")
        assert options["content-type"] == "image/png"
        self.files[name] = data

    def get_public_url(self, name):
        return f"https://proj.supabase.co/storage/v1/object/public/email-art/{name}?"


class PretendBrevo:
    """`answers`: what to say each time; the last one stays. A number, a response, an error, or a function that is awaited."""

    def __init__(self, *answers):
        self.answers, self.mails, self.at, self.keys = deque(answers or [201]), [], [], set()

    async def __call__(self, request):
        assert str(request.url) == "https://api.brevo.com/v3/smtp/email" and request.method == "POST"
        self.keys.add(request.headers["api-key"])
        self.mails.append(json.loads(request.content))
        self.at.append(now())
        answer = self.answers.popleft() if len(self.answers) > 1 else self.answers[0]
        if callable(answer):
            answer = await answer()
        if isinstance(answer, Exception):
            raise answer
        return httpx.Response(answer, json={"messageId": "<1@x>"} if answer < 300 else {"code": "x", "message": "x"}) if isinstance(answer, int) else answer

    @property
    def to(self):
        return [mail["to"][0]["email"] for mail in self.mails]


def match(mid, home, away, day, code="PD", score=None, **more):
    """As football-data writes it. `day`: "2027-01-09T20:00:00Z"."""
    comp = {"id": 1, "name": LEAGUES[code], "code": code, "type": "LEAGUE", "emblem": None}
    return fd_match(mid, home, away, "FINISHED" if score else "TIMED", score or (0, 0), comp, day) | more


def row(place, team, points, played=18):
    return {"position": place, "team": team, "playedGames": played, "form": None, "won": 1, "draw": 1, "lost": 1, "points": points, "goalsFor": 1, "goalsAgainst": 1, "goalDifference": 0}


def scorer(name, team, goals, assists=None):
    return {"player": {"id": hash(name), "name": name}, "team": team, "goals": goals, "assists": assists, "penalties": None}


class Season:
    """What football-data answers, by competition. Barça won 2–1 on Saturday 9 January 2027."""

    def __init__(self):
        self.matches = {code: [] for code in LEAGUES}
        self.matches["PD"] = [
            match(1, BARCA, VALENCIA, "2027-01-09T20:00:00Z", score=(2, 1)), match(2, MADRID, BARCA, "2026-12-20T20:00:00Z", score=(0, 0)),
            match(3, VALENCIA, BARCA, "2027-01-17T20:00:00Z"),
        ]  # fmt: skip
        self.matches["CL"] = [match(4, JUVE, BARCA, "2027-01-06T20:00:00Z", "CL", (0, 3)), match(5, BARCA, JUVE, "2027-01-13T20:00:00Z", "CL")]
        self.matches["SA"] = [match(6, JUVE, {**MADRID, "id": 98, "shortName": "Milan"}, "2027-01-10T19:45:00Z", "SA", (0, 2))]
        self.tables = {"PD": [row(1, BARCA, 46), row(2, MADRID, 43), row(3, VALENCIA, 30)], "SA": [row(1, {**MADRID, "id": 98, "shortName": "Milan"}, 40), row(2, JUVE, 33)]}
        self.scorers = {"PD": [scorer("Kylian Mbappé", MADRID, 15), scorer("Lamine Yamal", BARCA, 12, 9), scorer("Raphinha", BARCA, 8, 1)]}
        self.colours = {81: "Red / Navy Blue / Orange", 95: "Orange / Black", 109: "White / Black"}
        self.down, self.asked = set(), []  # competitions that can't be loaded, and [(path, when)]

    async def get(self, path, params=None):
        self.asked.append((path, time.time()))
        code = path.split("/")[1] if path.startswith("competitions/") else None
        if code in self.down or "*" in self.down:
            from app.services.providers import ProviderError

            raise ProviderError("down")
        everything = [m for matches in self.matches.values() for m in matches]
        if path == "matches":
            return {"matches": [m for m in everything if params["dateFrom"] <= m["utcDate"][:10] < params["dateTo"]]}
        what = path.rsplit("/", 1)[1]
        if what == "matches":
            return {"matches": self.matches[code]}
        season = {"id": 1, "startDate": "2026-08-16", "endDate": "2027-05-24", "currentMatchday": 18, "winner": None}
        comp = {"id": 1, "name": LEAGUES[code], "code": code, "type": "LEAGUE", "emblem": None}
        if what == "standings":
            return {"competition": comp, "season": season, "standings": [{"stage": "REGULAR_SEASON", "type": "TOTAL", "group": None, "table": self.tables.get(code, [])}]}
        if what == "scorers":
            return {"competition": comp, "season": season, "scorers": self.scorers.get(code, [])}
        assert what == "teams", path
        return {"teams": [{"id": i, "clubColors": c, "squad": []} for i, c in self.colours.items()]}

    async def aclose(self):
        pass


def monday(day: str) -> str:
    assert date.fromisoformat(day).weekday() == 0
    return day
