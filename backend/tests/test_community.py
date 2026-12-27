"""Community: who can see it, rooms, search, joining, messages, limits, online counts, live messages, and what is never in an answer."""

import asyncio
import json
import re
import threading
import uuid
from collections import Counter
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from urllib.parse import quote

import httpx
import pytest
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.main import app
from app.routers import admin as admin_router
from app.routers import comments as comments_router
from app.routers import community as community_router
from app.routers import community_matches as community_matches_router
from app.routers import fans as fans_router
from app.services import account_notices, comments, community, community_invites, community_live, community_matches, community_online, community_requests, emoji, fans, jobs, league, moderation, profiles, roles
from tests.fake_supabase import FakeQuery, FakeSupabase

URL = "/api/v1/community"
REAL_READ_LIMIT = (community_router.read_limiter.limit, community_router.read_limiter.window_seconds)
SETTING = "/api/v1/admin/community"
PROJECT = "https://proj.supabase.co"
GOOGLE = "https://lh3.googleusercontent.com/a/"
NOT_AVAILABLE = (404, {"detail": "Community isn't available."})
GENERAL, BARCA, BAYERN, SEVILLA, SYLHET, INTER, CLOSED, EMPTY = range(1, 9)  # room ids
CLUBS = [
    {"id": 81, "name": "FC Barcelona", "short_name": "Barça", "tla": "FCB", "league": "Primera Division", "logo_url": "https://crests/81.png", "club_colors": "Red / Navy Blue / Orange"},
    {"id": 5, "name": "FC Bayern München", "short_name": "Bayern", "tla": "FCB", "league": "Bundesliga", "logo_url": "https://crests/5.png", "club_colors": None},
    {"id": 559, "name": "Sevilla FC", "short_name": "Sevilla FC", "tla": "SEV", "league": "Primera Division", "logo_url": "https://crests/559.png", "club_colors": None},
    {"id": 57, "name": "Arsenal FC", "short_name": "Arsenal", "tla": "ARS", "league": "Premier League", "logo_url": "https://crests/57.png", "club_colors": None},
    {"id": 108, "name": "FC Internazionale Milano", "short_name": "Inter", "tla": "INT", "league": "Serie A", "logo_url": "https://crests/108.png", "club_colors": None},
    {"id": 760, "name": "Spain", "short_name": "Spain", "tla": "ESP", "league": "International", "logo_url": "https://crests/760.png", "club_colors": None},
]


def uid(n):
    return f"{n}{n}{n}{n}aaaa-0000-4000-8000-00000000000{n}"


def person(n, name, club=None, **app_metadata):
    favorites = {"club": {"id": club, "name": "Typed by the user"}} if club else {}
    return {
        "id": uid(n), "email": f"{name.lower()}@x.io",
        "user_metadata": {"full_name": name, "avatar_url": f"{GOOGLE}{name}", "email": f"{name.lower()}@x.io", "favorites": favorites},
        "app_metadata": {"provider": "google", "providers": ["google"], **app_metadata},
    }  # fmt: skip


ANA, BEN, CAT = person(1, "Ana", 81), person(2, "Ben", 57), person(3, "Cat")
MO, ADA = person(4, "Mo", role="moderator"), person(5, "Ada", role="admin")
PEOPLE = {u["id"]: u for u in (ANA, BEN, CAT, MO, ADA)}


def database_error(code, message):
    return APIError({"code": code, "message": message, "hint": None, "details": None})  # as supabase-py raises it


class ChatQuery(FakeQuery):
    """What supabase_community.sql does itself: the rules for joining, and new channels for rooms. And one kind of question
    about two tables: rooms with the number of their messages since a time."""

    counted_since = None

    def gte(self, col, val):
        if col == "chat_messages.created_at":
            self.counted_since = val
            return self
        return super().gte(col, val)

    def execute(self):
        t = self.db.tables
        if self.op == "upsert" and self.name == "chat_members" and not self.db.fail:
            for new in self.payload:
                room = next((r for r in t["chat_rooms"] if r["id"] == new["room_id"]), None)
                if room is None:
                    raise database_error("23503", "violates foreign key constraint")
                if room["kind"] != "club" or room["state"] == "closed":
                    raise database_error("P0001", "not joinable: only open club rooms can be joined")
                if sum(m["user_id"] == new["user_id"] and m["room_id"] != new["room_id"] for m in t["chat_members"]) >= 3:
                    raise database_error("P0001", "too many rooms: at most 3 club rooms per person")
        if self.op == "upsert" and self.name in ("chat_reactions", "chat_reports") and not self.db.fail:
            for new in self.payload:
                message = next((m for m in t["chat_messages"] if m["id"] == new["message_id"]), None)
                if message is None:
                    raise database_error("23503", "violates foreign key constraint")
                if message["user_id"] in (None, new["user_id"]):
                    raise database_error("P0001", "own message: only for messages by other people")
        if self.op == "insert" and not self.db.fail:
            for new in self.payload:
                same = [r for r in t[self.name] if self.name in ("chat_rooms", "chat_requests") and r["name_key"] and r["name_key"] == new.get("name_key")]
                if any(self.name == "chat_rooms" or (r["user_id"] == new["user_id"] and r["decision"] is None) for r in same):
                    raise database_error("23505", "duplicate key value violates unique constraint")
        before = t["chat_settings"][0]["visible_to"]
        members = [(m["room_id"], m["user_id"]) for m in t["chat_members"]]
        result = super().execute()
        for m in t["chat_members"]:
            if (m["room_id"], m["user_id"]) not in members:  # joining starts at zero
                self.db.read_up_to(m["user_id"], m["room_id"], self.db.newest(m["room_id"]))
        if self.op == "upsert" and self.name == "chat_reports":
            for m in t["chat_messages"]:
                if not m["hidden_at"] and sum(r["message_id"] == m["id"] for r in t["chat_reports"]) >= 3:
                    m["hidden_at"] = "2026-12-26T00:00:00+00:00"
        if self.op == "delete" and self.name == "chat_reports":
            for m in t["chat_messages"]:
                if m["id"] in {r["message_id"] for r in result.data} - {r["message_id"] for r in t["chat_reports"]}:
                    m["hidden_at"] = None
        if self.op == "update" and self.name == "chat_rooms" and self.payload.get("state") == "closed":
            self.db.move({r["id"] for r in result.data})
        if self.op == "delete" and self.name == "chat_members":
            self.db.move({m["room_id"] for m in result.data})
        if t["chat_settings"][0]["visible_to"] != before:
            self.db.move()
        if self.counted_since:
            for r in result.data:
                n = sum(m["room_id"] == r["id"] and m["created_at"] >= self.counted_since for m in t["chat_messages"])
                r["chat_messages"] = [{"count": n}]
        if self.name == self.db.fail_after:  # it was done, but the answer was lost
            raise httpx.RemoteProtocolError("Server disconnected")
        return result

    def _new(self, row):
        if self.name == "chat_rooms":
            row = {**room_row(None, "club"), "channel": str(uuid.uuid4()), **row}
            row["id"] = row["id"] or 100 + len(self.db.tables["chat_rooms"])
        if self.name == "chat_requests":
            row = {"decision": None, "created_at": datetime.now(timezone.utc).isoformat(), **row}
        if self.name == "chat_invites":
            row = {"answer": None, **row}
        if self.name == "chat_messages":
            return super()._new({"hidden_at": None, "created_at": datetime.now(timezone.utc).isoformat(), **row})
        return super()._new(row)


def room_row(room_id, kind, **columns):
    empty = dict.fromkeys(("club_id", "name", "name_key", "external_match_id", "home_team_id", "away_team_id", "kickoff", "ended_at", "match_key", "about", "end_reason"))
    if kind == "match":
        empty |= {"name": "Barça vs Bayern", "home_team_id": 81, "away_team_id": 5, "kickoff": datetime.now(timezone.utc).isoformat(), "match_key": f"fd:{room_id}"}
    return {"id": room_id, "kind": kind, "state": "open", "channel": str(uuid.uuid4()), **empty, "created_at": "x", **columns}


