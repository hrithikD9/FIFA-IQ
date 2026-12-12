"""Football history showcase: milestones, iconic match balls, stadiums and further reading.

The texts are our own. Pictures and article summaries come from Wikipedia in
two batch requests (its API allows 20 pages' summaries per request), cached for
a week. Only freely licensed Wikimedia Commons images are used (some English
Wikipedia images are non-free "fair use" files), each with a link to its file
page for credit. Without Wikipedia the page still works, just without pictures.
"""

from __future__ import annotations

import logging
from typing import Any
from urllib.parse import unquote, urlsplit

import httpx

from app.services.api_cache import ApiCache, ttl_seconds
from app.core.demo import demo_mode
from app.services.providers import NotInDemoSnapshot, ProviderError

logger = logging.getLogger(__name__)

WIKI_API = "https://en.wikipedia.org/w/api.php"
USER_AGENT = "FIFA-IQ/1.0 (university project)"
BATCH = 20  # most page summaries Wikipedia returns per request (all titles fit in three)
CACHE_KEY = "wiki:history-showcase:v2"

MILESTONES: list[dict[str, Any]] = [
    {"year": 1863, "title": "The rules are written down", "kind": "rules", "wiki": "History of association football", "image_wiki": "Freemasons' Tavern",
     "text": "Clubs meet at the Freemasons' Tavern in London, form The Football Association and agree one set of laws, splitting football from rugby."},
    {"year": 1872, "title": "The first international", "kind": "match", "wiki": "1872 Scotland v England football match",
     "text": "Scotland and England draw 0–0 in Glasgow in the first official international. FIFA-IQ's model learns from every international played since."},
    {"year": 1904, "title": "FIFA is founded", "kind": "governance", "wiki": "FIFA",
     "text": "Seven European associations found FIFA in Paris to run the international game."},
    {"year": 1930, "title": "The first World Cup", "kind": "world_cup", "wiki": "1930 FIFA World Cup", "world_cup_year": 1930,
     "text": "Uruguay host and win the first World Cup, beating Argentina 4–2 in the final at the new Estadio Centenario."},
    {"year": 1950, "title": "The Maracanazo", "kind": "world_cup", "wiki": "Uruguay v Brazil (1950 FIFA World Cup)", "world_cup_year": 1950,
     "text": "Uruguay stun Brazil 2–1 in front of about 200,000 people at the Maracanã to win the deciding match."},
    {"year": 1954, "title": "The Miracle of Bern", "kind": "world_cup", "wiki": "1954 FIFA World Cup final", "world_cup_year": 1954,
     "text": "West Germany come from 2–0 down to beat Hungary's unbeaten 'Golden Team' 3–2 in the final."},
    {"year": 1958, "title": "A 17-year-old Pelé", "kind": "player", "wiki": "Pelé", "world_cup_year": 1958,
     "text": "Pelé scores twice in the final as Brazil win their first World Cup, in Sweden."},
    {"year": 1966, "title": "England's only title", "kind": "world_cup", "wiki": "1966 FIFA World Cup final", "world_cup_year": 1966,
     "text": "Geoff Hurst's hat-trick at Wembley beats West Germany 4–2 after extra time."},
    {"year": 1970, "title": "Brazil's golden team", "kind": "world_cup", "wiki": "1970 FIFA World Cup", "world_cup_year": 1970,
     "text": "The first World Cup shown in colour. Brazil win all six matches and beat Italy 4–1 in the final, their third title in four tournaments."},
    {"year": 1986, "title": "Hand of God, Goal of the Century", "kind": "player", "wiki": "Argentina v England (1986 FIFA World Cup)", "world_cup_year": 1986,
     "text": "Diego Maradona scores the two most famous goals in World Cup history against England, four minutes apart, on the way to the title."},
    {"year": 1991, "title": "The first Women's World Cup", "kind": "women", "wiki": "1991 FIFA Women's World Cup", "image_wiki": "1991 FIFA Women's World Cup final",
     "text": "The United States win the first FIFA Women's World Cup, held in China."},
    {"year": 1998, "title": "France at home", "kind": "world_cup", "wiki": "1998 FIFA World Cup", "image_wiki": "1998 FIFA World Cup final", "world_cup_year": 1998,
     "text": "The first 32-team World Cup. The hosts win their first title, beating Brazil 3–0 in the final."},
    {"year": 2010, "title": "Spain's passing game peaks", "kind": "world_cup", "wiki": "2010 FIFA World Cup", "image_wiki": "2010 FIFA World Cup final", "world_cup_year": 2010,
     "text": "The first World Cup in Africa. Spain's possession football brings their first title, 1–0 against the Netherlands after extra time."},
    {"year": 2018, "title": "VAR arrives", "kind": "rules", "wiki": "Video assistant referee", "world_cup_year": 2018,
     "text": "Video assistant referees are used at a World Cup for the first time, in Russia."},
    {"year": 2022, "title": "A final for the ages", "kind": "world_cup", "wiki": "2022 FIFA World Cup final", "world_cup_year": 2022,
     "text": "The first World Cup played in November and December. Argentina and France draw 3–3 in the final; Argentina win the shootout."},
    {"year": 2026, "title": "The 48-team World Cup", "kind": "world_cup", "wiki": "2026 FIFA World Cup", "image_wiki": "MetLife Stadium", "world_cup_year": 2026,
     "text": "The first tournament with 48 teams, spread across the United States, Mexico and Canada. Spain beat Argentina after extra time for their second title."},
]  # fmt: skip

