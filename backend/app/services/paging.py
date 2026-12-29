"""Working through many rows. Supabase returns at most 1,000 per request, without saying it left some out."""

from __future__ import annotations

from typing import Any, Callable, Iterable, Iterator

PAGE = 1000


def pages(query: Callable[[], Any]) -> Iterator[list[dict[str, Any]]]:
    """Every row, a page at a time. `query` builds the query (it is sent once per page). It must sort by something
    unique, or a row could be missed between two pages."""
    start = 0
    while True:
        batch = query().range(start, start + PAGE - 1).execute().data or []
        yield batch
        start += len(batch)
        if len(batch) < PAGE:
            return


def all_rows(query: Callable[[], Any]) -> list[dict[str, Any]]:
    """The rows of all `pages` in one list."""
    return [row for batch in pages(query) for row in batch]


def chunks(items: list[Any], size: int = 100) -> Iterable[list[Any]]:
    """The list in parts, for a filter or insert too long for one request."""
    for i in range(0, len(items), size):
        yield items[i : i + size]
