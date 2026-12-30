"""In-memory stand-in for the supabase-py query builder (the parts the app uses)."""

from __future__ import annotations

import asyncio
import json
import re
import uuid
from collections import Counter
from datetime import datetime, timedelta, timezone
from itertools import count
from types import SimpleNamespace
from typing import Any, Callable

from postgrest.exceptions import APIError

MAX_ROWS = 1000  # Supabase's default cap on rows returned by one API request


class FakeQuery:
    def __init__(self, db: "FakeSupabase", name: str) -> None:
        self.db, self.name = db, name
        self.filters: list[Any] = []
        self.op, self.payload, self.opts = "select", None, {}
        self.with_count = False
        self.order_by: list[tuple[str, bool]] = []
        self.limit_n: int | None = None
        self.window: tuple[int, int] | None = None

    # -- builders ----------------------------------------------------------
    def select(self, *_: Any, count: str | None = None) -> "FakeQuery":
        self.op, self.with_count = "select", count is not None
        return self

    def eq(self, col: str, val: Any) -> "FakeQuery":
        """`col` can be "<column>-><name>" with ->>, the text of something in a json column."""
        col, _, name = col.partition("->>")
        self.filters.append(lambda r: r.get(col) == val if not name else name in (r.get(col) or {}) and json.dumps(r[col][name]).strip('"') == val)
        return self

    def is_(self, col: str, val: str) -> "FakeQuery":
        assert val == "null"
        self.filters.append(lambda r: r.get(col) is None)
        return self

    @property
    def not_(self) -> SimpleNamespace:
        def is_(col: str, val: str) -> "FakeQuery":
            assert val == "null"
            self.filters.append(lambda r: r.get(col) is not None)
            return self

        return SimpleNamespace(is_=is_)

    def or_(self, filters: str) -> "FakeQuery":
        """Only "<column>.is.null" and "<column>.eq.<text>"."""
        parts = [f.split(".", 2) for f in filters.split(",")]
        assert all(op == "eq" or (op, val) == ("is", "null") for _, op, val in parts)
        self.filters.append(lambda r: any(r.get(col) is None if op == "is" else str(r.get(col)) == val for col, op, val in parts))
        return self

    def ilike(self, col: str, val: str) -> "FakeQuery":
        self.filters.append(lambda r: str(r.get(col) or "").lower() == val.lower())
        return self

    def like(self, col: str, pattern: str) -> "FakeQuery":
        regex = re.compile("".join({"%": ".*", "_": "."}.get(c, re.escape(c)) for c in pattern), re.DOTALL)
        self.filters.append(lambda r: regex.fullmatch(str(r.get(col) or "")) is not None)
        return self

    def in_(self, col: str, values: list[Any]) -> "FakeQuery":
        self.filters.append(lambda r: r.get(col) in values)
        return self

    def gte(self, col: str, val: Any) -> "FakeQuery":
        self.filters.append(lambda r: r.get(col) is not None and r.get(col) >= val)
        return self

    def lt(self, col: str, val: Any) -> "FakeQuery":
        self.filters.append(lambda r: r.get(col) is not None and r.get(col) < val)
        return self

    def order(self, col: str, desc: bool = False) -> "FakeQuery":
        self.order_by.append((col, desc))
        return self

    def limit(self, n: int) -> "FakeQuery":
        self.limit_n = n
        return self

    def range(self, start: int, end: int) -> "FakeQuery":
        self.window = (start, end)
        return self

    def upsert(self, rows: Any, on_conflict: str = "id", ignore_duplicates: bool = False) -> "FakeQuery":
        self.op, self.payload = "upsert", rows if isinstance(rows, list) else [rows]
        self.opts = {"keys": on_conflict.split(","), "ignore": ignore_duplicates}
        return self

    def insert(self, rows: Any) -> "FakeQuery":
        self.op, self.payload = "insert", rows if isinstance(rows, list) else [rows]
        return self

    def update(self, values: dict[str, Any], count: str | None = None, returning: str = "representation") -> "FakeQuery":
        self.op, self.payload, self.with_count, self.opts = "update", values, count is not None, {"returning": returning}
        return self

    def delete(self) -> "FakeQuery":
        self.op = "delete"
        return self

    # -- execution ---------------------------------------------------------
    def _match(self, row: dict[str, Any]) -> bool:
        return all(f(row) for f in self.filters)

    def _new(self, row: dict[str, Any]) -> dict[str, Any]:
        row = {**row}
        row.setdefault("id", next(self.db.ids))
        seq = row["id"] if isinstance(row["id"], int) else next(self.db.ids)  # profiles use uuid ids
        row.setdefault("created_at", f"2026-12-03T00:00:{seq:02d}+00:00")
        if self.name == "profiles":  # column defaults in supabase_profiles.sql
            row.setdefault("bio", None)
            row.setdefault("leaderboard_name", None)
            row.setdefault("show_on_leaderboard", True)
            row.setdefault("public_id", str(uuid.uuid4()))  # supabase_fan_card.sql
        if self.name == "notifications":
            row.setdefault("read_at", None)
            row.setdefault("dismissed_at", None)
        if self.name == "match_comments":  # column defaults in supabase_match_comments.sql and the later comment files
            row.setdefault("like_count", 0)
            row.setdefault("parent_id", None)
            row.setdefault("reply_to_id", None)
            row.setdefault("reply_count", 0)
            row.setdefault("edited_at", None)
            row.setdefault("hidden_at", None)
            row.setdefault("author_club_id", None)
        if self.name == "moderation_log":  # nullable columns in supabase_moderation_log.sql and supabase_community.sql
            for column in ("target_user_id", "comment_id", "external_match_id", "comment_text", "muted_until", "chat_message_id", "room_name"):
                row.setdefault(column, None)
        if self.name == "matches":  # column defaults in supabase_schema.sql
            row.setdefault("match_date", row["created_at"])
            row.setdefault("status", "scheduled")
        return row

    def execute(self) -> SimpleNamespace:
        self.db.note_thread()
        if self.db.fail:
            raise RuntimeError(self.db.fail)
        rows = self.db.tables.setdefault(self.name, [])
        if self.op == "select":
            found = [r for r in rows if self._match(r)]
            total = len(found)
            for col, desc in reversed(self.order_by):
                found.sort(key=lambda r: (r.get(col) is None, r.get(col) or 0), reverse=desc)  # nulls as in Postgres: last, first if desc
            if self.window:
                found = found[self.window[0] : self.window[1] + 1]
            if self.limit_n is not None:
                found = found[: self.limit_n]
            found = found[:MAX_ROWS]
            return SimpleNamespace(data=[dict(r) for r in found], count=total if self.with_count else None)
        if self.op == "delete":
            gone = [r for r in rows if self._match(r)]
            self.db.tables[self.name] = [r for r in rows if not self._match(r)]
            return SimpleNamespace(data=gone, count=None)
        if self.op == "update":
            hit = [r for r in rows if self._match(r)]
            for r in hit:
                r.update(self.payload)
            return SimpleNamespace(data=[] if self.opts["returning"] == "minimal" else hit, count=len(hit) if self.with_count else None)
        if self.op == "insert":
            out = [self._new(r) for r in self.payload]
            rows += out
            return SimpleNamespace(data=out, count=None)
        out = []
        keys = self.opts["keys"]
        for new in self.payload:
            key = tuple(new.get(k) for k in keys)
            existing = next((r for r in rows if tuple(r.get(k) for k in keys) == key), None)
            if existing is None:
                rows.append(self._new(new))
                out.append(rows[-1])
            elif not self.opts["ignore"]:
                existing.update(new)
                out.append(existing)
        return SimpleNamespace(data=out, count=None)


