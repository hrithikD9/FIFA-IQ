"""Demo mode: DEMO_MODE=1 freezes outside data sources for a reliable demo.

Football data (football-data.org, TheSportsDB, Highlightly, API-Football), Wikipedia and the
results download are served only from the Supabase api_cache snapshot that
backend/scripts/demo_snapshot.py fills; nothing is fetched. Supabase itself
(auth, follows, picks, notifications) stays live, in a separate demo project:
DEMO_SUPABASE_URL and DEMO_SUPABASE_SERVICE_ROLE_KEY, which must not be the
normal project.
"""

from __future__ import annotations

import os


class DemoConfigError(RuntimeError):
    """Demo mode without a separate demo Supabase project."""


def demo_mode() -> bool:
    return os.getenv("DEMO_MODE", "0").lower() in ("1", "true", "yes")


def demo_database() -> tuple[str, str]:
    """URL and service key of the demo Supabase project; never the normal one."""
    url = (os.getenv("DEMO_SUPABASE_URL") or "").rstrip("/")
    key = os.getenv("DEMO_SUPABASE_SERVICE_ROLE_KEY") or ""
    if not url or not key:
        raise DemoConfigError("Demo mode needs DEMO_SUPABASE_URL and DEMO_SUPABASE_SERVICE_ROLE_KEY (a separate project).")
    if url == (os.getenv("SUPABASE_URL") or "").rstrip("/"):
        raise DemoConfigError("DEMO_SUPABASE_URL must be a separate demo project, not SUPABASE_URL.")
    return url, key
