"""AI text providers behind one small interface, chosen by AI_PROVIDER.

    gemini (default)  GEMINI_API_KEY, model GEMINI_MODEL (default gemini-2.5-flash)
    anthropic         ANTHROPIC_API_KEY, model ANTHROPIC_MODEL (default claude-haiku-5-5)

Keys are read from the backend environment only and sent in request headers,
never in URLs. Errors carry a status code and a fixed public message, never
the provider's response body.
"""

from __future__ import annotations

import os

from app.services.ai.base import AIBadOutput, AIError, AIProvider, AIQuota, AITimeout, AIUnavailable

__all__ = ["AIBadOutput", "AIError", "AIProvider", "AIQuota", "AITimeout", "AIUnavailable", "get_provider"]


def get_provider() -> AIProvider:
    name = os.getenv("AI_PROVIDER", "gemini").strip().lower()
    if name == "anthropic":
        from app.services.ai.anthropic import AnthropicProvider

        return AnthropicProvider(os.getenv("ANTHROPIC_API_KEY", ""), os.getenv("ANTHROPIC_MODEL") or None)
    if name != "gemini":
        raise AIUnavailable(f"Unknown AI_PROVIDER {name!r}: use gemini or anthropic.")
    from app.services.ai.gemini import GeminiProvider

    return GeminiProvider(os.getenv("GEMINI_API_KEY", ""), os.getenv("GEMINI_MODEL") or None)