class ChatDatabase(FakeSupabase):
    def __init__(self):
        super().__init__()
        self.supabase_url, self.supabase_key = PROJECT, "service-key"
        self.fail_after = None
        self.users = dict(PEOPLE)
        self.tables = {
            "chat_settings": [{"id": True, "visible_to": "everyone", "talking": True, "typing": True, "mentions": True}],
            "chat_rooms": [
                room_row(GENERAL, "general"),
                room_row(BARCA, "club", club_id=81),
                room_row(BAYERN, "club", club_id=5),
                room_row(SEVILLA, "club", club_id=559, state="read_only"),
                room_row(SYLHET, "club", name="Sylhet Strikers", name_key="sylhet strikers"),
                room_row(INTER, "club", club_id=108),
                room_row(CLOSED, "club", name="Closed United", name_key="closed united", state="closed"),
                room_row(EMPTY, "club", name="Empty Rovers", name_key="empty rovers"),
            ],
            "chat_members": [], "chat_messages": [], "chat_reactions": [], "chat_reports": [], "moderation_log": [], "hidden_profiles": [], "user_mutes": [],
            "chat_requests": [], "chat_invites": [], "notifications": [], "notification_prefs": [], "notifier_state": [], "chat_reads": [], "chat_alerts": [], "chat_mentions": [], "chat_match_invites": [],
        }  # fmt: skip
        self.tables["profiles"] = []
        self.functions |= {"fan_card": self.fan_card}
        self.functions |= {"chat_room_list": self.room_list, "chat_page": self.page, "chat_unread": self.unread, "chat_mark_read": self.mark_read, "chat_move_channels": lambda t, p: self.move()}
        self.functions |= {"chat_talking": self.talking, "chat_writers": self.writers, "chat_mentioned": self.mentioned, "chat_post_mentioning": self.post_mentioning}
        self.functions |= {"chat_match_question": self.match_question, "chat_match_answer": self.match_answer, "chat_match_create": self.match_create}
        self.functions |= {"chat_match_delete": self.match_delete, "chat_match_numbers": self.match_numbers}
        self.auth = SimpleNamespace(admin=SimpleNamespace(get_user_by_id=self.account, update_user_by_id=self.change_account, list_users=self.list_users))

    def table(self, name):
        return ChatQuery(self, name)

    def move(self, ids=None):
        for r in self.tables["chat_rooms"]:
            if ids is None or r["id"] in ids:
                r["channel"] = str(uuid.uuid4())

    def account(self, user_id):
        return SimpleNamespace(user=SimpleNamespace(model_dump=lambda: self.users[user_id]))

    def list_users(self, page, per_page):
        return [SimpleNamespace(model_dump=lambda u=u: u) for u in list(self.users.values())[(page - 1) * per_page : page * per_page]]

    def change_account(self, user_id, change):
        merged = {**self.users[user_id]["app_metadata"], **change["app_metadata"]}
        self.users[user_id] = {**self.users[user_id], "app_metadata": {k: v for k, v in merged.items() if v is not None}}

    # The real ones are tested in tests/sql/test_community.sql.
    def room_list(self, tables, params):
        def last(r):
            return max((m["id"] for m in tables["chat_messages"] if m["room_id"] == r["id"] and not m["hidden_at"]), default=None)

        return [
            {k: v for k, v in r.items() if k not in ("name_key", "created_at", "match_key", "about", "end_reason")}
            | {"members": sum(m["room_id"] == r["id"] for m in tables["chat_members"]), "last_message_id": last(r)}
            for r in tables["chat_rooms"] if not community._gone(r)
        ]

    def newest(self, room):
        return max((m["id"] for m in self.tables["chat_messages"] if m["room_id"] == room), default=0)

    def read_up_to(self, user_id, room, message):
        reads = self.tables["chat_reads"]
        reads[:] = [r for r in reads if (r["user_id"], r["room_id"]) != (user_id, room)] + [{"user_id": user_id, "room_id": room, "last_read_id": message}]

    # These two are tested in tests/sql/test_community_emoji_unread.sql.
    def _theirs(self, user_id, room):
        return room["kind"] != "club" or any((m["user_id"], m["room_id"]) == (user_id, room["id"]) for m in self.tables["chat_members"])

    def unread(self, tables, p):
        read = {r["room_id"]: r["last_read_id"] for r in tables["chat_reads"] if r["user_id"] == p["viewer"]}
        return [
            {"room_id": r["id"], "kind": r["kind"], "unread": min(10, sum(
                m["room_id"] == r["id"] and m["id"] > read[r["id"]] and not m["hidden_at"] and m["user_id"] not in (None, p["viewer"]) for m in tables["chat_messages"]
            ))}
            for r in tables["chat_rooms"] if r["id"] in read and r["state"] != "closed" and not community._gone(r) and self._theirs(p["viewer"], r)
        ]  # fmt: skip

    def mark_read(self, tables, p):
        room = next((r for r in tables["chat_rooms"] if r["id"] == p["room"]), None)
        before = next((r["last_read_id"] for r in tables["chat_reads"] if (r["user_id"], r["room_id"]) == (p["viewer"], p["room"])), -1)
        upto = min(p["upto"], self.newest(p["room"]))
        if room and self._theirs(p["viewer"], room) and upto > before:
            if before == -1:
                self.match_answer(tables, {"viewer": p["viewer"], "room": p["room"], "reply": "join"})
            self.read_up_to(p["viewer"], p["room"], upto)

    # Tested in tests/sql/test_community_match_rooms.sql.
    def _match_invite(self, room, user_id, seen=False):
        user = self.users[user_id]
        fan = comments.favourite(user, "club") in (room["home_team_id"], room["away_team_id"]) and community.can_see(user)
        prefs = next((r["prefs"] for r in self.tables["notification_prefs"] if r["user_id"] == user_id), {})
        invite = next((i for i in self.tables["chat_match_invites"] if (i["user_id"], i["match_key"]) == (user_id, room["match_key"])), None)
        opened = any((r["user_id"], r["room_id"]) == (user_id, room["id"]) for r in self.tables["chat_reads"])
        if not fan or room["state"] != "open" or room["ended_at"] or prefs.get("community_match_invite") is False or (invite and invite["answer"]) or opened:
            return False
        if invite is None:
            self.tables["chat_match_invites"].append({"user_id": user_id, "match_key": room["match_key"], "answer": None})
        data = {"room_id": room["id"], "kickoff": room["kickoff"], "home": room["about"]["home"], "away": room["about"]["away"]}
        row = {"user_id": user_id, "kind": "community_match_invite", "title": room["name"], "body": "Join the chat?", "link": f"/community/{room['id']}", "data": data}
        row |= {"dedupe_key": f"match_invite:{room['id']}", "read_at": "now" if seen else None}
        self.table("notifications").upsert(row, on_conflict="user_id,dedupe_key", ignore_duplicates=True).execute()
        return True

    def match_question(self, tables, p):
        rooms = sorted((r for r in tables["chat_rooms"] if r["kind"] == "match"), key=lambda r: r["kickoff"])
        found = next((r for r in rooms if self._match_invite(r, p["viewer"], True)), None)
        return [{"room_id": found["id"], **{k: found[k] for k in ("name", "kickoff", "about")}}] if found else []

    def match_answer(self, tables, p):
        room = next((r for r in tables["chat_rooms"] if r["id"] == p["room"]), {"match_key": None})
        for i in tables["chat_match_invites"]:
            if (i["user_id"], i["match_key"]) == (p["viewer"], room["match_key"]) and (i["answer"] is None or p["reply"] == "join"):
                i["answer"] = p["reply"]
                for n in tables["notifications"]:
                    if (n["user_id"], n["dedupe_key"]) == (p["viewer"], f"match_invite:{room['id']}"):
                        n.update(read_at=n["read_at"] or "now", data={**n["data"], "answer": p["reply"]})

    def match_create(self, tables, p):
        clubs = {p["home"], p["away"]}
        for r in tables["chat_rooms"]:
            if r["kind"] == "match" and not community._gone(r) and (r["match_key"] == p["key"] or (not r["ended_at"] and {r["home_team_id"], r["away_team_id"]} == clubs)):
                raise database_error("P0001", "room exists: this match has a room")
        new = {"kind": "match", "name": p["room_name"], "match_key": p["key"], "external_match_id": p["match_id"], "home_team_id": p["home"], "away_team_id": p["away"]}
        room = self.table("chat_rooms").insert({**new, "kickoff": p["starts"], "about": p["details"]}).execute().data[0]
        said = {"room_id": GENERAL, "user_id": None, "body": p["message"], "data": {"room_id": room["id"]}, "dedupe_key": f"match_room:{room['id']}"}
        message = self.table("chat_messages").insert(said).execute().data[0]
        for user_id in self.users:
            self._match_invite(room, user_id)
        return [{"room_id": room["id"], "message_id": message["id"]}]

    def match_delete(self, tables, p):
        said = [m for m in tables["chat_messages"] if m.get("dedupe_key") == f"match_room:{p['room']}"]
        tables["chat_messages"] = [m for m in tables["chat_messages"] if m not in said and m["room_id"] != p["room"]]
        tables["chat_rooms"] = [r for r in tables["chat_rooms"] if r["id"] != p["room"]]
        tables["notifications"] = [n for n in tables["notifications"] if n["dedupe_key"] != f"match_invite:{p['room']}"]
        return [{"room_id": m["room_id"], "message_id": m["id"]} for m in said]

    def match_numbers(self, tables, p):
        def answers(room):
            return [i["answer"] for i in tables["chat_match_invites"] if i["match_key"] == room["match_key"]]

        rooms = [r for r in tables["chat_rooms"] if r["kind"] == "match"]
        return [{"room_id": r["id"], "invited": len(answers(r)), "joined": answers(r).count("join"), "not_now": answers(r).count("not_now")} for r in rooms]

    # Tested in tests/sql/test_community_talking_mentions.sql.
    def talking(self, tables, p):
        prefs = next((r["prefs"] for r in tables["notification_prefs"] if r["user_id"] == p["viewer"]), {})
        if not tables["chat_settings"][0]["talking"] or prefs.get("community_talking") is False:
            return []
        told = next((a["last_message_id"] for a in tables["chat_alerts"] if a["user_id"] == p["viewer"]), 0)
        read = {r["room_id"]: r["last_read_id"] for r in tables["chat_reads"] if r["user_id"] == p["viewer"]}
        tables["chat_alerts"][:] = [a for a in tables["chat_alerts"] if a["user_id"] != p["viewer"]]
        tables["chat_alerts"].append({"user_id": p["viewer"], "last_message_id": max((m["id"] for m in tables["chat_messages"]), default=0)})
        news = {
            r["id"]: max((
                m["id"] for m in tables["chat_messages"]
                if m["room_id"] == r["id"] and m["id"] > max(told, read.get(r["id"], 0)) and not m["hidden_at"] and m["user_id"] not in (None, p["viewer"])
            ), default=0)
            for r in tables["chat_rooms"] if (r["kind"] != "match" or r["id"] in read) and r["state"] != "closed" and self._theirs(p["viewer"], r)
        }  # fmt: skip
        found = [r for r in tables["chat_rooms"] if news.get(r["id"])]
        return [{k: r[k] for k in ("id", "kind", "club_id", "name")} for r in sorted(found, key=lambda r: (r["kind"] != "general", -news[r["id"]]))]

    def writers(self, tables, p):
        hidden = {h["user_id"] for h in tables["hidden_profiles"]}
        last = {m["user_id"]: m["id"] for m in tables["chat_messages"] if m["user_id"] and m["room_id"] == p["room"] and not m["hidden_at"]}
        found = sorted((i for i in last if i != p["viewer"] and i not in hidden), key=lambda i: -last[i])
        return [{"user_id": i, **{k: self.users[i][k] for k in ("user_metadata", "app_metadata")}} for i in found]

    def mentioned(self, tables, p):
        hidden = {h["user_id"] for h in tables["hidden_profiles"]}
        return [
            {**m, **{k: self.users[m["user_id"]][k] for k in ("user_metadata", "app_metadata")}, "hidden": m["user_id"] in hidden}
            for m in tables["chat_mentions"] if m["message_id"] in p["messages"] and m["user_id"] in self.users
        ]  # fmt: skip

    def post_mentioning(self, tables, p):
        saved = self.table("chat_messages").insert({"room_id": p["room"], "user_id": p["writer"], "body": p["message"]}).execute().data
        tables["chat_mentions"] += [{"message_id": saved[0]["id"], "n": n, "user_id": i} for n, i in enumerate(p["people"], 1)]
        for i in dict.fromkeys(p["people"]):
            row = {"user_id": i, "kind": "community_mention", "title": p["title"], "body": p["preview"], "link": f"/community/{p['room']}"}
            self.table("notifications").insert({**row, "dedupe_key": f"mention:{saved[0]['id']}"}).execute()
        return saved

    def page(self, tables, p):
        shown = [
            m for m in tables["chat_messages"]
            if m["room_id"] == p["room"] and (p["before"] is None or m["id"] < p["before"])
            and (not m["hidden_at"] or m["user_id"] == p["viewer"] or p.get("moderator"))
        ]  # fmt: skip
        shown = sorted(shown, key=lambda m: -m["id"])[: p["page"]]
        hidden = {h["user_id"] for h in tables["hidden_profiles"]}
        authors = {
            i: {**{k: self.users[i][k] for k in ("user_metadata", "app_metadata")}, "hidden": i in hidden} for i in {m["user_id"] for m in shown if m["user_id"]}
        }

        def extra(m):
            given = [r for r in tables["chat_reactions"] if r["message_id"] == m["id"]]
            return {
                "data": m.get("data") or {}, "reactions": dict(Counter(r["emoji"] for r in given)),
                "mine": sorted(r["emoji"] for r in given if r["user_id"] == p["viewer"]),
                "reports": sum(r["message_id"] == m["id"] for r in tables["chat_reports"]) if p.get("moderator") else None,
            }  # fmt: skip

        return {"messages": [{k: m[k] for k in ("id", "user_id", "body", "created_at", "hidden_at")} | extra(m) for m in shown], "authors": authors}

    def fan_card(self, tables, p):
        profile = next((r for r in tables["profiles"] if r["public_id"] == p["fan"]), None)
        if profile is None:
            return None
        user, i = self.users[profile["id"]], profile["id"]
        return {
            "user_id": i, "created_at": "2026-03-01T00:00:00+00:00", "user_metadata": user["user_metadata"], "app_metadata": user["app_metadata"], "profile": profile,
            "hidden": any(h["user_id"] == i for h in tables["hidden_profiles"]), "comments": 0, "likes": 0, "top": None, "latest": [], "versus_ai": {"matches": 0, "beaten": 0},
        }  # fmt: skip


