"""The sign-in check of every request: 401 when Supabase refuses the token, 503 when it can't say (app/core/security.py)."""

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import httpx
import jwt
import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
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
def test_when_supabase_cant_say_nobody_gets_in_but_the_session_isnt_refused(ask, server, caplog, answer):  # noqa: F811
    resp = ask(answer)
    assert (resp.status_code, resp.json()) == (503, {"detail": TRY_AGAIN})
    assert security._user_cache == {} and security._checks == {}
    assert len(server.calls) == 2  # asked once more, whatever went wrong
    logged = [r.getMessage() for r in caplog.records if r.name == "app.core.security"]
    assert [m for m in logged if "failed" in m] == logged[-1:] and not any(TOKEN in m for m in logged)


@pytest.mark.parametrize("answer", [
    refusal(401), refusal(403), refusal(403, "session_not_found"), refusal(404, "user_not_found"), refusal(400, "validation_failed"),
    httpx.Response(403, text="Forbidden"),
], ids=lambda a: str(a.status_code))  # fmt: skip
def test_a_refused_token_still_gets_a_401(ask, server, answer):  # noqa: F811
    resp = ask(answer)
    assert (resp.status_code, resp.json()) == (401, {"detail": "Invalid authentication credentials"})
    assert security._user_cache == {} and security._checks == {} and len(server.calls) == 1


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


# -- requests that arrive together -----------------------------------------------------------
class Auth:
    """Supabase's sign-in service. Each question waits for `go`; `answers` are given in turn, the last one again and again."""

    def __init__(self, *answers):
        self.answers, self.asked, self.go = list(answers), [], threading.Event()
        self.auth = self

    def get_user(self, token):
        self.asked.append(token)
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        assert self.go.wait(5)
        if isinstance(answer, Exception):
            raise answer
        return answer(token)


class Person:
    def __init__(self, token):
        self.user = self
        self.name = token.split(".")[-1]

    def model_dump(self):
        return {"id": self.name, "app_metadata": {"role": self.name}}


@pytest.fixture
def together(monkeypatch):
    """together(auth, tokens, meanwhile): sign in with all tokens at once. `meanwhile` runs while Supabase is being asked."""
    monkeypatch.setattr(security, "_user_cache", {})
    monkeypatch.setattr(security.jwt, "decode", lambda *_, **__: {})

    def sign_in(token):
        try:
            return security.get_current_user(HTTPAuthorizationCredentials(scheme="Bearer", credentials=token))["id"]
        except HTTPException as exc:
            return exc.status_code

    def together(auth, tokens, meanwhile=lambda: None):
        monkeypatch.setattr(security, "supabase", auth)
        waiting = []
        monkeypatch.setattr(security.threading, "Event", lambda: Waited(waiting))
        with ThreadPoolExecutor(len(tokens)) as threads:
            answers = [threads.submit(sign_in, t) for t in tokens]
            until(lambda: len(set(auth.asked)) + len(waiting) >= len(tokens))
            meanwhile()
            auth.go.set()
            return [a.result(5) for a in answers]

    together.sign_in = sign_in
    return together


Event = threading.Event


class Waited(Event):
    """Says who waits for it."""

    def __init__(self, waiting):
        super().__init__()
        self.waiting = waiting

    def wait(self, timeout=None):
        self.waiting.append(self)
        return super().wait(timeout or 5)


def until(done):
    end = time.monotonic() + 5
    while not done():
        assert time.monotonic() < end
        time.sleep(0.002)


def test_requests_with_the_same_token_share_one_check(together):
    auth = Auth(Person)
    assert together(auth, ["a.ana"] * 13) == ["ana"] * 13
    assert auth.asked == ["a.ana"] and security._checks == {}
    assert together.sign_in("a.ana") == "ana" and len(auth.asked) == 1  # and it is remembered


def test_each_token_gets_its_own_answer(together):
    auth = Auth(Person)
    tokens = ["a.ana", "a.ben", "b.ben"] * 5
    assert together(auth, tokens) == [t.split(".")[-1] for t in tokens]
    assert sorted(auth.asked) == ["a.ana", "a.ben", "b.ben"]


def test_no_answer_is_tried_once_more_for_everyone(together):
    auth = Auth(httpx.ReadTimeout("slow"), Person)
    assert together(auth, ["a.ana"] * 5) == ["ana"] * 5
    assert auth.asked == ["a.ana"] * 2


@pytest.mark.parametrize("answers, status, asked", [([httpx.ReadTimeout("slow")], 503, 2), ([ValueError("bad token")], 401, 1), ([lambda _: SimpleNamespace(user=None)], 401, 1), ([httpx.ReadTimeout("slow"), ValueError("bad token")], 401, 2)])
def test_a_failed_check_is_the_same_for_everyone_and_not_remembered(together, answers, status, asked):
    auth = Auth(*answers)
    assert together(auth, ["a.ana"] * 5) == [status] * 5
    assert len(auth.asked) == asked and security._checks == {} and security._user_cache == {}
    auth.answers = [Person]
    assert together.sign_in("a.ana") == "ana"  # the next request asks again


def test_a_change_during_a_check_counts_from_the_next_request(together):
    """forget_user runs after a role is removed or an account deleted."""
    auth = Auth(Person, ValueError("deleted"))
    after = []

    def account_deleted():
        security.forget_user("ana")
        thread = threading.Thread(target=lambda: after.append(together.sign_in("a.ana")))
        thread.start()
        until(lambda: len(auth.asked) == 2)  # it doesn't join the check that is running
        after.append(thread)

    assert together(auth, ["a.ana"] * 3, account_deleted) == ["ana"] * 3  # they arrived before it
    after.pop(0).join(5)
    assert after == [401] and security._user_cache == {} and security._checks == {}
    assert together.sign_in("a.ana") == 401


def test_the_old_check_doesnt_end_the_new_one(together):
    """The first check ends after forget_user, while a newer one with the same token still runs."""
    old, new = security._Check(), security._Check()
    security._checks["key"] = new
    security.supabase, before = Auth(Person), security.supabase
    try:
        security.supabase.go.set()
        security._run(old, "key", "a.ana")
        assert old.user["id"] == "ana" and security._checks == {"key": new} and security._user_cache == {}
    finally:
        security.supabase = before
        security._checks.clear()
