"""HTTP clients for external football data providers.

- football-data.org (primary): competitions, fixtures, results, standings,
  scorers, teams/squads, player profiles. Free tier: 10 requests/minute,
  delayed scores, no lineups/events/odds.
- TheSportsDB (enrichment): player photos and physical details. The public
  free key is used unless THESPORTSDB_API_KEY is set.
- Highlightly (match details): goal/card/substitution events and lineups for
  scorecards. Free plan: 100 requests/day, so calls are cached and budgeted.
- API-Football (live events): who scored, and red cards, for notifications.
  Free plan: 100 requests/day; only the live watcher asks, see live_events.py.

Every outbound request is recorded in ``api_request_logs`` for admin monitoring.
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import time
from collections import deque
from datetime import datetime, timezone
from typing import Any, Callable, Iterable

import httpx
from starlette.concurrency import run_in_threadpool

from app.core import outbound
from app.core.demo import demo_mode
from app.services.table_guard import TableGuard

logger = logging.getLogger(__name__)


class RedactSportsDbKey(logging.Filter):
    """httpx logs every request URL at INFO, and TheSportsDB puts its API key in the URL path
    (/api/v1/json/<key>/...): logged URLs show *** instead of the key."""

    _KEY = re.compile(r"(thesportsdb\.com/api/v\d+/json/)[^/\s\"']+")

    def filter(self, record: logging.LogRecord) -> bool:
        message = record.getMessage()
        redacted = self._KEY.sub(r"\1***", message)
        if redacted != message:
            record.msg, record.args = redacted, ()
        return True


logging.getLogger("httpx").addFilter(RedactSportsDbKey())


class ProviderError(Exception):
    """Base error for provider failures. ``status_code`` is the HTTP status to return."""

    status_code = 502
    public_message = "Football data provider is unavailable. Please try again shortly."


class ProviderNotConfigured(ProviderError):
    status_code = 503
    public_message = "Football data isn't available right now. Please try again later."


class ProviderRateLimited(ProviderError):
    status_code = 503
    public_message = "Football data rate limit reached. Please try again in a minute."


class ProviderNotFound(ProviderError):
    status_code = 404
    public_message = "Requested football data was not found."


class ProviderForbidden(ProviderError):
    status_code = 403
    public_message = "This data is not available."


class NotInDemoSnapshot(ProviderError):
    """Demo mode: the data isn't in the snapshot, and providers are never called."""

    status_code = 503
    public_message = "This data isn't in the demo snapshot."


class SlidingWindowLimiter:
    """Allow at most ``limit`` calls per ``window`` seconds.

    Waits up to ``max_wait`` seconds for a slot; beyond that raises
    ProviderRateLimited so the caller can serve stale cache instead of hanging.
    """

    def __init__(self, limit: int, window: float = 60.0, max_wait: float = 8.0) -> None:
        self.limit = limit
        self.window = window
        self.max_wait = max_wait
        self._calls: deque[float] = deque()
        self._lock = asyncio.Lock()

    async def acquire(self) -> None:
        async with self._lock:
            now = time.monotonic()
            while self._calls and now - self._calls[0] >= self.window:
                self._calls.popleft()
            if len(self._calls) >= self.limit:
                wait = self.window - (now - self._calls[0])
                if wait > self.max_wait:
                    raise ProviderRateLimited()
                await asyncio.sleep(wait)
                self._calls.popleft()
            self._calls.append(time.monotonic())


RequestLogger = Callable[[dict[str, Any]], None]


def supabase_request_logger(client: Any) -> RequestLogger:
    guard = TableGuard("api_request_logs", "backend/supabase_football_api.sql")

    def log(row: dict[str, Any]) -> None:
        if not guard.available:
            return
        try:
            client.table("api_request_logs").insert(row).execute()
        except Exception as exc:
            guard.failed(exc)

    return log


