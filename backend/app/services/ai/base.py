from __future__ import annotations

import re
from typing import Any, Protocol

import httpx

TIMEOUT_SECONDS = 25.0


class AIError(Exception):
    """str(exc) is a diagnosis for the server log only (never the key); users see public_message."""

    status_code = 503
    code = "unavailable"
    public_message = "The AI assistant is unavailable right now. Please try again later."


class AIUnavailable(AIError):
    pass


class AINotConfigured(AIUnavailable):
    code = "not_configured"
    public_message = "Ask the match isn't set up on this server yet (no AI key). Saved answers still work."


class AIRefused(AIUnavailable):
    code = "refused"
    public_message = "The AI provider refused the request, so the server's AI settings need checking. Saved answers still work."


class AIQuota(AIError):
    status_code = 503
    code = "quota"
    public_message = "The AI has used its free quota for now. Saved answers still work; try again later."


class AITimeout(AIError):
    status_code = 504
    code = "timeout"
    public_message = "The AI took too long to answer. Please try again."


class AIBadOutput(AIError):
    status_code = 502
    code = "bad_output"
    public_message = "The AI couldn't produce a reliable answer. Please try again."


class AIProvider(Protocol):
    name: str
    model: str

    async def generate_json(self, system: str, prompt: str) -> str:
        """The model's raw text, which should be a JSON object."""
        ...


def make_client(transport: httpx.AsyncBaseTransport | None = None) -> httpx.AsyncClient:
    """Tests replace this (see tests/conftest.py), so no real AI request can leave a test run."""
    return httpx.AsyncClient(timeout=TIMEOUT_SECONDS, transport=transport)


# Key-like strings, removed from provider messages before they are logged.
_KEY_LIKE = re.compile(r"AIza[0-9A-Za-z_-]{10,}|sk-ant-[0-9A-Za-z_-]+")


def provider_error(resp: httpx.Response, secrets: list[str]) -> str:
    """The provider's own error code and message (Gemini or Anthropic shape), redacted and shortened."""
    try:
        error = resp.json().get("error")
    except (ValueError, AttributeError):
        error = None
    if not isinstance(error, dict):
        return "no error details"
    code = str(error.get("status") or error.get("type") or error.get("code") or "?")
    message = " ".join(str(error.get("message") or "").split())
    for secret in secrets:
        if len(secret) >= 8:
            message = message.replace(secret, "[redacted]")
    message = _KEY_LIKE.sub("[redacted]", message)
    return f"{code}: {message[:300]}"


async def post_json(
    url: str,
    headers: dict[str, str],
    body: dict[str, Any],
    transport: httpx.AsyncBaseTransport | None,
    *,
    provider: str,
    model: str,
) -> dict[str, Any]:
    """POST and return the JSON body. Failures become AIError with a log-only diagnosis
    (provider, model, HTTP status, the provider's error code and message); never the key."""
    where = f"{provider} {model}"
    try:
        async with make_client(transport) as client:
            resp = await client.post(url, headers=headers, json=body)
    except httpx.TimeoutException:
        raise AITimeout(f"{where}: no reply within {TIMEOUT_SECONDS:g} s") from None
    except httpx.HTTPError as exc:
        raise AIUnavailable(f"{where}: request failed ({type(exc).__name__})") from None
    if resp.status_code >= 400:
        detail = f"{where}: HTTP {resp.status_code} {provider_error(resp, list(headers.values()))}"
        if resp.status_code == 429:
            raise AIQuota(detail)
        if resp.status_code in (400, 401, 403, 404):
            raise AIRefused(detail)  # bad key, model not available to this key, or a request it won't take
        raise AIUnavailable(detail)
    try:
        return resp.json()
    except ValueError:
        raise AIBadOutput(f"{where}: reply was not JSON") from None
