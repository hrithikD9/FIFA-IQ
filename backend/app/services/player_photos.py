"""Player photos from Wikipedia: a free fallback when TheSportsDB has none.

TheSportsDB (cut-out photos) is limited to ~30 requests a minute on the free key
and misses many single-name players ("Pedri", "Rodri", "Rodrygo"). Wikipedia's
page images answer up to 50 players in one request and are almost always free
Wikimedia Commons photos (non-free images of living people are not allowed).

A page counts only if its short description says it is a footballer and, when
we know the player's birth year, that the year matches ("Spanish footballer
(born 2002)"). Ambiguous names are retried as "Name (footballer)" and
"Name (footballer, born YYYY)", and a few remaining ones are searched for.
"""

from __future__ import annotations

import re
from typing import Any

import httpx

from app.core.demo import demo_mode
from app.services.providers import NotInDemoSnapshot, ProviderError

WIKI_API = "https://en.wikipedia.org/w/api.php"
USER_AGENT = "FIFA-IQ/1.0 (university project)"
BATCH = 50
THUMB = 330  # a standard Wikimedia thumbnail width
BORN = re.compile(r"born (\d{4})")


def birth_year(player: dict[str, Any]) -> str | None:
    dob = player.get("date_of_birth") or ""
    return dob[:4] if re.fullmatch(r"\d{4}", dob[:4]) else None


# "Croatian goalkeeper (born 1995)" has no "football" in it; "American football
# player" and "basketball forward" do / might, and are someone else.
FOOTBALL_WORDS = ("footballer", "football player", "soccer", "goalkeeper", "defender", "midfielder", "striker", "winger", "forward")
OTHER_SPORTS = (
    "american football", "gridiron", "australian rules", "gaelic", "rugby", "basketball", "hockey",
    "handball", "volleyball", "water polo", "baseball", "cricket", "futsal",
)  # fmt: skip


def is_match(page: dict[str, Any] | None, year: str | None, strict_year: bool = False) -> bool:
    """A footballer's page, born in the right year when we know it.

    `strict_year`: the description must state the birth year (used for search
    results, where the title may not be the name we asked for).
    """
    if not page or page.get("missing"):
        return False
    description = (page.get("description") or "").lower()
    if not any(w in description for w in FOOTBALL_WORDS) or any(w in description for w in OTHER_SPORTS):
        return False
    born = BORN.search(description)
    if strict_year:
        return bool(year and born and born.group(1) == year)
    return not (year and born and born.group(1) != year)


def page_photo(page: dict[str, Any]) -> str | None:
    """The page's image, only if it is a free Wikimedia Commons file."""
    src = ((page.get("thumbnail") or {}).get("source") or "").split("?")[0]
    return src if "/wikipedia/commons/" in src else None


def parse_pages(body: dict[str, Any], requested: list[str]) -> dict[str, dict[str, Any]]:
    """Pages keyed by the requested title (following normalisation and redirects)."""
    query = body.get("query") or {}
    hops = {r["from"]: r["to"] for r in (query.get("normalized") or []) + (query.get("redirects") or [])}
    pages = {p.get("title"): p for p in query.get("pages") or []}
    out = {}
    for title in requested:
        final, seen = title, set()
        while final in hops and final not in seen:
            seen.add(final)
            final = hops[final]
        if final in pages:
            out[title] = pages[final]
    return out


async def fetch_pages(titles: list[str]) -> dict[str, dict[str, Any]]:
    """Description and free thumbnail for each title. Raises ProviderError if Wikipedia fails."""
    if demo_mode():
        raise NotInDemoSnapshot()
    out: dict[str, dict[str, Any]] = {}
    async with httpx.AsyncClient(timeout=20.0, headers={"User-Agent": USER_AGENT}) as client:
        for i in range(0, len(titles), BATCH):
            chunk = titles[i : i + BATCH]
            params = {
                "action": "query", "format": "json", "formatversion": "2", "redirects": "1",
                "prop": "pageimages|description", "piprop": "thumbnail", "pithumbsize": str(THUMB),
                "pilicense": "free", "pilimit": "max", "titles": "|".join(chunk),
            }  # fmt: skip
            try:
                resp = await client.get(WIKI_API, params=params)
                resp.raise_for_status()
                out.update(parse_pages(resp.json(), chunk))
            except (httpx.HTTPError, ValueError) as exc:
                raise ProviderError() from exc
    return out


SEARCH_LIMIT = 6  # searches per call, one at a time (Wikipedia rate-limits bursts)


async def search_page(client: httpx.AsyncClient, player: dict[str, Any]) -> dict[str, Any] | None:
    """The best search hit for "<name> footballer" that is a footballer born in the player's year."""
    params = {
        "action": "query", "format": "json", "formatversion": "2", "generator": "search",
        "gsrsearch": f"{player['name']} footballer", "gsrlimit": "3", "prop": "pageimages|description",
        "piprop": "thumbnail", "pithumbsize": str(THUMB), "pilicense": "free",
    }  # fmt: skip
    resp = await client.get(WIKI_API, params=params)
    resp.raise_for_status()
    pages = sorted((resp.json().get("query") or {}).get("pages") or [], key=lambda p: p.get("index", 99))
    return next((p for p in pages if is_match(p, birth_year(player), strict_year=True)), None)


async def wikipedia_photos(players: list[dict[str, Any]]) -> dict[str, str | None]:
    """Photo URL (or None if Wikipedia has no matching footballer with a free photo), by player key.

    `players` items need `key` and `name`; `date_of_birth` improves matching.
    Raises ProviderError if Wikipedia cannot be reached.
    """
    found: dict[str, str | None] = {}
    first = await fetch_pages(sorted({p["name"] for p in players}))
    retry = []
    for p in players:
        page = first.get(p["name"])
        if is_match(page, birth_year(p)):
            found[p["key"]] = page_photo(page)
        else:
            retry.append(p)

    if retry:
        variants = {
            p["key"]: [f"{p['name']} (footballer)"] + ([f"{p['name']} (footballer, born {y})"] if (y := birth_year(p)) else [])
            for p in retry
        }
        second = await fetch_pages(sorted({t for ts in variants.values() for t in ts}))
        unresolved = []
        for p in retry:
            page = next((second[t] for t in reversed(variants[p["key"]]) if is_match(second.get(t), birth_year(p))), None)
            found[p["key"]] = page_photo(page) if page else None
            if not page:
                unresolved.append(p)

        # Last resort for names the provider spells differently ("Pablo Gavira" is
        # "Gavi"): a search, only when we can check the birth year.
        searchable = [p for p in unresolved if birth_year(p)][:SEARCH_LIMIT]
        if searchable and not demo_mode():
            async with httpx.AsyncClient(timeout=20.0, headers={"User-Agent": USER_AGENT}) as client:
                for p in searchable:
                    try:
                        page = await search_page(client, p)
                    except (httpx.HTTPError, ValueError):
                        break  # rate-limited or down: keep what we have
                    found[p["key"]] = page_photo(page) if page else None
    return found