BALLS: list[dict[str, Any]] = [
    {"year": 1970, "name": "Telstar", "wiki": "Adidas Telstar", "text": "The first 32-panel black-and-white ball, designed to stand out on television."},
    {"year": 1978, "name": "Tango", "wiki": "Adidas Tango", "text": "Its 'triad' pattern shaped the look of World Cup balls for twenty years."},
    {"year": 1986, "name": "Azteca", "wiki": "Adidas Azteca", "text": "The first fully synthetic World Cup ball, built for Mexico's altitude and heat."},
    {"year": 1994, "name": "Questra", "wiki": "Adidas Questra", "text": "A foam layer made it faster and livelier off the boot."},
    {"year": 2002, "name": "Fevernova", "wiki": "Adidas Fevernova", "text": "The first World Cup ball to break away from the Tango design."},
    {"year": 2006, "name": "+Teamgeist", "wiki": "Adidas Teamgeist", "text": "Just 14 panels, bonded with heat instead of stitched."},
    {"year": 2010, "name": "Jabulani", "wiki": "Adidas Jabulani", "text": "Eight panels and a famously unpredictable flight that goalkeepers complained about."},
    {"year": 2014, "name": "Brazuca", "wiki": "Adidas Brazuca", "text": "Six panels, and years of testing after the Jabulani."},
    {"year": 2018, "name": "Telstar 18", "wiki": "Adidas Telstar 18", "text": "A modern tribute to the 1970 Telstar, with a chip inside."},
    {"year": 2022, "name": "Al Rihla", "wiki": "Adidas Al Rihla", "text": "A sensor inside fed the semi-automated offside technology."},
    {"year": 2026, "name": "Trionda", "wiki": "Adidas Trionda", "text": "The ball of the first 48-team World Cup, shared by three host nations."},
]  # fmt: skip

STADIUMS: list[dict[str, Any]] = [
    {"name": "Estadio Centenario", "city": "Montevideo, Uruguay", "wiki": "Estadio Centenario", "text": "Built for the first World Cup; hosted the 1930 final."},
    {"name": "Maracanã", "city": "Rio de Janeiro, Brazil", "wiki": "Maracanã Stadium", "text": "Scene of the 1950 Maracanazo and the 2014 final."},
    {"name": "Wembley (1923)", "city": "London, England", "wiki": "Wembley Stadium (1923)", "text": "The twin towers watched England win the 1966 final."},
    {"name": "Estadio Azteca", "city": "Mexico City, Mexico", "wiki": "Estadio Azteca", "text": "The first stadium to host two finals, 1970 and 1986, and the 2026 opening match."},
    {"name": "Rose Bowl", "city": "Pasadena, United States", "wiki": "Rose Bowl (stadium)", "text": "Hosted the 1994 final, the first decided on penalties."},
    {"name": "Stade de France", "city": "Saint-Denis, France", "wiki": "Stade de France", "text": "Built for 1998, where the hosts beat Brazil 3–0 in the final."},
    {"name": "MetLife Stadium", "city": "New Jersey, United States", "wiki": "MetLife Stadium", "text": "Venue of the 2026 final, the first with 48 teams."},
    {"name": "Camp Nou", "city": "Barcelona, Spain", "wiki": "Camp Nou", "text": "FC Barcelona's home; hosted the opening match of the 1982 World Cup."},
]  # fmt: skip

ARTICLES: list[dict[str, Any]] = [
    {"title": "History of association football", "wiki": "History of association football"},
    {"title": "History of the FIFA World Cup", "wiki": "History of the FIFA World Cup"},
    {"title": "Laws of the Game", "wiki": "Laws of the Game (association football)"},
    {"title": "Women's association football", "wiki": "Women's association football"},
    {"title": "List of FIFA World Cup finals", "wiki": "List of FIFA World Cup finals"},
    {"title": "FIFA World Cup records and statistics", "wiki": "FIFA World Cup records and statistics"},
]


