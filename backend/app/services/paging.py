"""Reading more than 1,000 rows: Supabase returns at most that many per request, without saying it left some out."""

from __future__ import annotations

from typing import Any, Callable

PAGE = 1000


def all_rows(query: Callable[[], Any]) -> list[dict[str, Any]]:
    """Every row, a page at a time. `query` builds the query (it is sent once per page). It must sort by something
    unique, or a row could be missed between two pages."""
    rows: list[dict[str, Any]] = []
    while True:
        batch = query().range(len(rows), len(rows) + PAGE - 1).execute().data or []
        rows += batch
        if len(batch) < PAGE:
            return rows