def club_match(match_id, home, away, starts, status="scheduled", raw=None, competition="Champions League"):
    """As FootballService gives it. `starts`: a time, or how long from now."""
    starts = starts if isinstance(starts, datetime) else datetime.now(timezone.utc) + starts
    return {
        "id": match_id, "utc_date": starts.strftime("%Y-%m-%dT%H:%M:%SZ"), "status": status, "status_raw": raw or status.upper(),
        "home_team": {"id": home}, "away_team": {"id": away}, "competition": {"name": competition},
    }  # fmt: skip


class Football:
    """`games`: every match it knows. `down`: it doesn't answer, `stale`: it only has old copies. `calls`: what it was asked for matches."""

    asked = 0
    down = stale = False

    def __init__(self):
        self.games, self.calls = [], []

    def _ask(self, what):
        self.calls.append(what)
        if self.down:
            raise RuntimeError("rate limited")

    async def champions_league_clubs(self):
        if self.down:
            raise RuntimeError("rate limited")
        ajax = {"id": 678, "name": "AFC Ajax", "short_name": "Ajax", "tla": "AJA", "league": "Champions League", "logo_url": "https://crests/678.png", "club_colors": "Red / White"}
        return [ajax, {**CLUBS[0], "league": "Champions League"}]

    async def team_matches(self, team_id, status, limit):
        self._ask(("team", team_id))
        found = [m for m in self.games if team_id in (m["home_team"]["id"], m["away_team"]["id"])]
        return {"matches": sorted(found, key=lambda m: m["utc_date"])[:limit]}

    async def matches(self, date_from, date_to, competitions, status):
        self._ask("list")
        found = [m for m in self.games if date_from.isoformat() <= m["utc_date"][:10] <= date_to.isoformat()]
        return {"matches": found, "meta": {"stale": self.stale}}

    async def match_now(self, match_id):
        self._ask(("match", match_id))
        return next(m for m in self.games if m["id"] == match_id), self.stale

    async def onboarding_catalog(self):
        self.asked += 1
        return CLUBS


@pytest.fixture
def football(monkeypatch):
    fake = Football()
    for router in (community_router, community_matches_router, admin_router):
        monkeypatch.setattr(router, "get_football_service", lambda: fake)
    return fake


@pytest.fixture
def realtime(monkeypatch):
    """Supabase Realtime's broadcast endpoint. `sent`: the messages it got, `answer`: what it says or raises."""
    fake = SimpleNamespace(sent=[], answer=202, requests=[])

    def handle(request):
        fake.requests.append(request)
        if isinstance(fake.answer, Exception):
            raise fake.answer
        if fake.answer == 202:
            fake.sent += json.loads(request.content)["messages"]
        return httpx.Response(fake.answer, text="" if fake.answer == 202 else "refused")

    monkeypatch.setattr(community_live, "_http", httpx.Client(transport=httpx.MockTransport(handle)))
    return fake


@pytest.fixture
def db(monkeypatch, football, realtime):
    fake = ChatDatabase()
    for module in (community, community_invites, community_live, community_matches, community_requests, jobs, comments, moderation, profiles, roles, account_notices, admin_router, fans, league):
        monkeypatch.setattr(module, "supabase", fake)
    monkeypatch.setattr(community_online, "_seen", {})
    monkeypatch.setattr(community, "_typists", {})
    monkeypatch.setattr(community_online, "_started", community_online.time.monotonic() - 1000)
    for limiter in ("pace_limiter", "post_limiter", "member_limiter", "react_limiter", "report_limiter", "request_limiter", "read_limiter", "typing_limiter", "people_limiter"):  # the real ones have their own tests
        monkeypatch.setattr(community_router, limiter, RateLimiter(1000, 60))
    monkeypatch.setattr(fans_router, "card_limiter", RateLimiter(1000, 60))
    yield fake
    app.dependency_overrides.clear()


def as_user(user):
    app.dependency_overrides[get_current_user] = lambda: user
    return TestClient(app)


def rooms(user, **params):
    resp = as_user(user).get(URL, params=params)
    assert resp.status_code == 200, resp.text
    return {r["id"] or f"club {r['club_id']}": r for r in resp.json()["rooms"]}


def join(user, room=BARCA):
    return as_user(user).put(f"{URL}/rooms/{room}/membership")


def leave(user, room=BARCA):
    return as_user(user).delete(f"{URL}/rooms/{room}/membership")


def post(user, body="Visca!", room=GENERAL):
    return as_user(user).post(f"{URL}/rooms/{room}/messages", json={"body": body})


def read(user, room=GENERAL, **params):
    return as_user(user).get(f"{URL}/rooms/{room}/messages", params=params)


def bodies(user, room=GENERAL, **params):
    return [m["body"] for m in read(user, room, **params).json()["messages"]]


def react(user, message_id, emoji="ball", method="PUT"):
    return as_user(user).request(method, f"{URL}/messages/{message_id}/reactions/{emoji}")


def report(user, message_id):
    return as_user(user).post(f"{URL}/messages/{message_id}/report")


def card(user, message_id):
    return as_user(user).get(f"{URL}/messages/{message_id}/author")


def channel(db, room):
    return "room:" + next(r["channel"] for r in db.tables["chat_rooms"] if r["id"] == room)


def set_stage(db, value):
    db.tables["chat_settings"][0]["visible_to"] = value


def hide(db, user):
    db.tables["hidden_profiles"].append({"user_id": user["id"]})


def mute(db, user):
    until = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()
    db.tables["user_mutes"].append({"id": 1, "user_id": user["id"], "muted_until": until})


# -- who can see it --------------------------------------------------------------------------
EVERY_CALL = [
    ("GET", "", None), ("GET", "?search=barca", None), ("GET", f"?search={'x' * 100}", None),
    *((m, f"/rooms/{room}/{what}", body) for room in (GENERAL, BARCA, SEVILLA, CLOSED, 999, 0, "abc") for m, what, body in (
        ("GET", "messages", None), ("GET", "people", None), ("POST", "messages", {"body": "Hi"}), ("POST", "messages", {"body": "fuck"}), ("POST", "messages", {"wrong": 1}),
        ("PUT", "membership", None), ("DELETE", "membership", None), ("PUT", "read", {"message_id": 1}), ("PUT", "read", {}), ("POST", "typing", None), ("PUT", "invitation", {"answer": "join"}), ("PUT", "invitation", {}))),
    ("GET", "/unread", None),
    *(("POST", f"/clubs/{club}", None) for club in (81, 57, 999, "abc")),
    *(("POST", "/requests", body) for body in ({"name": "Dhaka XI"}, {"name": "Barça"}, {"name": "fuck"}, {"name": ""}, {"wrong": 1})),
    ("GET", "/invitation?club_id=81&picked=true", None), ("GET", "/invitation?club_id=abc", None),
    ("PUT", "/invitation", {"club_id": 81, "answer": "join"}), ("PUT", "/invitation", {"club_id": 81, "answer": "maybe"}),
    *(("DELETE", f"/requests/{request}", None) for request in (1, 999, "abc")),
    *(("DELETE", f"/messages/{message}", None) for message in (1, 2, 999, "abc")),
    *((m, f"/messages/{message}/{what}", None) for message in (1, 2, 999, "abc") for m, what in (
        ("PUT", "reactions/ball"), ("PUT", "reactions/heart"), ("PUT", f"reactions/{'x' * 100}"), ("DELETE", "reactions/ball"), ("POST", "report"), ("GET", "author"))),
]  # fmt: skip


@pytest.mark.parametrize("stage, user", [("admins", ANA), ("admins", MO), ("moderators", ANA)])
def test_people_who_may_not_see_it_get_one_answer_from_every_route(db, realtime, football, stage, user):
    own, other = post(user).json()["id"], post(BEN).json()["id"]
    assert (own, other) == (1, 2)
    join(user)
    mute(db, user)
    community_live.flush()
    set_stage(db, stage)
    before, sent = json.dumps(db.tables, default=str), len(realtime.sent)
    client = as_user(user)
    answers = {(r.status_code, r.text, tuple(sorted(r.headers))) for r in (client.request(m, URL + path, json=body) for m, path, body in EVERY_CALL)}
    assert answers == {(404, json.dumps(NOT_AVAILABLE[1], separators=(",", ":")), ("content-length", "content-type"))}
    assert json.dumps(db.tables, default=str) == before and len(realtime.sent) == sent and football.asked == 0