def wiki_titles() -> list[str]:
    titles: list[str] = []
    for group in (MILESTONES, BALLS, STADIUMS, ARTICLES):
        for item in group:
            for key in ("wiki", "image_wiki"):
                if item.get(key) and item[key] not in titles:
                    titles.append(item[key])
    return titles


def wiki_url(title: str) -> str:
    return "https://en.wikipedia.org/wiki/" + title.replace(" ", "_")


def commons_image(page: dict[str, Any]) -> dict[str, Any] | None:
    """The page's picture if it is a free Wikimedia Commons file (not a non-free en.wikipedia file)."""
    thumb = page.get("thumbnail") or {}
    src = thumb.get("source")
    if not src or "/wikipedia/commons/" not in src:
        return None
    src = src.split("?")[0]  # drop tracking parameters
    path = urlsplit(src).path
    # .../commons/thumb/a/ab/File.jpg/960px-File.jpg  or  .../commons/a/ab/File.jpg
    parts = path.split("/")
    filename = parts[-2] if "/thumb/" in path else parts[-1]
    return {
        "src": src,
        "width": thumb.get("width"),
        "height": thumb.get("height"),
        "credit_url": "https://commons.wikimedia.org/wiki/File:" + unquote(filename),
    }


def parse_batch(body: dict[str, Any], requested: list[str]) -> dict[str, dict[str, Any]]:
    """Requested title -> {url, extract, image} from one Wikipedia query response."""
    query = body.get("query") or {}
    alias: dict[str, str] = {}
    for step in (query.get("normalized") or []) + (query.get("redirects") or []):
        alias[step["from"]] = step["to"]
    pages = {p.get("title"): p for p in query.get("pages") or [] if not p.get("missing")}
    out = {}
    for title in requested:
        final = title
        for _ in range(3):  # normalized -> redirected
            final = alias.get(final, final)
        page = pages.get(final)
        if page:
            out[title] = {
                "url": page.get("fullurl") or wiki_url(final),
                "extract": (page.get("extract") or "").strip() or None,
                "image": commons_image(page),
            }
    return out


async def fetch_wikipedia(titles: list[str]) -> dict[str, dict[str, Any]]:
    """Summaries and pictures for the titles, in batches. Raises ProviderError if Wikipedia fails."""
    if demo_mode():
        raise NotInDemoSnapshot()
    out: dict[str, dict[str, Any]] = {}
    async with httpx.AsyncClient(timeout=20.0, headers={"User-Agent": USER_AGENT}) as client:
        for i in range(0, len(titles), BATCH):
            chunk = titles[i : i + BATCH]
            params = {
                "action": "query", "format": "json", "formatversion": "2", "redirects": "1",
                "prop": "pageimages|extracts|info", "inprop": "url", "piprop": "thumbnail", "pithumbsize": "960",
                "exintro": "1", "explaintext": "1", "exsentences": "2", "exlimit": "max", "titles": "|".join(chunk),
            }  # fmt: skip
            try:
                resp = await client.get(WIKI_API, params=params)
                resp.raise_for_status()
                out.update(parse_batch(resp.json(), chunk))
            except (httpx.HTTPError, ValueError) as exc:
                raise ProviderError() from exc
    return out


def build_showcase(wiki: dict[str, dict[str, Any]]) -> dict[str, Any]:
    def enrich(item: dict[str, Any]) -> dict[str, Any]:
        page = wiki.get(item["wiki"]) or {}
        image_page = wiki.get(item.get("image_wiki") or item["wiki"]) or {}
        clean = {k: v for k, v in item.items() if k not in ("wiki", "image_wiki")}
        return {**clean, "wiki_url": page.get("url") or wiki_url(item["wiki"]), "image": image_page.get("image")}

    return {
        "milestones": [enrich(m) for m in MILESTONES],
        "balls": [enrich(b) for b in BALLS],
        "stadiums": [enrich(s) for s in STADIUMS],
        "articles": [
            {
                "title": a["title"],
                "url": (wiki.get(a["wiki"]) or {}).get("url") or wiki_url(a["wiki"]),
                "extract": (wiki.get(a["wiki"]) or {}).get("extract"),
            }
            for a in ARTICLES
        ],
        "source": "Wikipedia and Wikimedia Commons",
        "images_ready": bool(wiki),
    }


async def history_showcase(cache: ApiCache) -> dict[str, Any]:
    """The showcase, with Wikipedia pictures when available (cached a week)."""
    try:
        res = await cache.get_or_fetch(CACHE_KEY, "wikipedia", ttl_seconds(days=7), lambda: fetch_wikipedia(wiki_titles()))
        wiki = res.payload or {}
    except ProviderError:
        logger.info("Wikipedia unavailable: history showcase without pictures")
        wiki = {}
    return build_showcase(wiki)
