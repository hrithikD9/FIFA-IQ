"""Tells when this server has written something to Supabase that can put a notification into the queue for phones, so that push_sender.py
looks at once instead of asking every few seconds. All writes go through the one client in app/database.py, so this also covers functions and
triggers in the database that add to `notifications`.
"""

from __future__ import annotations

import logging
from typing import Callable

import httpx

from app.core.retry_reads import is_read

logger = logging.getLogger(__name__)

# Written often, and none of it can cause a notification.
QUIET = {
    "api_cache", "api_request_logs", "notifier_state", "rpc/push_claim", "rpc/push_report",
    "email_sends", "rpc/email_due", "rpc/email_claim", "rpc/email_report", "rpc/email_choose", "rpc/email_link",
}  # fmt: skip

tell: Callable[[], None] | None = None  # set by push_sender.py. Called in the thread that wrote


def after_answer(response: httpx.Response) -> None:
    """An httpx response hook. The write is done by now, and nothing here may change that: it never raises or waits."""
    try:
        request = response.request
        what = request.url.path.partition("/rest/v1/")[2]
        if tell and response.is_success and what not in QUIET and not is_read(request):
            tell()
    except Exception as exc:
        logger.warning("Couldn't tell that something was written (%s)", type(exc).__name__)