def test_the_list_of_calls_above_is_complete():
    routes = {(m.upper(), p) for p, methods in app.openapi()["paths"].items() for m in methods if p.startswith(URL)}

    def shape(path):
        path = re.sub(r"/rooms/\w+", "/rooms/{room_id}", path.split("?")[0])
        path = re.sub(r"/reactions/\w+", "/reactions/{emoji}", path)
        path = re.sub(r"/requests/\w+", "/requests/{request_id}", path)
        return URL + re.sub(r"/clubs/\w+", "/clubs/{club_id}", re.sub(r"/messages/\w+", "/messages/{message_id}", path))

    assert routes == {(m, shape(p)) for m, p, _ in EVERY_CALL} and len(routes) == 20


@pytest.mark.parametrize("stage, allowed", [("admins", [ADA]), ("moderators", [ADA, MO]), ("everyone", [ADA, MO, ANA])])
def test_each_stage(db, stage, allowed):
    set_stage(db, stage)
    assert [u for u in (ADA, MO, ANA) if as_user(u).get(URL).status_code == 200] == allowed


def test_you_must_be_signed_in(db):
    for method, path, body in EVERY_CALL:
        assert TestClient(app).request(method, URL + path, json=body).status_code == 401
    assert TestClient(app).put(SETTING, json={"visible_to": "everyone"}).status_code == 401


def test_an_admin_opens_it_and_it_is_logged(db, realtime):
    set_stage(db, "admins")
    old = {channel(db, r["id"]) for r in db.tables["chat_rooms"]}
    resp = as_user(ADA).put(SETTING, json={"visible_to": "moderators"})
    assert (resp.status_code, resp.json()) == (200, {"visible_to": "moderators"})
    assert [(e["actor_id"], e["action"]) for e in db.tables["moderation_log"]] == [(ADA["id"], "community_moderators")]
    assert as_user(MO).get(URL).status_code == 200 and as_user(ANA).get(URL).status_code == 404
    # Every room has a new channel, and whoever listens to an old one is told.
    assert {(m["topic"], m["event"], str(m["payload"])) for m in realtime.sent} == {(topic, "moved", "{}") for topic in old}
    assert not old & {channel(db, r["id"]) for r in db.tables["chat_rooms"]}

    realtime.sent.clear()
    assert as_user(ADA).put(SETTING, json={"visible_to": "moderators"}).status_code == 200  # the same again
    assert len(db.tables["moderation_log"]) == 1 and realtime.sent == []


def test_only_admins_change_who_sees_it(db):
    for user in (ANA, MO):
        assert as_user(user).put(SETTING, json={"visible_to": "everyone"}).status_code == 403
    db.users[ADA["id"]] = person(5, "Ada")  # no longer an admin, but the sign-in is up to a minute old
    assert as_user(ADA).put(SETTING, json={"visible_to": "admins"}).status_code == 403
    assert db.tables["chat_settings"][0]["visible_to"] == "everyone" and db.tables["moderation_log"] == []


@pytest.mark.parametrize("body", [{}, {"visible_to": "nobody"}, {"visible_to": "everyone", "more": 1}, {"visible_to": "everyone", "talking": True}, {"talking": None}, {"talking": "maybe"}])
def test_only_the_three_stages(db, body):
    assert as_user(ADA).put(SETTING, json=body).status_code == 422


@pytest.mark.parametrize("stage,seen_by", [("admins", "Ada"), ("moderators", "Ada Mo"), ("everyone", "Ada Mo Ana")])
def test_the_role_answer_says_who_can_see_it(db, stage, seen_by):
    """The app shows the menu item and the page from this, without asking Community."""
    db.tables["chat_settings"][0]["visible_to"] = stage
    for user in (ADA, MO, ANA):
        assert as_user(user).get("/api/v1/profile/role").json()["community"] is (user["user_metadata"]["full_name"] in seen_by.split())


def test_the_roles_count_even_if_who_can_see_it_isnt_known(db, caplog):
    db.fail = "database down"
    assert as_user(MO).get("/api/v1/profile/role").json() == {"role": "moderator", "can_moderate": True, "community": False}
    assert as_user(ADA).get("/api/v1/profile/role").json()["community"] is True  # admins always can
    assert "isn't known" in caplog.text


def test_if_who_can_see_it_isnt_known_nobody_gets_in(db):
    db.fail = "database down"
    for path in ("", "/rooms/1/messages", "/rooms/999/messages"):
        resp = as_user(ANA).get(URL + path)
        assert (resp.status_code, resp.json()["detail"]) == (503, "Community isn't available right now. Please try again in a moment.")


# -- rooms and search ------------------------------------------------------------------------
def test_the_list_has_general_your_rooms_your_club_and_rooms_with_members(db, football):
    join(CAT, BAYERN)
    join(ANA, SYLHET)
    assert list(rooms(ANA)) == [GENERAL, BARCA, BAYERN, SYLHET]
    assert list(rooms(CAT)) == [GENERAL, BAYERN, SYLHET]  # no favourite club: that doesn't match rooms without a club_id
    ben = rooms(BEN)
    assert list(ben) == [GENERAL, BAYERN, SYLHET, "club 57"]  # his club has no room yet, and looking doesn't make one
    assert (ben["club 57"]["id"], ben["club 57"]["channel"], ben["club 57"]["members"]) == (None, None, 0)
    assert len(db.tables["chat_rooms"]) == 8 and football.asked == 0
    assert db.loop_calls == 0


def test_what_a_room_looks_like(db):
    join(ANA)
    join(BEN)
    db.tables["chat_messages"] = [{"id": i, "room_id": BARCA, "user_id": BEN["id"], "hidden_at": hidden} for i, hidden in ((7, None), (8, "x"))]
    assert rooms(ANA)[BARCA] == {
        "id": BARCA, "kind": "club", "state": "open", "club_id": 81, "name": None, "match_id": None, "home_team_id": None, "away_team_id": None,
        "kickoff": None, "ended_at": None, "end_reason": None, "deleted_at": None, "match": None, "joined": True, "channel": channel(db, BARCA), "members": 2, "online": 1, "last_message_id": 7, "unread": 1, "typing": True, "mentions": True, "you": community.person_key(ANA["id"], BARCA),
    }  # fmt: skip
    general = rooms(ANA)[GENERAL]
    assert (general["members"], general["channel"], general["joined"]) == (None, channel(db, GENERAL), False)


def test_only_people_who_may_listen_get_the_channel(db):
    join(BEN)
    assert rooms(ANA)[BARCA]["channel"] is None and read(ANA, BARCA).json()["room"]["channel"] is None
    for user in (BEN, MO, ADA):
        assert rooms(user)[BARCA]["channel"] == read(user, BARCA).json()["room"]["channel"] == channel(db, BARCA)


def test_a_closed_room_is_shown_only_to_its_members_and_admins_and_does_nothing(db):
    join(ANA)
    db.tables["chat_rooms"][1]["state"] = "closed"
    assert rooms(ANA)[BARCA]["state"] == "closed" and rooms(ANA)[BARCA]["channel"] is None  # to leave it
    fan = {**BEN, "user_metadata": {"favorites": {"club": {"id": 81}}}}
    assert list(rooms(BEN)) == [GENERAL, "club 57"] and list(rooms(fan)) == [GENERAL] == list(rooms(MO)) and rooms(BEN, search="barca") == {}
    assert list(rooms(ADA)) == [GENERAL, BARCA, CLOSED] and rooms(ADA)[BARCA]["channel"] is None and list(rooms(ADA, search="barca")) == [BARCA]  # to open it again
    for resp in (read(ANA, BARCA), read(ADA, BARCA), post(ANA, room=BARCA), join(BEN), as_user(BEN).post(f"{URL}/clubs/81")):
        assert (resp.status_code, resp.json()["detail"]) == (409, "This room is closed.")
    assert leave(ANA).status_code == 204 and db.tables["chat_members"] == []


@pytest.mark.parametrize("text, found", [
    ("barca", [BARCA]), ("  BARÇA ", [BARCA]), ("munchen", [BAYERN]), ("fcb", [BARCA, BAYERN]), ("ars", ["club 57"]),
    ("strikers", [SYLHET]), ("rovers", [EMPTY]), ("closed", []), ("spain", []), ("nothing", []), ("   ", []), ("%", []),
])  # fmt: skip
def test_search(db, text, found):
    assert list(rooms(CAT, search=text)) == found
    assert len(db.tables["chat_rooms"]) == 8


def test_search_has_a_limit(db, football, monkeypatch):
    monkeypatch.setattr(community_router, "_clubs", lambda: asyncio.sleep(0, [{**CLUBS[0], "id": 1000 + i} for i in range(50)]))
    assert len(rooms(CAT, search="barcelona")) == 20
    assert as_user(CAT).get(URL, params={"search": "x" * 61}).status_code == 422


def test_a_clubs_room_is_made_once_and_only_for_our_clubs(db, football):
    first = as_user(BEN).post(f"{URL}/clubs/57")
    assert first.status_code == 200 and (first.json()["club_id"], first.json()["joined"], first.json()["channel"]) == (57, False, None)
    assert as_user(ANA).post(f"{URL}/clubs/57").json()["id"] == first.json()["id"]
    assert sum(r["club_id"] == 57 for r in db.tables["chat_rooms"]) == 1 and football.asked == 1
    for unknown in (999, 760):  # not in the list, and a national team
        assert as_user(BEN).post(f"{URL}/clubs/{unknown}").status_code == 404
    assert len(db.tables["chat_rooms"]) == 9


# -- joining and leaving -----------------------------------------------------------------------
def test_join_and_leave(db):
    resp = join(ANA)
    assert resp.status_code == 200 and (resp.json()["joined"], resp.json()["channel"]) == (True, channel(db, BARCA))
    assert join(ANA).status_code == 200 and len(db.tables["chat_members"]) == 1
    assert join(BEN).status_code == 200
    assert leave(ANA).status_code == 204 and [m["user_id"] for m in db.tables["chat_members"]] == [BEN["id"]]
    assert leave(ANA).status_code == 204


