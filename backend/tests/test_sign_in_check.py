"""The sign-in check of every request: 401 when Supabase refuses the token, 503 when it can't say (app/core/security.py)."""

import time

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient

from app.core import security
from app.main import app
from tests.test_retry_reads import DISCONNECTED, USER, server  # noqa: F401 (server is a fixture)

ROLE = "/api/v1/profile/role"
TOKEN = jwt.encode({"sub": USER["id"], "exp": time.time() + 3600}, "x" * 32)
TRY_AGAIN = "We couldn't check your sign-in right now. Please try again in a moment."


@pytest.fixture
def ask(server, monkeypatch):  # noqa: F811
    """A request to a page for signed-in users. `answer`: what Supabase says about the token, or the error on the way."""
    monkeypatch.setattr(security, "supabase", server.client)
    monkeypatch.setattr(security, "_user_cache", {})

    def handle(request):
        server.calls.append((request.method, request.url.path))
        if isinstance(server.answer, Exception):
            raise server.answer
        return server.answer

    server.handle = handle

    def ask(answer, token=TOKEN):
        server.answer, server.calls = answer, []
        return TestClient(app).get(ROLE, headers={"Authorization": f"Bearer {token}".encode()})

    return ask


def refusal(status, code="bad_jwt"):
    return httpx.Response(status, json={"code": code, "message": "no"}, headers={"x-supabase-api-version": "2024-01-01"})


@pytest.mark.parametrize("answer", [
    httpx.ConnectError("no route"), httpx.ConnectTimeout("slow"), httpx.ReadTimeout("slow"), httpx.PoolTimeout("slow"), DISCONNECTED,
    RuntimeError("Cannot send a request, as the client has been closed."),
    refusal(500, "unexpected_failure"), refusal(503), refusal(504), refusal(429, "over_request_rate_limit"),
    httpx.Response(500, text="<html>Internal error</html>"), httpx.Response(522, text="<html>Timed out</html>"), httpx.Response(429, text="slow down"),
], ids=lambda a: str(getattr(a, "status_code", type(a).__name__)))  # fmt: skip
def test_when_supabase_cant_say_nobody_gets_in_but_the_session_isnt_refused(ask, caplog, answer):
    resp = ask(answer)
    assert (resp.status_code, resp.json()) == (503, {"detail": TRY_AGAIN})
    assert security._user_cache == {}
    logged = [r.getMessage() for r in caplog.records if r.name == "app.core.security"]
    assert len(logged) == 1 and TOKEN not in logged[0]


@pytest.mark.parametrize("answer", [
    refusal(401), refusal(403), refusal(403, "session_not_found"), refusal(404, "user_not_found"), refusal(400, "validation_failed"),
    httpx.Response(403, text="Forbidden"),
], ids=lambda a: str(a.status_code))  # fmt: skip
def test_a_refused_token_still_gets_a_401(ask, answer):
    resp = ask(answer)
    assert (resp.status_code, resp.json()) == (401, {"detail": "Invalid authentication credentials"})
    assert security._user_cache == {}


def test_no_token_or_one_that_cant_be_sent_gets_a_401(ask, server):  # noqa: F811
    assert ask(httpx.ConnectError("no route"), token="").status_code == 401
    assert ask(httpx.ConnectError("no route"), token="ünreadable").status_code == 401
    assert server.calls == []


def test_an_outage_ends_with_the_next_good_answer(ask, server):  # noqa: F811
    assert ask(httpx.ReadTimeout("slow")).status_code == 503
    assert ask(httpx.Response(200, json=USER)).json() == {"role": "user", "can_moderate": False, "community": False}
    # Someone checked less than a minute ago isn't asked about again; anybody else is.
    assert ask(httpx.ReadTimeout("slow")).status_code == 200 and server.calls == []
    assert ask(httpx.ReadTimeout("slow"), token=f"{TOKEN}x").status_code == 503