class FakeCall(FakeQuery):
    """A database function: rows can be sorted and paged, and are capped like a table's. One json value isn't."""

    def __init__(self, db: "FakeSupabase", call: Callable[[], Any]) -> None:
        super().__init__(db, "rpc")
        self.call = call

    def execute(self) -> SimpleNamespace:
        result = self.call()
        if not isinstance(result, list):
            self.db.note_thread()
            return SimpleNamespace(data=result, count=None)
        self.db.tables["rpc"] = result
        return super().execute()


class FakeSupabase:
    def __init__(self) -> None:
        self.tables: dict[str, list[dict[str, Any]]] = {}
        self.ids = count(1)
        self.fail: str | None = None
        self.loop_calls = 0  # queries run on an event-loop thread (they would block it)
        self.functions: dict[str, Callable[[dict[str, list[dict[str, Any]]], dict[str, Any]], Any]] = dict(SQL_FUNCTIONS)

    def rpc(self, name: str, params: dict[str, Any] | None = None) -> SimpleNamespace:
        def call() -> Any:
            if self.fail:
                raise RuntimeError(self.fail)
            if name not in self.functions:
                raise APIError({"message": f"function {name} does not exist", "code": "PGRST202", "details": None, "hint": None})
            return self.functions[name](self.tables, params or {})

        return FakeCall(self, call)

    def note_thread(self) -> None:
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return  # a worker thread: fine
        self.loop_calls += 1

    @property
    def db(self) -> dict[str, list[dict[str, Any]]]:
        return self.tables

    def table(self, name: str) -> FakeQuery:
        return FakeQuery(self, name)