def test_three_rooms_at_most(db):
    assert [join(ANA, r).status_code for r in (BARCA, BAYERN, SEVILLA)] == [200] * 3
    resp = join(ANA, SYLHET)
    assert (resp.status_code, resp.json()["detail"]) == (409, "You can be in 3 club rooms. Leave one to join this one.")
    leave(ANA, BAYERN)
    assert join(ANA, SYLHET).status_code == 200


def test_only_club_rooms_that_exist_can_be_joined(db):
    resp = join(ANA, GENERAL)
    assert (resp.status_code, resp.json()["detail"]) == (409, "Everyone is in this room already.")
    assert join(ANA, 999).status_code == 404 and db.tables["chat_members"] == []


def test_a_room_closed_at_that_moment_cant_be_joined(db, monkeypatch):
    monkeypatch.setattr(community, "_open_room", lambda *_: {**db.tables["chat_rooms"][CLOSED - 1], "state": "open"})
    resp = join(ANA, CLOSED)
    assert (resp.status_code, resp.json()["detail"]) == (409, "This room is closed.")


def test_when_someone_leaves_the_others_are_told_at_once_without_the_new_channel(db, realtime):
    join(ANA)
    join(BEN)
    old, others = channel(db, BARCA), {channel(db, r["id"]) for r in db.tables["chat_rooms"]}
    leave(ANA)
    new = channel(db, BARCA)
    assert new != old
    assert realtime.sent == [{"topic": old, "event": "moved", "payload": {}, "private": True}]
    assert new.removeprefix("room:") not in str([r.content for r in realtime.requests])
    assert rooms(BEN)[BARCA]["channel"] == new and rooms(ANA)[BARCA]["channel"] is None
    assert {channel(db, r["id"]) for r in db.tables["chat_rooms"]} - others == {new}  # other rooms stay where they are


def test_leaving_a_room_you_arent_in_moves_nobody(db, realtime):
    join(BEN)
    leave(ANA)
    leave(ANA, GENERAL)
    leave(ANA, 999)
    assert realtime.sent == []


def test_the_others_are_also_told_if_the_answer_was_lost(db, realtime, monkeypatch):
    join(ANA)
    old = channel(db, BARCA)
    db.fail_after = "chat_members"
    monkeypatch.setattr(community, "can_see", lambda user: True)
    assert leave(ANA).status_code == 503
    assert [(m["topic"], m["event"]) for m in realtime.sent] == [(old, "moved")]


def test_if_the_new_channels_cant_be_read_every_room_is_told(db, realtime, monkeypatch):
    join(ANA)
    old = {channel(db, r["id"]) for r in db.tables["chat_rooms"]}
    answers = iter([community_live._channels()])
    monkeypatch.setattr(community_live, "_channels", lambda: next(answers))  # the second time it fails
    assert leave(ANA).status_code == 204
    assert {m["topic"] for m in realtime.sent} == old


