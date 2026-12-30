"""Reads are sent once more when the connection to Supabase drops; writes never are (app/core/retry_reads.py)."""

import re
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.retry_reads import READ_FUNCTIONS
from app.core.security import get_current_user
from app.database import CONNECTIONS, init_supabase_client
from app.main import app
from app.routers import notifications

BACKEND = Path(__file__).resolve().parents[1]
DISCONNECTED = httpx.RemoteProtocolError("Server disconnected")
TERMINATED = httpx.RemoteProtocolError("<ConnectionTerminated error_code:0, last_stream_id:199, additional_data:None>")
USER = {"id": "11111111-1111-1111-1111-111111111111", "aud": "authenticated", "app_metadata": {}, "user_metadata": {}, "created_at": "2026-12-25T10:00:00Z"}


@pytest.fixture
def server(monkeypatch):
    """The app's real Supabase client on a fake network. `errors` are raised first, one per request; `calls` has every request."""

    class Server:
        def __init__(self):
            self.errors, self.calls, self.answer = [], [], [{"id": 1}]

        def handle(self, request):
            self.calls.append((request.method, request.url.path))
            if self.errors:
                raise self.errors.pop(0)
            return httpx.Response(200, json=self.answer)

    server = Server()
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", lambda _, request: server.handle(request))
    server.client = init_supabase_client()
    return server


def retries(caplog):
    return [r.getMessage() for r in caplog.records if r.name == "app.core.retry_reads"]


@pytest.mark.parametrize(
    "error", [DISCONNECTED, TERMINATED, httpx.ReadError("Connection reset by peer"), httpx.LocalProtocolError("ConnectionState.CLOSED")]
)
def test_a_read_is_tried_once_more_and_logged(server, caplog, error):
    server.errors = [error]
    assert server.client.table("notifications").select("*").eq("user_id", "u-1").execute().data == [{"id": 1}]
    assert server.calls == [("GET", "/rest/v1/notifications")] * 2
    assert retries(caplog) == [f"Supabase connection dropped ({type(error).__name__}: {error}), trying once more: GET /rest/v1/notifications"]


def test_a_read_that_fails_twice_gives_up(server, caplog):
    server.errors = [DISCONNECTED, TERMINATED]
    with pytest.raises(httpx.RemoteProtocolError, match="ConnectionTerminated"):
        server.client.table("notifications").select("*").execute()
    assert len(server.calls) == 2 and len(retries(caplog)) == 1


@pytest.mark.parametrize(
    "write",
    [
        lambda db: db.table("notifications").insert({"title": "x"}),
        lambda db: db.table("notifications").upsert({"title": "x"}),
        lambda db: db.table("notifications").update({"title": "x"}).eq("id", 1),
        lambda db: db.table("notifications").delete().eq("id", 1),
        lambda db: db.rpc("legends_prune", {"p_keep": []}),
    ],
    ids=["insert", "upsert", "update", "delete", "function"],
)
def test_a_write_is_never_sent_again(server, caplog, write):
    server.errors = [DISCONNECTED]
    with pytest.raises(httpx.RemoteProtocolError):
        write(server.client).execute()
    assert len(server.calls) == 1 and retries(caplog) == []


def test_a_timeout_is_not_tried_again(server):
    server.errors = [httpx.ReadTimeout("slow")]
    with pytest.raises(httpx.ReadTimeout):
        server.client.table("notifications").select("*").execute()
    assert len(server.calls) == 1


def test_a_function_that_only_reads_is_tried_once_more(server):
    server.errors = [DISCONNECTED]
    server.client.rpc("league_leaderboard", {"season_start": "2026-08-01"}).execute()
    assert server.calls == [("POST", "/rest/v1/rpc/league_leaderboard")] * 2


def test_read_functions_are_all_the_app_uses_and_only_read():
    source = "".join(p.read_text() for p in (BACKEND / "app").rglob("*.py"))
    writes = {"chat_clean_up", "chat_mark_read", "chat_match_answer", "chat_match_create", "chat_match_delete", "chat_match_question", "chat_move_channels", "chat_post_mentioning", "chat_talking",
              "email_choose", "email_claim", "email_due", "email_link", "email_report",
              "match_alerts_over", "match_alerts_send", "match_watch_add", "match_watches_follow",
              "push_claim", "push_device_add", "push_report", "push_talking"}  # fmt: skip
    assert set(re.findall(r'(?:rpc\(|rpc, )"(\w+)"', source)) == READ_FUNCTIONS | writes and not writes & READ_FUNCTIONS
    sql = "".join(p.read_text() for p in BACKEND.glob("supabase_*.sql"))
    for name in READ_FUNCTIONS:
        heads = re.findall(rf"create or replace function public\.{name}\(.*?\bas \$", sql, re.S | re.I)
        assert heads and all(re.search(r"\bstable\b", head) for head in heads), name


def test_the_sign_in_check_is_tried_once_more_but_an_account_change_is_not(server):
    server.answer = USER
    server.errors = [DISCONNECTED]
    assert server.client.auth.get_user("header.payload.signature").user.id == USER["id"]
    assert server.calls == [("GET", "/auth/v1/user")] * 2

    server.calls, server.errors = [], [DISCONNECTED]
    with pytest.raises(Exception, match="Server disconnected"):
        server.client.auth.admin.update_user_by_id(USER["id"], {"user_metadata": {}})
    assert [method for method, _ in server.calls] == ["PUT"]


def test_every_client_uses_http_1_so_that_threads_dont_share_a_connection(server):
    """httpx's HTTP/2 connection isn't safe with threads (app/database.py). What the library sets up otherwise stays."""
    auth, database, storage = clients = [server.client.auth._http_client, server.client.postgrest.session, server.client.storage.session]
    for client in clients:
        pool = client._transport._pool
        assert (pool._http1, pool._http2, pool._max_connections, pool._keepalive_expiry) == (True, False, CONNECTIONS.max_connections, 30)
        assert not client._mounts and client.follow_redirects
    assert len({id(c._transport) for c in clients}) == 3  # slow queries don't hold up the sign-in checks
    assert [c.timeout.read for c in clients] == [5, 120, 20]
    assert database.headers["apikey"] == storage.headers["apikey"] == server.client.supabase_key and str(database.base_url).endswith("/rest/v1/")
    assert server.client.storage.from_("avatars")._client is storage


def test_the_notifications_page_survives_a_dropped_connection(server, monkeypatch):
    monkeypatch.setattr(notifications, "supabase", server.client)
    app.dependency_overrides[get_current_user] = lambda: USER
    server.answer, server.errors = [], [TERMINATED]
    try:
        assert TestClient(app).get("/api/v1/notifications").status_code == 200
    finally:
        app.dependency_overrides.clear()
