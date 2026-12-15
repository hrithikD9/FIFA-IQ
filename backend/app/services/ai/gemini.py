from __future__ import annotations

import logging
import re
import time
from typing import Any

import httpx

from app.services.ai.base import AIBadOutput, AIError, AINotConfigured, AIQuota, AITimeout, AIUnavailable, post_json

logger = logging.getLogger(__name__)

DEFAULT_MODEL = "gemini-3.1-flash-lite"
DEFAULT_FALLBACKS = ("gemini-3.5-flash-lite", "gemini-3.5-flash")  # when GEMINI_FALLBACK_MODELS is not set
URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

ATTEMPT_SECONDS = 12.0  # one model's attempt
TOTAL_SECONDS = 28.0  # all attempts together, so a question is answered (or fails) within 30 s
MIN_ATTEMPT_SECONDS = 3.0  # don't start a fallback with less time than this left

# Gemini's structured output: the reply must be this JSON object.
ANSWER_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "answer": {"type": "STRING"},
        "answerable": {"type": "BOOLEAN"},
        "evidence": {"type": "ARRAY", "items": {"type": "STRING"}},
        "missing": {  # what is missing when not answerable; same values as app.services.ask.MISSING
            "type": "STRING",
            "enum": ["none", "ratings", "stats", "venue", "referee", "detail", "other"],
        },
    },
    "required": ["answer", "answerable", "evidence", "missing"],
}


def thinking_config(model: str) -> dict[str, Any] | None:
    """Thinking off (2.5) or minimal (3.x and the -latest aliases) for flash models: short factual answers."""
    if "flash" not in model:
        return None
    if model.startswith("gemini-2.5"):
        return {"thinkingBudget": 0}
    return {"thinkingLevel": "minimal"}


# A 400 that names a generation setting: this model won't take our request, another may.
_UNSUPPORTED_SETTING = re.compile(r"thinking|budget|generation_?config|response_?schema|response_?mime|max_?output_?tokens|temperature", re.I)


def _model_gone(message: str) -> bool:
    """A 404 saying this model is closed to the key or doesn't exist (not any other 404)."""
    text = message.lower()
    return "no longer available" in text or ("not found" in text and "model" in text)


def _try_next_model(exc: AIError) -> bool:
    """Another model may answer when this one is busy (503), over quota (429), too slow, gone for
    this key (404 naming the model) or rejects a generation setting (400 naming it). Never on
    401/403, an invalid key or any other 400/404."""
    if isinstance(exc, (AIQuota, AITimeout)):
        return True
    if exc.http_status == 503:
        return type(exc) is AIUnavailable
    if exc.http_status == 404:
        return _model_gone(exc.provider_message)
    if exc.http_status == 400:
        return bool(_UNSUPPORTED_SETTING.search(exc.provider_message))
    return False


class GeminiProvider:
    name = "gemini"

    def __init__(
        self,
        api_key: str,
        model: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        fallbacks: list[str] | tuple[str, ...] = (),
    ) -> None:
        self._key = api_key.strip()
        self.model = model or DEFAULT_MODEL  # after a reply: the model that answered (saved with the answer)
        self.models = list(dict.fromkeys([self.model, *(m.strip() for m in fallbacks if m.strip())]))
        self._transport = transport

    async def generate_json(self, system: str, prompt: str, schema: dict[str, Any] | None = None) -> str:
        """Try the main model, then each fallback once, within TOTAL_SECONDS."""
        if not self._key:
            raise AINotConfigured("gemini: GEMINI_API_KEY is not set on the server")
        start = time.monotonic()
        last: AIError | None = None
        for i, model in enumerate(self.models):
            left = TOTAL_SECONDS - (time.monotonic() - start)
            if last is not None and left < MIN_ATTEMPT_SECONDS:
                logger.warning("Gemini: no time left for %s", ", ".join(self.models[i:]))
                break
            try:
                text = await self._generate(model, system, prompt, min(ATTEMPT_SECONDS, left), schema or ANSWER_SCHEMA)
            except AIError as exc:
                if not _try_next_model(exc):
                    raise
                last = exc
                more = i + 1 < len(self.models)
                logger.warning("Gemini: %s%s", exc, "; trying the next model" if more else "; no more models")
                continue
            self.model = model
            logger.info("Gemini: answered by %s%s", model, " (fallback)" if i else "")
            return text
        assert last is not None
        raise last

    async def _generate(self, model: str, system: str, prompt: str, timeout: float, schema: dict[str, Any]) -> str:
        config: dict[str, Any] = {
            "responseMimeType": "application/json",
            "responseSchema": schema,
            "temperature": 0.2,
            "maxOutputTokens": 1024,
        }
        thinking = thinking_config(model)
        if thinking:
            config["thinkingConfig"] = thinking
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": config,
        }
        data = await post_json(
            URL.format(model=model), {"x-goog-api-key": self._key}, body, self._transport, provider=self.name, model=model, timeout=timeout
        )
        try:
            parts = data["candidates"][0]["content"]["parts"]
            return "".join(p.get("text", "") for p in parts)
        except (KeyError, IndexError, TypeError):
            reason = data.get("promptFeedback", {}).get("blockReason") if isinstance(data, dict) else None
            raise AIBadOutput(f"gemini {model}: no answer in the reply (blockReason={reason})") from None