# -- in-memory stand-ins for the SQL functions in backend/supabase_admin_stats.sql ----
def _ts(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _prediction_summary(tables: dict[str, list[dict[str, Any]]], params: dict[str, Any]) -> dict[str, Any]:
    rows, now = tables.get("predictions", []), datetime.now(timezone.utc)
    week = [r for r in rows if _ts(r["created_at"]) >= now - timedelta(days=7)]
    days = Counter(_ts(r["created_at"]).date() for r in rows)
    n = params.get("trend_days", 14)
    return {
        "total": len(rows),
        "last_7d": len(week),
        "predictors_7d": len({r["user_id"] for r in week if r.get("user_id")}),
        "daily": [{"date": d.isoformat(), "count": days.get(d, 0)} for d in (now.date() - timedelta(days=n - 1 - i) for i in range(n))],
    }


def _counts_by_user(tables: dict[str, list[dict[str, Any]]], params: dict[str, Any]) -> dict[str, int]:
    return dict(Counter(r["user_id"] for r in tables.get("predictions", []) if r.get("user_id")))


def _api_usage(tables: dict[str, list[dict[str, Any]]], params: dict[str, Any]) -> list[dict[str, Any]]:
    rows = [r for r in tables.get("api_request_logs", []) if r["created_at"] >= params["since"]]
    out = []
    for provider in sorted({r["provider"] for r in rows}):
        items = [r for r in rows if r["provider"] == provider]
        lat = [r["latency_ms"] for r in items if r.get("latency_ms") is not None and r.get("status_code") != 429]
        errors = [r["created_at"] for r in items if not r["ok"]]
        out.append({
            "provider": provider, "requests": len(items), "errors": len(errors),
            "rate_limited": sum(1 for r in items if r.get("status_code") == 429),
            "avg_latency_ms": sum(lat) // len(lat) if lat else None,
            "last_request_at": max(r["created_at"] for r in items), "last_error_at": max(errors) if errors else None,
        })  # fmt: skip
    return out


# -- stand-in for the SQL function in backend/supabase_league.sql ----
def _league_leaderboard(tables: dict[str, list[dict[str, Any]]], params: dict[str, Any]) -> list[dict[str, Any]]:
    def totals(rows: list[dict[str, Any]]) -> dict[str, int]:
        pts = [r.get("points") for r in rows]
        return {
            "points": sum(p or 0 for p in pts),
            "round_points": sum(r.get("points") or 0 for r in rows if r["kickoff"] >= params["round_start"]),
            "exact": sum(1 for p in pts if p == 3),
            "correct": sum(1 for p in pts if p is not None and p >= 1),
            "graded": sum(1 for r in rows if r.get("graded_at")),
            "picks": len(rows),
        }

    in_season = [r for r in tables.get("league_picks", []) if r["kickoff"] >= params["season_start"]]
    out = [
        {"user_id": uid, "is_model": False, **totals([r for r in in_season if r["user_id"] == uid])}
        for uid in sorted({r["user_id"] for r in in_season})
    ]
    model = [r for r in tables.get("league_model_picks", []) if r["kickoff"] >= params["season_start"]]
    if model:
        out.append({"user_id": None, "is_model": True, **totals(model)})
    return out


def _league_head_to_head(tables: dict[str, list[dict[str, Any]]], params: dict[str, Any]) -> list[dict[str, Any]]:
    model = {r["external_match_id"]: r for r in tables.get("league_model_picks", []) if r.get("graded_at")}
    mine = [
        r for r in tables.get("league_picks", [])
        if r["user_id"] == params["target_user"] and r["kickoff"] >= params["season_start"] and r.get("graded_at")
        and r["external_match_id"] in model
    ]  # fmt: skip
    return [{"matches": len(mine), "user_points": sum(r["points"] for r in mine),
             "model_points": sum(model[r["external_match_id"]]["points"] for r in mine)}]  # fmt: skip


SQL_FUNCTIONS: dict[str, Callable[[dict[str, list[dict[str, Any]]], dict[str, Any]], Any]] = {
    "admin_prediction_summary": _prediction_summary,
    "admin_prediction_counts_by_user": _counts_by_user,
    "admin_api_usage": _api_usage,
    "league_leaderboard": _league_leaderboard,
    "league_head_to_head": _league_head_to_head,
}
