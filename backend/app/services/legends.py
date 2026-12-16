"""Legends: read from Supabase (legends_page / legend_detail in supabase_legends.sql), never from
Wikidata or Wikipedia per request; the tables are filled offline by scripts/legends_seed.

Answers are kept in a small in-memory cache of their own (an hour; at most 300 answers and
2 MB), so the page costs one database call per filter combination per hour.
"""

from __future__ import annotations

import logging
import re
import unicodedata
from typing import Any

from starlette.concurrency import run_in_threadpool

from app.core.demo import demo_mode
from app.database import supabase
from app.services.api_cache import ApiCache, ttl_seconds

logger = logging.getLogger(__name__)

TTL = ttl_seconds(hours=1)
NOT_FOUND_TTL = ttl_seconds(minutes=5)
PAGE_SIZE = 12


class LegendsCache(ApiCache):
    _MAX_MEMORY_ENTRIES = 300
    _MAX_MEMORY_BYTES = 2 * 2**20


cache = LegendsCache()


async def _cached(key: str, fetch: Any, ttl: Any = TTL) -> Any:
    if demo_mode():  # the demo database is read directly; this cache has no snapshot to fall back on
        return await fetch()
    return (await cache.get_or_fetch(key, "supabase", ttl, fetch)).payload


def _rpc(name: str, params: dict[str, Any]) -> Any:
    return supabase.rpc(name, params).execute().data


def with_credit(media: dict[str, Any] | None) -> dict[str, Any] | None:
    """A photo only with its author, licence and source page."""
    if media and media.get("url") and media.get("author") and media.get("licence") and media.get("source"):
        return media
    return None


def sourced(record: dict[str, Any]) -> dict[str, Any]:
    """Drop anything that arrives without its source: honours and awards without a link,
    Wikipedia text without its article, photos without a credit. The tables already refuse
    these; this keeps the promise even if a row slips through."""
    record = dict(record)
    record["honours"] = [h for h in record.get("honours") or [] if h.get("source") and h.get("curated")]
    record["awards"] = [a for a in record.get("awards") or [] if a.get("source")]
    record["comebacks"] = [c for c in record.get("comebacks") or [] if c.get("source")]
    bio = record.get("bio") or {}
    record["bio"] = {lang: (b if b and b.get("text") and b.get("url") else None) for lang, b in (("en", bio.get("en")), ("bn", bio.get("bn")))}
    record["portrait"] = with_credit(record.get("portrait"))
    record["photos"] = [p for p in record.get("photos") or [] if with_credit(p)]
    return record


async def legends_page(
    *, era: int | None, nation: str | None, continent: str | None, position: str | None,
    club: str | None, q: str | None, page: int,
) -> dict[str, Any]:  # fmt: skip
    params = {
        "p_era": era, "p_nation": nation or None, "p_continent": continent or None, "p_position": position or None,
        "p_club": club or None, "p_q": (q or "").strip() or None, "p_page": page, "p_page_size": PAGE_SIZE,
    }  # fmt: skip
    key = "legends:page:" + "|".join(f"{k}={v}" for k, v in params.items())

    async def fetch() -> dict[str, Any]:
        data = await run_in_threadpool(_rpc, "legends_page", params)
        items = [{**i, "portrait": with_credit(i.get("portrait"))} for i in data.get("items") or []]
        return {**data, "items": items, "has_more": data["page"] * data["page_size"] < data["total"]}

    return await _cached(key, fetch)


async def legend_detail(qid: str) -> dict[str, Any] | None:
    async def fetch() -> dict[str, Any] | None:
        data = await run_in_threadpool(_rpc, "legend_detail", {"p_qid": qid})
        return sourced(data) if data else None

    return await _cached(f"legends:detail:{qid}", fetch, lambda payload: TTL if payload else NOT_FOUND_TTL)


# -- club crests: from the football-data clubs we already cache (top five leagues) ------------
GENERIC_WORDS = {"fc", "cf", "afc", "cfc", "club", "de", "futbol", "football", "calcio"}
CLUB_ALIASES = {"inter milan": "internazionale milano", "bayern munich": "bayern munchen"}  # Wikidata -> football-data


def club_key(name: str | None) -> str:
    """Accents, punctuation and generic words dropped: Real Madrid Club de Fútbol and Real Madrid CF give "real madrid"."""
    text = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower()
    words = [w for w in re.sub(r"[^a-z0-9 ]+", " ", text.replace(".", "")).split() if w not in GENERIC_WORDS]
    key = " ".join(words)
    return CLUB_ALIASES.get(key, key)


async def with_crests(record: dict[str, Any], catalog: Any) -> dict[str, Any]:
    """Each club with its crest when football-data has it (else none: the page shows a generic
    crest with the club's name). `catalog` is FootballService.onboarding_catalog, cached a day."""
    try:
        crests = {club_key(c["name"]): c["logo_url"] for c in await catalog() if c.get("logo_url") and c.get("league") != "International"}
    except Exception as exc:  # no crests is fine; the page must still load
        logger.info("Club crests unavailable: %s", type(exc).__name__)
        crests = {}
    return {**record, "clubs": [{**c, "crest": crests.get(club_key(c.get("name")))} for c in record.get("clubs") or []]}
