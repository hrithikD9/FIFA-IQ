from __future__ import annotations

from typing import Any

import httpx

from app.services.ai.base import AIBadOutput, AINotConfigured, post_json

DEFAULT_MODEL = "claude-haiku-5-5"
URL = "https://api.anthropic.com/v1/messages"


class AnthropicProvider:
    name = "anthropic"

    def __init__(self, api_key: str, model: str | None = None, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._key = api_key.strip()
        self.model = model or DEFAULT_MODEL
        self._transport = transport

    async def generate_json(self, system: str, prompt: str, schema: dict[str, Any] | None = None) -> str:
        """`schema` is ignored: the system prompt describes the JSON."""
        if not self._key:
            raise AINotConfigured("anthropic: ANTHROPIC_API_KEY is not set on the server")
        body = {
            "model": self.model,
            "max_tokens": 600,
            "temperature": 0.2,
            "system": system,
            "messages": [{"role": "user", "content": prompt}],
        }
        headers = {"x-api-key": self._key, "anthropic-version": "2023-06-01"}
        data = await post_json(URL, headers, body, self._transport, provider=self.name, model=self.model)
        try:
            return "".join(block.get("text", "") for block in data["content"] if block.get("type") == "text")
        except (KeyError, TypeError):
            raise AIBadOutput(f"anthropic {self.model}: no text in the reply") from None
