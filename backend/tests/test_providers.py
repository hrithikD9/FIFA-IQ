import asyncio
import logging

import httpx
import pytest

from app.services.providers import (
    FootballDataProvider,
    ProviderForbidden,
    ProviderNotConfigured,
    ProviderNotFound,
    ProviderRateLimited,
    SlidingWindowLimiter,
    TheSportsDbProvider,
)


def provider(status_code, body=None, logs=None, key="secret"):
    def handler(request):
        assert request.headers["X-Auth-Token"] == key
        return httpx.Response(status_code, json=body or {})

    return FootballDataProvider(
        api_key=key,
        transport=httpx.MockTransport(handler),
        request_logger=(logs.append if logs is not None else None),
        limiter=SlidingWindowLimiter(limit=100),
    )


def test_success_returns_json_and_logs_without_key():
    logs = []
    data = asyncio.run(provider(200, {"x": 1}, logs).get("teams/81"))
    assert data == {"x": 1}
    assert logs[0]["ok"] is True and logs[0]["endpoint"] == "teams/81"
    assert "secret" not in str(logs)


@pytest.mark.parametrize(
    "code,exc",
    [(404, ProviderNotFound), (429, ProviderRateLimited), (403, ProviderForbidden), (500, Exception)],
)
def test_error_status_mapping(code, exc):
    with pytest.raises(exc):
        asyncio.run(provider(code).get("x"))


def test_missing_key_is_not_configured(monkeypatch):
    monkeypatch.delenv("FOOTBALL_DATA_API_KEY", raising=False)
    p = FootballDataProvider(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={})))
    with pytest.raises(ProviderNotConfigured):
        asyncio.run(p.get("x"))


def test_limiter_rejects_when_wait_too_long():
    limiter = SlidingWindowLimiter(limit=2, window=60, max_wait=0.1)

    async def main():
        await limiter.acquire()
        await limiter.acquire()
        await limiter.acquire()

    with pytest.raises(ProviderRateLimited):
        asyncio.run(main())


def test_thesportsdb_key_never_reaches_the_request_log(caplog):
    """httpx logs each request URL at INFO; TheSportsDB has its key in the URL path."""
    seen = []

    def handler(request):
        seen.append(str(request.url))
        return httpx.Response(200, json={"player": []})

    provider = TheSportsDbProvider(api_key="paid-key-9f3a", transport=httpx.MockTransport(handler))
    caplog.set_level("INFO", logger="httpx")
    asyncio.run(provider.get("searchplayers.php", {"p": "Pedri"}))
    assert "/json/paid-key-9f3a/" in seen[0]  # the request itself still carries the key
    logged = [r.getMessage() for r in caplog.records if r.name == "httpx"]
    assert logged and all("paid-key-9f3a" not in m for m in logged)
    assert any("thesportsdb.com/api/v1/json/***/searchplayers.php" in m for m in logged)


def test_other_request_logs_are_unchanged(caplog):
    caplog.set_level("INFO", logger="httpx")
    logging.getLogger("httpx").info('HTTP Request: %s %s "%s"', "GET", httpx.URL("https://api.football-data.org/v4/matches?x=1"), "200 OK")
    assert caplog.records[-1].getMessage() == 'HTTP Request: GET https://api.football-data.org/v4/matches?x=1 "200 OK"'
