from __future__ import annotations

from typing import Any, Protocol

import httpx

TIMEOUT_SECONDS = 25.0


class AIError(Exception):
    status_code = 503
    public_message = "The AI assistant is unavailable right now. Please try again later."


class AIUnavailable(AIError):
    pass


class AIQuota(AIError):
    status_code = 503
    public_message = "The AI has used its free quota for now. Saved answers still work; try again later."


class AITimeout(AIError):
    status_code = 504
    public_message = "The AI took too long to answer. Please try again."


class AIBadOutput(AIError):
    status_code = 502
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


async def post_json(url: str, headers: dict[str, str], body: dict[str, Any], transport: httpx.AsyncBaseTransport | None) -> dict[str, Any]:
    """POST and return the JSON body; map failures to AIError without exposing the response."""
    try:
        async with make_client(transport) as client:
            resp = await client.post(url, headers=headers, json=body)
    except httpx.TimeoutException:
        raise AITimeout() from None
    except httpx.HTTPError:
        raise AIUnavailable() from None
    if resp.status_code == 429:
        raise AIQuota()
    if resp.status_code in (401, 403):
        raise AIUnavailable("The AI provider rejected the API key.")
    if resp.status_code >= 400:
        raise AIUnavailable(f"The AI provider returned HTTP {resp.status_code}.")
    try:
        return resp.json()
    except ValueError:
        raise AIBadOutput() from None
