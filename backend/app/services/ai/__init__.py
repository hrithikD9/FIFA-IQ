"""AI text providers behind one small interface, chosen by AI_PROVIDER.

    gemini (default)  GEMINI_API_KEY, model GEMINI_MODEL (default gemini-3.1-flash-lite), then
                      GEMINI_FALLBACK_MODELS (comma-separated; default gemini-3.5-flash-lite,gemini-3.5-flash;
                      set it empty for none) when a model is busy, over quota, slow or gone
    anthropic         ANTHROPIC_API_KEY, model ANTHROPIC_MODEL (default claude-haiku-5-5)

Keys are read from the backend environment only and sent in request headers,
never in URLs. Errors carry a status code, a short `code` and a fixed public message for
users; their str() is a log-only diagnosis (provider, model, HTTP status and the
provider's error code/message, with anything key-like redacted).
"""

from __future__ import annotations

import os

from app.services.ai.base import AIBadOutput, AIError, AINotConfigured, AIProvider, AIQuota, AIRefused, AITimeout, AIUnavailable

__all__ = [
    "AIBadOutput",
    "AIError",
    "AINotConfigured",
    "AIProvider",
    "AIQuota",
    "AIRefused",
    "AITimeout",
    "AIUnavailable",
    "get_provider",
]


def get_provider() -> AIProvider:
    name = os.getenv("AI_PROVIDER", "gemini").strip().lower()
    if name == "anthropic":
        from app.services.ai.anthropic import AnthropicProvider

        return AnthropicProvider(os.getenv("ANTHROPIC_API_KEY", ""), os.getenv("ANTHROPIC_MODEL") or None)
    if name != "gemini":
        raise AINotConfigured(f"unknown AI_PROVIDER {name!r}: use gemini or anthropic")
    from app.services.ai.gemini import DEFAULT_FALLBACKS, GeminiProvider

    fallbacks = os.getenv("GEMINI_FALLBACK_MODELS", ",".join(DEFAULT_FALLBACKS)).split(",")
    return GeminiProvider(os.getenv("GEMINI_API_KEY", ""), os.getenv("GEMINI_MODEL") or None, fallbacks=fallbacks)
