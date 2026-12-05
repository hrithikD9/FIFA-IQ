"""In-memory stand-in for the supabase-py query builder (the parts the app uses)."""

from __future__ import annotations

import asyncio
from itertools import count
from types import SimpleNamespace
from typing import Any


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
        self.filters.append(lambda r: r.get(col) == val)
        return self

    def is_(self, col: str, val: str) -> "FakeQuery":
        assert val == "null"
        self.filters.append(lambda r: r.get(col) is None)
        return self

    def ilike(self, col: str, val: str) -> "FakeQuery":
        self.filters.append(lambda r: str(r.get(col) or "").lower() == val.lower())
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

    def update(self, values: dict[str, Any]) -> "FakeQuery":
        self.op, self.payload = "update", values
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
        row.setdefault("created_at", f"2026-12-03T00:00:{row['id']:02d}+00:00")
        if self.name == "notifications":
            row.setdefault("read_at", None)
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
                found.sort(key=lambda r: r.get(col) or 0, reverse=desc)
            if self.window:
                found = found[self.window[0] : self.window[1] + 1]
            if self.limit_n is not None:
                found = found[: self.limit_n]
            return SimpleNamespace(data=[dict(r) for r in found], count=total if self.with_count else None)
        if self.op == "delete":
            self.db.tables[self.name] = [r for r in rows if not self._match(r)]
            return SimpleNamespace(data=[], count=None)
        if self.op == "update":
            hit = [r for r in rows if self._match(r)]
            for r in hit:
                r.update(self.payload)
            return SimpleNamespace(data=hit, count=None)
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


class FakeSupabase:
    def __init__(self) -> None:
        self.tables: dict[str, list[dict[str, Any]]] = {}
        self.ids = count(1)
        self.fail: str | None = None
        self.loop_calls = 0  # queries run on an event-loop thread (they would block it)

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
