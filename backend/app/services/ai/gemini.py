from __future__ import annotations

from typing import Any

import httpx

from app.services.ai.base import AIBadOutput, AINotConfigured, post_json

DEFAULT_MODEL = "gemini-2.5-flash"
URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

# Gemini's structured output: the reply must be this JSON object.
ANSWER_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "answer": {"type": "STRING"},
        "answerable": {"type": "BOOLEAN"},
        "evidence": {"type": "ARRAY", "items": {"type": "STRING"}},
    },
    "required": ["answer", "answerable", "evidence"],
}


class GeminiProvider:
    name = "gemini"

    def __init__(self, api_key: str, model: str | None = None, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._key = api_key.strip()
        self.model = model or DEFAULT_MODEL
        self._transport = transport

    async def generate_json(self, system: str, prompt: str) -> str:
        if not self._key:
            raise AINotConfigured("gemini: GEMINI_API_KEY is not set on the server")
        config: dict[str, Any] = {
            "responseMimeType": "application/json",
            "responseSchema": ANSWER_SCHEMA,
            "temperature": 0.2,
            "maxOutputTokens": 1024,
        }
        if self.model.startswith("gemini-2.5-flash"):
            config["thinkingConfig"] = {"thinkingBudget": 0}  # short factual answers; keeps latency and tokens low
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": config,
        }
        data = await post_json(
            URL.format(model=self.model), {"x-goog-api-key": self._key}, body, self._transport, provider=self.name, model=self.model
        )
        try:
            parts = data["candidates"][0]["content"]["parts"]
            return "".join(p.get("text", "") for p in parts)
        except (KeyError, IndexError, TypeError):
            reason = data.get("promptFeedback", {}).get("blockReason") if isinstance(data, dict) else None
            raise AIBadOutput(f"gemini {self.model}: no answer in the reply (blockReason={reason})") from None
