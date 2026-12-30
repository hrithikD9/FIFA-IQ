"""A pretend Supabase on this computer: a real HTTP server in front of FakeSupabase, for the app's real client. It counts each byte that it gets, by
table or function, and the connections. It knows the parts of PostgREST that the app uses."""

from __future__ import annotations

import json
import re
import threading
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable
from urllib.parse import parse_qsl, urlsplit

from app.database import init_supabase_client
from tests.fake_supabase import FakeSupabase

COMPARE: dict[str, Callable[[Any, Any], bool]] = {
    "eq": lambda a, b: a == b, "neq": lambda a, b: a != b, "gt": lambda a, b: a > b, "gte": lambda a, b: a >= b, "lt": lambda a, b: a < b, "lte": lambda a, b: a <= b,
}  # fmt: skip


def _like(value: Any, text: str) -> Any:
    """`text` from the address as the type that the column has."""
    return text == "true" if isinstance(value, bool) else type(value)(text) if isinstance(value, (int, float)) else text


def _filter(column: str, rule: str) -> Callable[[dict[str, Any]], bool]:
    column, _, name = column.partition("->>")
    wanted = not rule.startswith("not.")
    op, _, value = rule.removeprefix("not.").partition(".")
    several = [v.strip('"') for v in value.strip("()").split(",")] if op == "in" else []

    def fits(row: dict[str, Any]) -> bool:
        have = (row.get(column) or {}).get(name) if name else row.get(column)
        if op == "is":
            return have is None if value == "null" else have is (value == "true")
        if have is None:
            return False
        if op == "in":
            return str(have) in several
        if op in ("like", "ilike"):
            pattern = "".join({"%": ".*", "_": ".", "*": ".*"}.get(c, re.escape(c)) for c in value)
            return re.fullmatch(pattern, str(have), re.DOTALL | (re.I if op == "ilike" else 0)) is not None
        return COMPARE[op](have, _like(have, value))

    return lambda row: fits(row) == wanted


class _Counted:
    """What comes in on one connection."""

    def __init__(self, stream: Any) -> None:
        self._stream, self.read_bytes = stream, 0

    def __getattr__(self, name: str) -> Any:
        return getattr(self._stream, name)

    def read(self, *args: Any) -> bytes:
        data = self._stream.read(*args)
        self.read_bytes += len(data)
        return data

    def readline(self, *args: Any) -> bytes:
        data = self._stream.readline(*args)
        self.read_bytes += len(data)
        return data


class PretendSupabase:
    def __init__(self) -> None:
        self.db = FakeSupabase()
        self.got: Counter[str] = Counter()  # bytes by table or function
        self.requests: Counter[str] = Counter()  # by method and table or function
        self.connections = 0
        self.lock = threading.Lock()
        outer = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            disable_nagle_algorithm = True

            def setup(self) -> None:
                super().setup()
                self.rfile = _Counted(self.rfile)
                with outer.lock:
                    outer.connections += 1

            def log_message(self, *_: Any) -> None: ...

            def answer(self) -> None:
                body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
                url = urlsplit(self.path)
                what = url.path.removeprefix("/rest/v1/")
                with outer.lock:
                    outer.got[what] += self.rfile.read_bytes
                    outer.requests[f"{self.command} {what}"] += 1
                    self.rfile.read_bytes = 0
                    code, out, extra = outer.handle(self.command, what, parse_qsl(url.query), body, self.headers.get("Prefer", ""))
                self.send_response(code)
                for name, value in {**extra, "Content-Type": "application/json", "Content-Length": str(len(out))}.items():
                    self.send_header(name, value)
                self.end_headers()
                self.wfile.write(out)

            do_GET = do_POST = do_PATCH = do_DELETE = do_PUT = answer

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        threading.Thread(target=self.server.serve_forever, args=(0.05,), daemon=True).start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()

    def client(self, monkeypatch: Any) -> Any:
        """The app's real client, as in production."""
        monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "x" * 219)  # as long as a real one: it goes out twice with every request
        monkeypatch.setenv("SUPABASE_URL", f"http://127.0.0.1:{self.server.server_port}")
        return init_supabase_client()

    def handle(self, method: str, what: str, params: list[tuple[str, str]], body: bytes, prefer: str) -> tuple[int, bytes, dict[str, str]]:
        sent = json.loads(body) if body else {}
        if what.startswith("/"):  # /auth/v1/admin/users
            return 200, b'{"users": [], "aud": ""}', {}
        if what.startswith("rpc/"):
            function = self.db.functions.get(what[4:])
            if function is None:
                return 404, json.dumps({"message": f"no function {what[4:]}", "code": "PGRST202"}).encode(), {}
            return 200, json.dumps(function(self.db.tables, sent)).encode(), {}
        query, options = self.db.table(what), dict(params)
        for name, value in params:
            if name == "order":
                for part in value.split(","):
                    query.order(part.split(".")[0], ".desc" in part)
            elif name == "or":
                rules = [_filter(*rule.split(".", 1)) for rule in value.strip("()").split(",")]
                query.filters.append(lambda row, rules=rules: any(rule(row) for rule in rules))
            elif name not in ("select", "limit", "offset", "on_conflict", "columns"):
                query.filters.append(_filter(name, value))
        first = int(options.get("offset", 0))
        if "limit" in options:
            query.range(first, first + int(options["limit"]) - 1)
        if method == "POST" and "resolution=" in prefer:
            query.upsert(sent, options.get("on_conflict", "id"), "ignore-duplicates" in prefer)
        elif method == "POST":
            query.insert(sent)
        elif method == "PATCH":
            query.update(sent)
        elif method == "DELETE":
            query.delete()
        rows = query.execute().data
        extra = {"Content-Range": f"{f'0-{len(rows) - 1}' if rows else '*'}/{len(rows)}"} if "count=exact" in prefer else {}
        if "return=minimal" in prefer:
            return 204, b"", extra
        return 200, json.dumps(rows, default=str).encode(), extra
