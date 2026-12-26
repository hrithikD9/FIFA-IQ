"""One more try for reads when the shared connection to Supabase drops.

All queries share one HTTP/2 connection. When Supabase closes it, every request on it fails at once ("Server
disconnected", "ConnectionTerminated"); the next one gets a new connection. Writes are never sent again: the first
one may have been saved before the answer was lost. Timeouts aren't retried either: that isn't a dropped connection.
"""

from __future__ import annotations

import logging
from typing import Any

import httpx

logger = logging.getLogger(__name__)

DROPPED = (httpx.NetworkError, httpx.ProtocolError)
# Database functions are called with POST. These only read: they are `stable` in the SQL, so Postgres refuses writes in them.
READ_FUNCTIONS = {
    "admin_api_usage", "admin_prediction_counts_by_user", "admin_prediction_summary", "chat_page", "chat_room_list", "fan_card",
    "league_head_to_head", "league_leaderboard", "legend_detail", "legends_page",
}  # fmt: skip


def _is_read(request: httpx.Request) -> bool:
    before, _, function = request.url.path.rpartition("/rpc/")
    return request.method in ("GET", "HEAD") or (bool(before) and function in READ_FUNCTIONS)


def retry_reads(client: httpx.Client) -> None:
    """Make `client` send a read once more if the connection drops."""
    send = client.send

    def send_again(request: httpx.Request, **options: Any) -> httpx.Response:
        try:
            return send(request, **options)
        except DROPPED as exc:
            if not _is_read(request):
                raise
            what = f"{request.method} {request.url.path}"
            logger.warning("Supabase connection dropped (%s: %s), trying once more: %s", type(exc).__name__, exc, what)
            return send(request, **options)

    client.send = send_again  # type: ignore[method-assign]