class BaseProvider:
    name = "provider"
    base_url = ""

    def __init__(
        self,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        request_logger: RequestLogger | None = None,
        limiter: SlidingWindowLimiter | None = None,
    ) -> None:
        self._transport = transport
        self._client: httpx.AsyncClient | None = None
        self._log = request_logger
        self._limiter = limiter

    def _headers(self) -> dict[str, str]:
        return {}

    def _url(self, path: str) -> str:
        return f"{self.base_url}/{path.lstrip('/')}"

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=15.0, transport=self._transport, event_hooks=outbound.async_hooks(self.name))
        return self._client

    def _on_response(self, resp: httpx.Response) -> None:
        """Hook for provider-specific response headers (e.g. quotas)."""

    def _problem(self, resp: httpx.Response) -> str | None:
        """What is wrong with the answer, for the request log. None if nothing is."""
        return None if resp.status_code == 200 else resp.text[:200]

    async def aclose(self) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    async def _record(self, endpoint: str, status_code: int | None, ok: bool, started: float, error: str | None) -> None:
        if self._log is None:
            return
        row = {
            "provider": self.name,
            "endpoint": endpoint[:300],
            "status_code": status_code,
            "ok": ok,
            "latency_ms": int((time.monotonic() - started) * 1000),
            "error": (error or None) and error[:500],
        }
        try:
            await run_in_threadpool(self._log, row)
        except Exception:  # logging must never break a request
            logger.debug("Request log write failed", exc_info=True)

    async def get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        if demo_mode():
            raise NotInDemoSnapshot()
        headers = self._headers()
        if self._limiter is not None:
            try:
                await self._limiter.acquire()
            except ProviderRateLimited:
                await self._record(path, 429, False, time.monotonic(), "local rate limit")
                raise

        started = time.monotonic()
        clean_params = {k: v for k, v in (params or {}).items() if v is not None}
        try:
            resp = await self._get_client().get(self._url(path), params=clean_params, headers=headers)
        except httpx.HTTPError as exc:
            await self._record(path, None, False, started, type(exc).__name__)
            raise ProviderError() from exc

        self._on_response(resp)
        problem = self._problem(resp)
        ok = problem is None
        await self._record(path, resp.status_code, ok, started, problem)

        if ok:
            try:
                return resp.json()
            except ValueError as exc:
                raise ProviderError() from exc
        if resp.status_code == 404:
            raise ProviderNotFound()
        if resp.status_code == 429:
            raise ProviderRateLimited()
        if resp.status_code in (401, 403):
            logger.warning("%s returned %s for %s", self.name, resp.status_code, path)
            raise ProviderForbidden()
        raise ProviderError()


class FootballDataProvider(BaseProvider):
    name = "football-data.org"
    base_url = "https://api.football-data.org/v4"

    def __init__(self, api_key: str | None = None, **kwargs: Any) -> None:
        kwargs.setdefault("limiter", SlidingWindowLimiter(limit=int(os.getenv("FOOTBALL_DATA_RATE_LIMIT", "9"))))
        super().__init__(**kwargs)
        self._api_key = api_key

    def _headers(self) -> dict[str, str]:
        key = self._api_key or os.getenv("FOOTBALL_DATA_API_KEY")
        if not key:
            raise ProviderNotConfigured()
        return {"X-Auth-Token": key}


class TheSportsDbProvider(BaseProvider):
    name = "thesportsdb"

    def __init__(self, api_key: str | None = None, **kwargs: Any) -> None:
        kwargs.setdefault("limiter", SlidingWindowLimiter(limit=25))
        super().__init__(**kwargs)
        self._api_key = api_key

    @property
    def base_url(self) -> str:  # type: ignore[override]
        key = self._api_key or os.getenv("THESPORTSDB_API_KEY") or "123"
        return f"https://www.thesportsdb.com/api/v1/json/{key}"


# Every Wikipedia request identifies the app with this, as Wikipedia's policy asks.
WIKIPEDIA_USER_AGENT = "FIFA-IQ/1.0 (https://github.com/hrithikD9/FIFA-IQ; student project)"

_wikipedia_http: tuple[asyncio.AbstractEventLoop, httpx.AsyncClient] | None = None


def wikipedia_http() -> httpx.AsyncClient:
    """One shared client (connection pool, TLS context) for the direct Wikipedia calls
    (player photos, history showcase), instead of a new one per call. Per event loop,
    so scripts that run several loops still work."""
    global _wikipedia_http
    loop = asyncio.get_running_loop()
    if _wikipedia_http is None or _wikipedia_http[0] is not loop or _wikipedia_http[1].is_closed:
        _wikipedia_http = (loop, httpx.AsyncClient(timeout=20.0, headers={"User-Agent": WIKIPEDIA_USER_AGENT}, event_hooks=outbound.async_hooks("wikipedia")))
    return _wikipedia_http[1]


async def close_wikipedia_http() -> None:
    global _wikipedia_http
    if _wikipedia_http is not None:
        await _wikipedia_http[1].aclose()
        _wikipedia_http = None


class WikipediaProvider(BaseProvider):
    """English Wikipedia's action API (no key). Used by "Ask about the club"; the
    player-photo and history code still call Wikipedia directly.

    min_interval (seconds, default 0) keeps a gap between requests; the
    pre-generation script sets it so a batch run never hits Wikipedia's 429.
    """

    name = "wikipedia"
    base_url = "https://en.wikipedia.org/w"
    user_agent = WIKIPEDIA_USER_AGENT
    min_interval = 0.0

    def __init__(self, **kwargs: Any) -> None:
        kwargs.setdefault("limiter", SlidingWindowLimiter(limit=30))
        super().__init__(**kwargs)
        self._last_request: float | None = None

    def _headers(self) -> dict[str, str]:
        return {"User-Agent": self.user_agent}

    async def get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        if self.min_interval and self._last_request is not None:
            wait = self._last_request + self.min_interval - time.monotonic()
            if wait > 0:
                await asyncio.sleep(wait)
        self._last_request = time.monotonic()
        return await super().get(path, params)

    async def query(self, params: dict[str, Any]) -> Any:
        return await self.get("api.php", {"action": "query", "format": "json", "formatversion": 2, **params})