def test_two_leaving_at_once_each_move_from_where_the_other_left_it(db, realtime):
    join(ANA)
    join(BEN)
    first = channel(db, BARCA)
    threads = [threading.Thread(target=community.leave, args=(u["id"], BARCA)) for u in (ANA, BEN)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    topics = [m["topic"] for m in realtime.sent]
    assert len(set(topics)) == 2 and topics[0] == first and channel(db, BARCA) not in topics


def test_many_rooms_are_told_in_parts(db, realtime, monkeypatch):
    waits = []
    monkeypatch.setattr(community_live.time, "sleep", waits.append)
    db.tables["chat_rooms"] += [room_row(100 + i, "club", club_id=1000 + i) for i in range(92)]
    as_user(ADA).put(SETTING, json={"visible_to": "admins"})
    assert [len(json.loads(r.content)["messages"]) for r in realtime.requests] == [40, 40, 20] and waits == [1, 1]


# -- removing a moderator and deleting an account --------------------------------------------------
def test_removing_a_moderator_moves_every_channel(db, realtime):
    old = {channel(db, r["id"]) for r in db.tables["chat_rooms"]}
    path = f"/api/v1/admin/users/{MO['id']}/moderator"
    assert as_user(ADA).delete(path).json() == {"role": "user"}
    assert {(m["topic"], m["event"]) for m in realtime.sent} == {(topic, "moved") for topic in old}
    assert not old & {channel(db, r["id"]) for r in db.tables["chat_rooms"]}
    assert rooms(db.users[MO["id"]], search="barca")[BARCA]["channel"] is None

    realtime.sent.clear()
    assert as_user(ADA).put(path).json() == {"role": "moderator"}
    assert realtime.sent == []  # a new moderator may hear more, not less


def test_moving_is_tried_again_and_never_undoes_the_role(db, realtime, monkeypatch, caplog):
    waits, fail = [], [True, True, False]
    monkeypatch.setattr(community.time, "sleep", waits.append)

    def move(tables, params):
        if fail.pop(0):
            raise httpx.ReadTimeout("slow")
        db.move()

    db.functions["chat_move_channels"] = move
    path = f"/api/v1/admin/users/{MO['id']}/moderator"
    assert as_user(ADA).delete(path).status_code == 200
    assert waits == [0, 2, 10] and fail == [] and profiles.role(db.users[MO["id"]]) == "user"

    fail += [True, True, True]
    assert as_user(ADA).delete(path).status_code == 200  # no longer a moderator: tried all the same
    assert fail == [] and "Remove the role again" in caplog.text


def test_deleting_an_account_removes_their_messages_and_moves_their_rooms(db, realtime):
    join(ANA)
    join(BEN)
    gone, stays = post(ANA, "Mine").json()["id"], post(BEN, "His").json()["id"]
    community_live.flush()
    realtime.sent.clear()
    old = channel(db, BARCA)
    community.delete_person(ANA["id"])
    assert [m["id"] for m in db.tables["chat_messages"]] == [stays] and [m["user_id"] for m in db.tables["chat_members"]] == [BEN["id"]]
    assert [(m["topic"], m["event"]) for m in realtime.sent] == [(old, "moved")]
    community_live.flush()
    assert realtime.sent[1]["payload"] == {"messages": [], "removed": [gone], "restored": [], "reactions": {}}


@pytest.mark.parametrize("code, raises", [("PGRST205", False), ("42P01", False), ("57014", True)])
def test_an_account_can_be_deleted_where_there_is_no_community(monkeypatch, code, raises):
    def fail(name):
        raise database_error(code, "no")

    monkeypatch.setattr(community, "supabase", SimpleNamespace(table=fail))
    if raises:
        with pytest.raises(APIError):
            community.delete_person("u1")
    else:
        community.delete_person("u1")


def test_the_other_tables_are_part_of_your_data():
    assert {(f"chat_{t}", "user_id") for t in ("reactions", "reports", "invites", "requests", "reads", "alerts", "mentions")} <= set(profiles.USER_TABLES)


# -- messages --------------------------------------------------------------------------------
NOTHING_MORE = {"my_reactions": [], "hidden_reports": None, "author_mute": None}


def test_post_and_read(db):
    resp = post(ANA, "  দারুণ খেলা!\r\n\n\n\nVisca  ")
    assert resp.status_code == 201
    author = {"author_name": "Ana", "author_avatar": f"{GOOGLE}Ana", "author_club_id": 81}
    created_at = db.tables["chat_messages"][0]["created_at"]
    assert resp.json() == {"id": 1, "body": "দারুণ খেলা!\n\nVisca", "created_at": created_at, "mentions": [], "reactions": {}, **author, "app": None, **NOTHING_MORE, "is_mine": True}
    post(BEN, "Hi")
    page = read(ANA).json()
    assert page["messages"][1] == resp.json() and [m["is_mine"] for m in page["messages"]] == [False, True]
    assert set(page) == {"room", "messages", "more", "muted_until"} and (page["more"], page["muted_until"]) == (False, None)
    assert db.loop_calls == 0


def test_older_messages(db):
    db.tables["chat_messages"] = [
        {"id": i, "room_id": GENERAL, "user_id": ANA["id"], "body": str(i), "created_at": "x", "hidden_at": None} for i in range(1, 61)
    ]
    page = read(BEN).json()
    assert [m["id"] for m in page["messages"]] == list(range(60, 10, -1)) and page["more"] is True
    page = read(BEN, before=11).json()
    assert [m["id"] for m in page["messages"]] == list(range(10, 0, -1)) and page["more"] is False
    for wrong in (0, "abc", 2**63):
        assert read(BEN, before=wrong).status_code == 422


def test_a_club_room_can_be_read_before_joining_but_not_written_in(db):
    join(BEN)
    assert post(BEN, "Hello", BARCA).status_code == 201
    for user in (ANA, MO, ADA):  # moderators may listen, but join to write, like everyone
        assert bodies(user, BARCA) == ["Hello"]
        resp = post(user, room=BARCA)
        assert (resp.status_code, resp.json()["detail"]) == (409, "Join this room to write in it.")
    join(ANA)
    assert post(ANA, room=BARCA).status_code == 201


def test_a_read_only_room(db):
    join(ANA, SEVILLA)
    resp = post(ANA, room=SEVILLA)
    assert (resp.status_code, resp.json()["detail"]) == (409, "This room is read-only right now.")
    page = read(ANA, SEVILLA)
    assert page.status_code == 200 and page.json()["room"]["channel"]


def test_a_room_that_isnt_there(db):
    for resp in (read(ANA, 999), post(ANA, room=999)):
        assert (resp.status_code, resp.json()["detail"]) == (404, "That room isn't there.")


@pytest.mark.parametrize("body, detail", [
    ("", "Write a message first."), (" \n ", "Write a message first."), ("\u200b", "Write a message first."), ("\x00", "Write a message first."),
    ("ক" * 301, "Messages can be at most 300 characters."), ("fuck this", "isn’t allowed"), ("তুই হারামি", "isn’t allowed"),
])  # fmt: skip
def test_refused_texts(db, body, detail):
    resp = post(ANA, body)
    assert resp.status_code == 422 and detail in resp.json()["detail"] and db.tables["chat_messages"] == []


def test_exactly_300_characters_and_no_other_fields(db):
    assert post(ANA, f"  {'ক' * 300}  ").status_code == 201
    assert as_user(ANA).post(f"{URL}/rooms/1/messages", json={"body": "Hi", "user_id": BEN["id"]}).status_code == 422


def test_the_word_filter_is_the_one_for_comments():
    assert community.is_blocked is comments.is_blocked


def test_one_mute_works_in_both_places(db, monkeypatch):
    monkeypatch.setattr(comments_router, "post_limiter", RateLimiter(1000, 10))
    mute(db, ANA)
    chat = post(ANA)
    comment = as_user(ANA).post("/api/v1/comments/matches/7", json={"body": "Hi"})
    assert chat.status_code == comment.status_code == 403 and chat.json() == comment.json()
    assert "about 3 hours" in chat.json()["detail"] and db.tables["chat_messages"] == []
    assert read(ANA).json()["muted_until"] == db.tables["user_mutes"][0]["muted_until"]  # reading still works
    assert post(BEN).status_code == 201


def test_the_real_limits():
    assert [(x.limit, x.window_seconds) for x in (community_router.react_limiter, community_router.report_limiter)] == [(30, 60), (30, 60)]
    assert [(x.limit, x.window_seconds) for x in (community_router.pace_limiter, community_router.post_limiter)] == [(1, 3), (10, 60)]


def test_one_message_every_three_seconds_and_ten_a_minute(db, monkeypatch):
    clock = SimpleNamespace(now=1000.0)
    monkeypatch.setattr("app.core.rate_limit.time.monotonic", lambda: clock.now)
    monkeypatch.setattr(community_router, "pace_limiter", RateLimiter(1, 3))
    monkeypatch.setattr(community_router, "post_limiter", RateLimiter(10, 60))
    assert post(ANA, "fuck").status_code == 422  # doesn't count
    assert [post(ANA).status_code, post(ANA).status_code, post(BEN).status_code] == [201, 429, 201]
    for _ in range(9):
        clock.now += 3
        assert post(ANA).status_code == 201
    clock.now += 3
    assert post(ANA).json()["detail"].startswith("You can send 10 messages a minute")
    clock.now += 31
    assert post(ANA).status_code == 201


def test_joining_and_leaving_has_a_limit(db, monkeypatch):
    monkeypatch.setattr(community_router, "member_limiter", RateLimiter(3, 600))
    assert [join(ANA).status_code, leave(ANA).status_code, join(ANA).status_code, leave(ANA).status_code, join(ANA).status_code] == [200, 204, 200, 429, 429]


def test_you_can_delete_only_your_own_message(db, realtime):
    mine, his = post(ANA, "Mine").json()["id"], post(BEN, "His").json()["id"]
    community_live.flush()
    for wrong in (his, 999):
        resp = as_user(ANA).delete(f"{URL}/messages/{wrong}")
        assert (resp.status_code, resp.json()["detail"]) == (404, "That message wasn't found among yours.")
    assert as_user(ANA).delete(f"{URL}/messages/{mine}").status_code == 204
    assert bodies(BEN) == ["His"]
    community_live.flush()
    assert realtime.sent[-1]["payload"] == {"messages": [], "removed": [mine], "restored": [], "reactions": {}}


# -- unread messages -----------------------------------------------------------------------------------
def seen(user, message_id, room=BARCA):
    resp = as_user(user).put(f"{URL}/rooms/{room}/read", json={"message_id": message_id})
    assert resp.status_code == 204, resp.text


def unread(user):
    """The number for the button, and those in the list that aren't 0."""
    return as_user(user).get(f"{URL}/unread").json()["unread"], {i: r["unread"] for i, r in rooms(user).items() if r["unread"]}


def test_unread_messages(db):
    for user in (BEN, CAT):
        join(user)
    post(BEN, room=BARCA)
    assert unread(ANA) == (0, {})
    join(ANA)
    assert unread(ANA) == (0, {})  # joining starts at zero
    ids = [post(user, room=BARCA).json()["id"] for user in (BEN, ANA, CAT)]
    assert unread(ANA) == (2, {BARCA: 2})  # not her own
    seen(ANA, ids[0])
    assert unread(ANA) == (1, {BARCA: 1})
    assert unread(BEN) == (2, {BARCA: 2}) and unread(MO) == (0, {})
    for user in (BEN, MO, ADA):
        report(user, ids[2])
    assert unread(ANA) == (0, {}) and unread(MO) == (0, {})  # a hidden one
    last = post(CAT, room=BARCA).json()["id"]
    assert unread(ANA) == (1, {BARCA: 1})
    as_user(CAT).delete(f"{URL}/messages/{last}")
    assert unread(ANA) == (0, {})  # a deleted one
    for _ in range(12):
        post(BEN, room=BARCA)
    assert unread(ANA) == (10, {BARCA: 10})
    leave(ANA)
    assert unread(ANA) == (0, {})
    join(ANA)
    assert unread(ANA) == (0, {})


def test_the_buttons_number_is_general_their_club_rooms_and_opened_match_rooms(db):
    i = post(BEN).json()["id"]
    assert unread(ANA) == (0, {})  # she has never opened it
    seen(ANA, i, GENERAL)
    post(BEN)
    assert unread(ANA) == (1, {GENERAL: 1})  # in no club room yet
    join(ANA), join(BEN)
    post(BEN, room=BARCA), post(BEN, room=BARCA)
    assert unread(ANA) == (3, {GENERAL: 1, BARCA: 2})
    db.tables["chat_rooms"].append(room_row(50, "match"))
    db.tables["chat_reads"].append({"room_id": 50, "user_id": ANA["id"], "last_read_id": 0})
    db.tables["chat_messages"].append({"id": 99, "room_id": 50, "user_id": BEN["id"], "body": "Hi", "created_at": "x", "hidden_at": None})
    assert as_user(ANA).get(f"{URL}/unread").json() == {"unread": 4, "unread_room": None, "talking": []}  # a match room she has opened


def test_marking_as_read(db, monkeypatch):
    join(BEN)
    i = post(BEN, room=BARCA).json()["id"]
    for room in (BARCA, 999):  # one she isn't in, and none: the same answer, and nothing is kept
        seen(ANA, i, room)
    assert [r["user_id"] for r in db.tables["chat_reads"]] == [BEN["id"]]
    for body in ({}, {"message_id": -1}, {"message_id": 2**63}, {"message_id": 1, "user_id": BEN["id"]}):
        assert as_user(ANA).put(f"{URL}/rooms/{BARCA}/read", json=body).status_code == 422
    assert REAL_READ_LIMIT == (60, 60)
    monkeypatch.setattr(community_router, "read_limiter", RateLimiter(1, 60))
    seen(ANA, i)
    assert as_user(ANA).put(f"{URL}/rooms/{BARCA}/read", json={"message_id": i}).status_code == 429


# -- other people's messages: reactions, reports, fan cards ------------------------------------------
def answer(resp):
    return resp.status_code, resp.json()["detail"]


def one(user, message_id, room=GENERAL):
    return next(m for m in read(user, room).json()["messages"] if m["id"] == message_id)


def test_react_replace_and_take_it_back(db):
    i, j = post(ANA).json()["id"], post(ANA).json()["id"]
    react(BEN, j)
    assert react(BEN, i).json() == {"id": i, "reactions": {"ball": 1}}
    assert react(BEN, i).json()["reactions"] == {"ball": 1}
    assert react(BEN, i, "wow").json()["reactions"] == {"wow": 1}  # one per person and message: it replaces the first
    assert react(CAT, i, "fire").json()["reactions"] == {"wow": 1, "fire": 1}
    seen = {u["id"]: (one(u, i)["reactions"], one(u, i)["my_reactions"]) for u in (ANA, BEN, CAT)}
    both = {"wow": 1, "fire": 1}
    assert seen == {ANA["id"]: (both, []), BEN["id"]: (both, ["wow"]), CAT["id"]: (both, ["fire"])}
    assert react(BEN, i, "ball", "DELETE").json()["reactions"] == both  # not the one they gave
    assert react(BEN, i, "wow", "DELETE").json()["reactions"] == {"fire": 1}
    assert one(CAT, i)["my_reactions"] == ["fire"] and one(BEN, j)["my_reactions"] == ["ball"]
    assert [react(BEN, i, e).status_code for e in ("ball", "fire", "clap", "laugh", "wow")] == [200] * 5
    assert one(BEN, i)["reactions"] == {"fire": 1, "wow": 1}
    assert db.loop_calls == 0


def test_any_emoji_as_a_reaction(db, realtime):
    i = post(ANA).json()["id"]
    assert react(BEN, i, quote("🎉")).json() == {"id": i, "reactions": {"🎉": 1}}
    assert react(CAT, i, quote("🇧🇩")).json()["reactions"] == {"🎉": 1, "🇧🇩": 1}
    assert react(BEN, i, quote("👍🏽")).json()["reactions"] == {"👍🏽": 1, "🇧🇩": 1}  # still one per person
    assert react(MO, i, quote("#️⃣")).json()["reactions"] == {"👍🏽": 1, "🇧🇩": 1, "#️⃣": 1}
    assert one(BEN, i)["my_reactions"] == ["👍🏽"]
    community_live.flush()
    assert realtime.sent[-1]["payload"]["reactions"] == {str(i): {"👍🏽": 1, "🇧🇩": 1, "#️⃣": 1}}
    assert react(MO, i, quote("#️⃣"), "DELETE").json()["reactions"] == {"👍🏽": 1, "🇧🇩": 1}
    # The five quick ones have one name each, however they arrive.
    assert react(CAT, i, quote("🔥")).json()["reactions"] == {"👍🏽": 1, "fire": 1} and one(CAT, i)["my_reactions"] == ["fire"]
    assert react(MO, i, "fire").json()["reactions"]["fire"] == 2
    assert react(MO, i, quote("🔥"), "DELETE").json()["reactions"] == {"👍🏽": 1, "fire": 1}


def test_only_emoji_from_the_list(db, monkeypatch):
    i = post(ANA).json()["id"]
    refused = (422, "That emoji can’t be used as a reaction.")
    monkeypatch.setattr(community_router, "react_limiter", RateLimiter(1, 60))
    assert [answer(react(BEN, i, quote(e))) for e in ("heart", "<b>", "🎉🎉", "🖕", "🖕🏿", "🐒")] == [refused] * 6
    assert react(BEN, i, quote("🎉" * 17)).status_code == 422
    assert db.tables["chat_reactions"] == []
    # One that was given before it was left out can still be taken back.
    db.tables["chat_reactions"].append({"message_id": i, "user_id": BEN["id"], "emoji": "🖕"})
    assert react(BEN, i, quote("🖕"), "DELETE").json()["reactions"] == {}


def test_the_page_gets_what_is_left_out(db):
    assert as_user(ANA).get(URL).json()["left_out"] == emoji.LEFT_OUT
    assert "left_out" not in as_user(ANA).get(URL, params={"search": "barca"}).json()


def test_not_on_your_own_message_nor_on_one_that_isnt_there(db):
    i = post(ANA).json()["id"]
    assert answer(react(ANA, i)) == (409, "You can only react to other people’s messages.")
    assert answer(report(ANA, i)) == (409, "You can only report other people’s messages.")
    for call in (react, report, card):
        assert answer(call(BEN, 999)) == (404, "That message is no longer there.")
    assert db.tables["chat_reactions"] == [] == db.tables["chat_reports"]


def test_a_message_deleted_at_that_moment(db, monkeypatch):
    i = post(ANA).json()["id"]
    found = community._find

    def then_deleted(user, message_id):
        result = found(user, message_id)
        db.tables["chat_messages"].clear()
        return result

    monkeypatch.setattr(community, "_find", then_deleted)
    assert react(BEN, i).status_code == 404


def test_where_you_can_react(db):
    """As for writing: only in rooms you are in, and not while they are read-only. Taking back and reporting always work."""
    join(BEN)
    join(CAT)
    i = post(BEN, room=BARCA).json()["id"]
    for user in (ANA, MO, ADA):
        assert answer(react(user, i)) == (409, "Join this room to react in it.")
    assert react(CAT, i).status_code == 200
    db.tables["chat_rooms"][1]["state"] = "read_only"
    assert answer(react(CAT, i, "fire")) == (409, "This room is read-only right now.")
    assert react(CAT, i, method="DELETE").json()["reactions"] == {}
    assert report(ANA, i).status_code == 204 and card(ANA, i).status_code == 200
    db.tables["chat_rooms"][1]["state"] = "closed"
    for resp in (react(CAT, i), react(CAT, i, method="DELETE"), report(CAT, i), card(CAT, i)):
        assert answer(resp) == (409, "This room is closed.")


def test_a_muted_person_cant_react_but_can_take_back_and_report(db):
    i = post(ANA).json()["id"]
    react(BEN, i)
    mute(db, BEN)
    assert answer(react(BEN, i, "fire")) == (403, "A moderator has paused your commenting. You can post again in about 3 hours.")
    assert react(BEN, i, method="DELETE").json()["reactions"] == {} and report(BEN, i).status_code == 204


def test_reacting_and_reporting_have_limits(db, monkeypatch):
    i = post(ANA).json()["id"]
    monkeypatch.setattr(community_router, "react_limiter", RateLimiter(2, 60))
    monkeypatch.setattr(community_router, "report_limiter", RateLimiter(1, 60))
    assert [react(BEN, i).status_code, react(BEN, i, method="DELETE").status_code] == [200, 200]
    assert answer(react(BEN, i)) == (429, "Too many reactions at once. Try again in a minute.") and react(CAT, i).status_code == 200
    assert report(BEN, i).status_code == 204
    assert answer(report(BEN, i)) == (429, "Too many reports at once. Try again in a minute.")


def test_reactions_are_sent_live_with_the_messages_as_numbers(db, realtime):
    i, j = post(ANA).json()["id"], post(BEN).json()["id"]
    community_live.flush()
    realtime.sent.clear()
    react(BEN, i)
    react(CAT, i)
    react(CAT, i, "wow")
    react(CAT, j, "clap")
    react(CAT, j, "clap", "DELETE")
    new = post(ANA, "New").json()["id"]
    community_live.flush()
    (sent,) = realtime.sent
    assert [m["id"] for m in sent["payload"]["messages"]] == [new] and sent["payload"]["removed"] == []
    assert sent["payload"]["reactions"] == {str(i): {"ball": 1, "wow": 1}, str(j): {}}


def test_reactions_to_a_message_that_goes_arent_sent(db, realtime):
    i = post(ANA).json()["id"]
    react(BEN, i)
    as_user(ANA).delete(f"{URL}/messages/{i}")
    community_live.flush()
    assert realtime.sent[-1]["payload"] == {"messages": [], "removed": [i], "restored": [], "reactions": {}}


def test_more_reactions_than_one_answer_holds(db):
    db.tables["chat_reactions"] = [{"message_id": m, "user_id": f"{u:05}", "emoji": "ball"} for m in (1, 2) for u in range(1200)]
    assert community_live.reaction_counts([1, 2, 3]) == {1: {"ball": 1200}, 2: {"ball": 1200}, 3: {}}


def test_the_third_report_hides_a_message_from_everyone_but_its_author_and_moderators(db, realtime):
    i = post(ANA, "Bad").json()["id"]
    community_live.flush()
    for user in (BEN, BEN, BEN, CAT):  # one report per person counts
        assert report(user, i).status_code == 204
    community_live.flush()
    assert bodies(BEN) == ["Bad"] and len(realtime.sent) == 1 and one(MO, i)["hidden_reports"] is None
    before = one(ANA, i)
    assert report(ADA, i).status_code == 204
    community_live.flush()
    assert realtime.sent[-1]["payload"] == {"messages": [], "removed": [i], "restored": [], "reactions": {}}
    assert bodies(BEN) == [] == bodies(CAT)
    assert one(ANA, i) == before  # its author isn't told
    assert one(MO, i)["hidden_reports"] == 3 == one(ADA, i)["hidden_reports"]
    for call in (react, report, card):
        assert answer(call(BEN, i)) == (404, "That message is no longer there.")
    assert report(MO, i).status_code == 204 and one(MO, i)["hidden_reports"] == 4 and card(MO, i).status_code == 200
    community_live.flush()
    assert len(realtime.sent) == 2  # it is gone already


def test_a_moderator_isnt_told_that_their_own_message_is_hidden(db):
    i = post(MO).json()["id"]
    for user in (ANA, BEN, CAT):
        report(user, i)
    assert one(MO, i)["hidden_reports"] is None and one(ADA, i)["hidden_reports"] == 3


def test_the_fan_card_of_a_messages_author(db):
    i = post(ANA).json()["id"]
    seen = card(BEN, i).json()
    assert (seen["name"], seen["is_you"], seen["club_id"], seen["member_since"]) == ("Ana", False, 81, "2026-03") and "moderation" not in seen
    public_id = db.tables["profiles"][0]["public_id"]  # they had no row yet
    assert card(MO, i).json()["moderation"] == {"public_id": public_id, "hidden": False}
    assert card(ANA, i).json()["is_you"] is True
    # Off the leaderboard, or under another name there: as from a comment, it opens and has no league numbers.
    db.tables["profiles"][0] |= {"show_on_leaderboard": False}
    assert card(BEN, i).json()["league"] is None
    db.tables["profiles"][0] |= {"show_on_leaderboard": True, "leaderboard_name": "Someone"}
    assert "Someone" not in card(BEN, i).text and card(BEN, i).json()["league"] is None
    hide(db, ANA)
    assert card(BEN, i).json() == {"is_you": False, "name": "Fan 1111", "avatar_url": None, "club_id": 81}
    assert card(MO, i).json()["moderation"]["hidden"] is True


def test_the_apps_own_message_has_no_fan_card(db):
    db.tables["chat_messages"].append({"id": 50, "room_id": GENERAL, "user_id": None, "body": None, "created_at": "x", "hidden_at": None})
    assert answer(card(BEN, 50)) == (404, "That message is no longer there.")
    assert react(BEN, 50).status_code == 409


# -- names, photos, and what is never in an answer ---------------------------------------------------
def test_a_hidden_profile_is_neutral_in_the_list_and_live_also_on_old_messages(db, realtime):
    post(ANA, "Before")
    community_live.flush()
    hide(db, ANA)
    answer = post(ANA, "After").json()
    community_live.flush()
    neutral = {"author_name": "Fan 1111", "author_avatar": None, "author_club_id": 81}
    for message in (answer, realtime.sent[-1]["payload"]["messages"][0], *read(BEN).json()["messages"], *read(ANA).json()["messages"]):
        assert {k: message[k] for k in neutral} == neutral
    assert "Ana" not in realtime.sent[-1]["payload"]["messages"][0].values() and len(read(BEN).json()["messages"]) == 2
    db.tables["hidden_profiles"].clear()
    assert [m["author_name"] for m in read(BEN).json()["messages"]] == ["Ana", "Ana"]


@pytest.mark.parametrize("name", ["Fuck You", "FIFA-IQ model", "", None, 5])
def test_a_refused_or_missing_name_is_neutral(db, realtime, name):
    fan = {**ANA, "user_metadata": {**ANA["user_metadata"], "full_name": name}}
    db.users[ANA["id"]] = fan
    assert post(fan).json()["author_name"] == "Fan 1111" == read(BEN).json()["messages"][0]["author_name"]
    community_live.flush()
    assert realtime.sent[0]["payload"]["messages"][0]["author_name"] == "Fan 1111"


def test_a_photo_link_with_the_user_id_is_left_out(db, realtime):
    upload = f"{PROJECT}/storage/v1/object/public/avatars/{ANA['id']}/avatar.webp"
    fan = {**ANA, "user_metadata": {**ANA["user_metadata"], "custom_avatar_url": upload}}
    db.users[ANA["id"]] = fan
    assert post(fan).json()["author_avatar"] is None is read(BEN).json()["messages"][0]["author_avatar"]
    copied = {**fan, "app_metadata": {**fan["app_metadata"], "photo": {"file": "shown/abc.webp", "from": upload}}}
    db.users[ANA["id"]] = copied
    assert post(copied).json()["author_avatar"] == f"{PROJECT}/storage/v1/object/public/avatars/shown/abc.webp" == read(BEN).json()["messages"][0]["author_avatar"]


@pytest.mark.parametrize("hidden", [False, True])
def test_no_email_or_user_id_in_any_answer_or_live_message(db, realtime, hidden):
    """Everybody does everything, and every byte that leaves the backend is searched."""
    out = []
    upload = f"{PROJECT}/storage/v1/object/public/avatars/{BEN['id']}/avatar.webp"  # not copied yet
    db.users[BEN["id"]] = {**BEN, "user_metadata": {**BEN["user_metadata"], "custom_avatar_url": upload}}
    everyone = list(db.users.values())
    if hidden:
        hide(db, ANA)
        hide(db, BEN)
    for user in everyone:
        client = as_user(user)
        out += [client.post(f"{URL}/clubs/57"), join(user), join(user, BAYERN), post(user), post(user, "In here", BARCA), post(user, "", BARCA)]
    community_live.flush()
    mute(db, CAT)
    for user in everyone:
        out += [as_user(user).get(URL), as_user(user).get(URL, params={"search": "fc"}), post(user, room=999)]
        out += [read(user, r) for r in (GENERAL, BARCA, CLOSED, 999)]
        out += [call(user, m["id"]) for m in db.tables["chat_messages"][:8] for call in (react, card, report)]
        out += [read(user, r) for r in (GENERAL, BARCA)]
        out += [as_user(user).get(f"{URL}/{path}?talking=true") for path in ("unread", "invitation")]
        community_live.flush()
        out += [as_user(user).delete(f"{URL}/messages/{i}") for i in (1, 999)] + [leave(user, BAYERN)]
    out += [as_user(ADA).put(SETTING, json={"visible_to": s}) for s in ("admins", "everyone")]
    out += [as_user(ANA).delete(f"/api/v1/admin/users/{MO['id']}/moderator"), as_user(ADA).delete(f"/api/v1/admin/users/{MO['id']}/moderator")]
    community.delete_person(BEN["id"])
    community_live.flush()

    texts = [r.text + str(r.headers) for r in out] + [r.content.decode() for r in realtime.requests]
    assert {m["event"] for m in realtime.sent} == {"update", "moved"} and sum("In here" in t for t in texts) > 10
    for text in texts:
        assert "@" not in text and "user_id" not in text and "email" not in text, text
        assert not any(u in text for u in PEOPLE), text
        assert "Typed by the user" not in text
    # An id would also be a uuid: the only ones are channel names.
    # And the public ids that moderators get with a fan card, to hide the profile.
    public_ids = {p["public_id"] for p in db.tables["profiles"]}
    assert not any(i in r.content.decode() for r in realtime.requests for i in public_ids)
    uuids = set(re.findall(r"[0-9a-f]{8}-[0-9a-f-]{27}", " ".join(texts))) - public_ids
    named = set(re.findall(r"room:([0-9a-f-]{36})", " ".join(texts)))
    assert uuids == named


# -- online ----------------------------------------------------------------------------------
@pytest.fixture
def clock(db, monkeypatch):
    clock = SimpleNamespace(now=1000.0)
    monkeypatch.setattr(community_online, "time", SimpleNamespace(monotonic=lambda: clock.now))
    monkeypatch.setattr(community_online, "_started", 0.0)
    return clock


def test_asking_for_the_rooms_counts_you_as_online_for_two_minutes(db, clock):
    join(ANA)
    join(BEN)
    assert rooms(ANA)[GENERAL]["online"] == 1
    assert rooms(ANA)[GENERAL]["online"] == 1  # twice, or two tabs: one person
    rooms(BEN, search="x")
    seen = rooms(CAT)
    assert (seen[GENERAL]["online"], seen[BARCA]["online"]) == (3, 2)
    clock.now += 119
    assert rooms(CAT)[GENERAL]["online"] == 3
    clock.now += 1
    seen = rooms(CAT)
    assert (seen[GENERAL]["online"], seen[BARCA]["online"]) == (1, 0) and set(community_online._seen) == {CAT["id"]}


def test_after_a_start_the_number_isnt_known_yet(db, clock):
    clock.now = 59.0
    assert {r["online"] for r in rooms(ANA).values()} == {None}
    clock.now = 60.0
    assert rooms(ANA)[GENERAL]["online"] == 1


def test_people_who_may_not_see_it_arent_counted(db, clock):
    set_stage(db, "admins")
    as_user(ANA).get(URL)
    assert rooms(ADA)[GENERAL]["online"] == 1


# -- live messages ---------------------------------------------------------------------------
def test_a_live_message(db, realtime):
    answer = post(ANA).json()
    assert realtime.sent == []  # not while the person waits
    community_live.flush()
    for own in ("is_mine", "my_reactions", "hidden_reports", "author_mute"):  # it is the same one for everybody
        del answer[own]
    assert realtime.sent == [{"topic": channel(db, GENERAL), "event": "update", "payload": {"messages": [answer], "removed": [], "restored": [], "reactions": {}}, "private": True}]
    (request,) = realtime.requests
    assert str(request.url) == f"{PROJECT}/realtime/v1/api/broadcast" and request.headers["apikey"] == "service-key"


def test_the_log_says_what_was_sent_live_but_not_the_words(db, realtime, caplog):
    caplog.set_level("INFO", "app.services.community_live")
    post(ANA, "Private words")
    community_live.flush()
    (line,) = [r.message for r in caplog.records if r.name == "app.services.community_live"]
    assert line == "Community: sent live to 1 room(s): update. Realtime answered 202"
    assert channel(db, GENERAL) not in line and "Private" not in line


def test_messages_are_sent_together_one_broadcast_per_room(db, realtime):
    join(BEN)
    first = [post(u, b, r).json()["id"] for u, b, r in ((ANA, "1", GENERAL), (BEN, "2", BARCA), (BEN, "3", GENERAL))]
    community_live.flush()
    assert len(realtime.requests) == 1
    assert {m["topic"]: [x["id"] for x in m["payload"]["messages"]] for m in realtime.sent} == {channel(db, GENERAL): [first[0], first[2]], channel(db, BARCA): [first[1]]}
    community_live._waiting.clear()
    for i in range(120):
        community_live.add(GENERAL, {"id": i})
    community_live.remove(GENERAL, 999)
    realtime.sent.clear()
    community_live.flush()
    assert [(len(m["payload"]["messages"]), m["payload"]["removed"]) for m in realtime.sent] == [(50, [999]), (50, []), (20, [])]


def test_a_message_deleted_before_it_was_sent_is_never_sent(db, realtime):
    i = post(ANA, "Oops").json()["id"]
    as_user(ANA).delete(f"{URL}/messages/{i}")
    community_live.flush()
    assert [m["payload"] for m in realtime.sent] == [{"messages": [], "removed": [i], "restored": [], "reactions": {}}] and "Oops" not in str([r.content for r in realtime.requests])


def test_after_a_move_messages_go_only_to_the_new_channel(db, realtime):
    join(ANA)
    join(BEN)
    old = channel(db, BARCA)
    post(BEN, "Secret", BARCA)
    leave(ANA)
    community_live.flush()
    assert [(m["topic"], m["event"]) for m in realtime.sent] == [(old, "moved"), (channel(db, BARCA), "update")]


def test_nothing_is_sent_while_a_room_moves(db, realtime):
    """Or the person who left could still get it: the sender had read the old channel."""
    join(ANA)
    post(BEN, "Hi")
    during = []

    def act():
        thread = threading.Thread(target=community_live.flush)
        thread.start()
        thread.join(0.2)
        during.append((thread.is_alive(), len(realtime.requests)))
        return thread

    community_live.moving(act).join()
    assert during == [(True, 0)] and len(realtime.sent) == 1


@pytest.mark.parametrize("answer", [401, 403, 429, 500, httpx.ConnectError("down"), httpx.ReadTimeout("slow")])
def test_without_realtime_everything_still_works(db, realtime, caplog, answer):
    realtime.answer = answer
    join(ANA)
    join(BEN)
    last = rooms(BEN)[GENERAL]["last_message_id"]
    sent = post(ANA, "Still here")
    assert sent.status_code == 201
    community_live.flush()
    assert "live messages" in caplog.text and "Still here" not in caplog.text and "service-key" not in caplog.text
    assert last is None and rooms(BEN)[GENERAL]["last_message_id"] == sent.json()["id"]  # the check once a minute
    assert bodies(BEN) == ["Still here"]
    assert leave(ANA).status_code == 204 and as_user(ADA).put(SETTING, json={"visible_to": "moderators"}).status_code == 200
    assert as_user(ADA).delete(f"/api/v1/admin/users/{MO['id']}/moderator").status_code == 200


def test_if_the_database_is_down_the_sender_goes_on(db, realtime):
    post(ANA)
    db.fail = "database down"
    assert community_live.flush() == community_live.UNKNOWN_PAUSE
    db.fail = None
    post(ANA)
    community_live.flush()
    assert len(realtime.sent) == 1


def test_it_sends_more_slowly_with_more_people(db, clock):
    def pause(people, *rooms_with_messages):
        community_online._seen.clear()
        for i in range(people):
            community_online.seen(str(i), {BARCA} if i < 10 else set())
        for room in rooms_with_messages:
            community_live.add(room, {"id": 1})
        return community_live.flush()

    assert [pause(n, GENERAL) for n in (0, 30, 50, 100, 200)] == [1, 1, 1, 2, 4]
    assert pause(200, BARCA) == 1 and pause(100, GENERAL, BARCA) == 2.2
    clock.now = 10.0
    assert pause(1, GENERAL) == 4  # not known yet


def test_the_loop_sends_what_waits_and_then_pauses(db, realtime, monkeypatch):
    post(ANA)
    pauses = []

    async def sleep(seconds):
        pauses.append(seconds)
        if len(pauses) == 3:
            raise asyncio.CancelledError

    monkeypatch.setattr(community_live.asyncio, "sleep", sleep)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(community_live.sender_loop())
    assert pauses == [1.0, 0.2, 0.2] and len(realtime.sent) == 1 and db.loop_calls == 0


@pytest.mark.parametrize("loop_name", ["sender_loop", "cleanup_loop"])
def test_the_loops_run_while_the_app_does(monkeypatch, loop_name):
    running = []

    async def loop():
        running.append(True)
        await asyncio.Event().wait()

    monkeypatch.setattr(f"app.main.{loop_name}", loop)
    with TestClient(app) as client:
        assert client.get("/health").status_code == 200
    assert running == [True]


def test_the_api_docs_list_the_refusals():
    paths = app.openapi()["paths"]
    messages, membership = f"{URL}/rooms/{{room_id}}/messages", f"{URL}/rooms/{{room_id}}/membership"
    assert {"403", "404", "409", "422", "429"} <= set(paths[messages]["post"]["responses"])
    assert {"404", "409", "429"} <= set(paths[membership]["put"]["responses"])
    reaction, reporting = paths[f"{URL}/messages/{{message_id}}/reactions/{{emoji}}"], paths[f"{URL}/messages/{{message_id}}/report"]
    assert {"403", "404", "409", "429"} <= set(reaction["put"]["responses"]) and {"404", "409", "429"} <= set(reporting["post"]["responses"])