class HighlightlyProvider(BaseProvider):
    """Highlightly football API: match events and lineups.

    The free plan allows 100 requests a day. The remaining quota is read from
    the response headers, and calls stop when only HIGHLIGHTLY_DAILY_RESERVE
    are left (default 5) until the next UTC day.
    """

    name = "highlightly"
    base_url = "https://soccer.highlightly.net"

    def __init__(self, api_key: str | None = None, **kwargs: Any) -> None:
        kwargs.setdefault("limiter", SlidingWindowLimiter(limit=20))
        super().__init__(**kwargs)
        self._api_key = api_key
        self.remaining: int | None = None
        self.daily_limit: int | None = None
        self._day = datetime.now(timezone.utc).date()

    def _key(self) -> str | None:
        key = self._api_key or os.getenv("HIGHLIGHTLY_API_KEY")
        return key.strip() if key else None

    @property
    def configured(self) -> bool:
        return bool(self._key())

    def _headers(self) -> dict[str, str]:
        key = self._key()
        if not key:
            raise ProviderNotConfigured()
        return {"x-rapidapi-key": key}

    def _on_response(self, resp: httpx.Response) -> None:
        try:
            if "x-ratelimit-requests-remaining" in resp.headers:
                self.remaining = int(resp.headers["x-ratelimit-requests-remaining"])
            if "x-ratelimit-requests-limit" in resp.headers:
                self.daily_limit = int(resp.headers["x-ratelimit-requests-limit"])
        except ValueError:
            pass

    async def get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        today = datetime.now(timezone.utc).date()
        if today != self._day:  # the daily quota has reset
            self._day, self.remaining = today, None
        reserve = int(os.getenv("HIGHLIGHTLY_DAILY_RESERVE", "5"))
        if self.remaining is not None and self.remaining <= reserve:
            await self._record(path, 429, False, time.monotonic(), "daily request budget reached")
            raise ProviderRateLimited()
        return await super().get(path, params)


class ApiFootballProvider(BaseProvider):
    """API-Football v3: all matches in play with their events, in one request.

    When to ask, and the budget of 100 requests a day, are up to live_events.py. An error can come with status 200, in `errors`. `problem`
    says in our own words what was wrong with the last answer: theirs are never logged or shown.
    """

    name = "api-football"
    base_url = "https://v3.football.api-sports.io"
    _PROBLEMS = {"requests": "No requests left today.", "ratelimit": "Too many requests in one minute.", "token": "The key isn’t accepted.", "access": "The key isn’t accepted."}

    def __init__(self, api_key: str | None = None, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self._api_key = api_key
        self.remaining: int | None = None  # as the last answer says, and None if it doesn't
        self.daily_limit: int | None = None
        self.problem: str | None = None

    def _key(self) -> str | None:
        key = self._api_key or os.getenv("API_FOOTBALL_KEY")
        return key.strip() if key else None

    @property
    def configured(self) -> bool:
        return bool(self._key())

    def _headers(self) -> dict[str, str]:
        key = self._key()
        if not key:
            raise ProviderNotConfigured()
        return {"x-apisports-key": key}

    def _on_response(self, resp: httpx.Response) -> None:
        def number(header: str) -> int | None:
            value = resp.headers.get(header, "")
            return int(value) if value.isdecimal() else None

        self.remaining, self.daily_limit = number("x-ratelimit-requests-remaining"), number("x-ratelimit-requests-limit")

    def _problem(self, resp: httpx.Response) -> str | None:
        try:
            body = resp.json()
        except ValueError:
            body = None
        errors = body.get("errors") if isinstance(body, dict) else None
        names = [str(name).lower() for name in errors] if isinstance(errors, dict) else []
        known = next((words for name, words in self._PROBLEMS.items() if name in names), None)
        if known == self._PROBLEMS["requests"]:
            self.remaining = 0
        if resp.status_code == 200 and not errors and isinstance(body, dict) and isinstance(body.get("response"), list):
            return None
        by_status = {401: "The key isn’t accepted.", 403: "The key isn’t accepted.", 429: "Too many requests."}
        self.problem = known or by_status.get(resp.status_code) or f"An error came back (status {resp.status_code})."
        return self.problem

    async def live(self, leagues: Iterable[int]) -> list[dict[str, Any]]:
        """The matches of these leagues that are in play, each with its `events`. One request."""
        self.remaining = self.problem = None
        body = await self.get("fixtures", {"live": "-".join(map(str, leagues))})
        return [item for item in body["response"] if isinstance(item, dict)]
