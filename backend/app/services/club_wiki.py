"""Ask about the club: the club's English Wikipedia article as short chunks with stable ids.

- Mapping: a football-data.org team id -> a Wikipedia title, accepted only when the page's
  short description says it is a football club and its opening text names the club's
  founded year or stadium (both from football-data.org). Stored in club_wiki_pages;
  when nothing passes, the club is "unsupported" (re-checked after 30 days), never guessed.
- Articles are fetched as plain text with their revision, cached for 7 days, and split
  into chunks such as "sec:History#3" (section path + position; stable for a revision).
- For a question, the most relevant chunks are picked by keyword and section matching,
  capped in number and size; only those go to the AI.
"""

from __future__ import annotations

import logging
import re
import unicodedata
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import quote

from starlette.concurrency import run_in_threadpool

from app.database import supabase
from app.services.api_cache import ApiCache, ttl_seconds
from app.services.providers import WikipediaProvider, supabase_request_logger

logger = logging.getLogger(__name__)

WIKI_URL = "https://en.wikipedia.org/wiki/"
ARTICLE_TTL = ttl_seconds(days=7)
RECHECK_UNSUPPORTED = timedelta(days=30)
MAX_CHUNKS = 8
MAX_CHARS = 6000
CHUNK_CHARS = 450  # join short paragraphs (list items) up to about this size
SPLIT_CHARS = 1200  # cut longer paragraphs at a sentence end

# The short description must say what the page is about.
DESCRIPTIONS = {
    "club": re.compile(r"\b(association )?football club\b|\bsoccer club\b|\bsports club\b", re.I),
    "national": re.compile(r"\bnational (association )?football team\b|\bnational soccer team\b", re.I),
}
# Generic stadium words, not evidence that the page is about this club.
_GENERIC_VENUE = {"stadium", "stadion", "estadio", "stade", "stadio", "arena", "park", "ground", "field", "municipal", "the"}

# Optional list articles, fetched only when the question needs them.
LIST_ARTICLES = {
    "records": "List of {title} records and statistics",
    "seasons": "List of {title} seasons",
    "players": "List of {title} players",
}
LIST_LABELS = {"records": "Records", "seasons": "Seasons", "players": "Players"}
PREFIX = {"main": "sec", "records": "rec", "seasons": "seasons", "players": "players"}

SKIP_SECTIONS = {
    "references", "external links", "see also", "notes", "further reading", "bibliography",
    "citations", "sources", "footnotes", "explanatory notes", "general", "specific",
}  # fmt: skip


_wiki: WikipediaProvider | None = None


def get_wiki() -> WikipediaProvider:
    """The process-wide Wikipedia provider (rate-limited; requests logged in api_request_logs)."""
    global _wiki
    if _wiki is None:
        _wiki = WikipediaProvider(request_logger=supabase_request_logger(supabase))
    return _wiki


async def close_wiki() -> None:
    if _wiki is not None:
        await _wiki.aclose()


def wiki_url(title: str) -> str:
    return WIKI_URL + quote(title.replace(" ", "_"), safe="_()'.,-")


# -- mapping ---------------------------------------------------------------------------


def candidates(team: dict[str, Any], kind: str) -> list[str]:
    names = [n for n in (team.get("name"), team.get("short_name")) if n]
    if kind == "national":
        names = [f"{n} national football team" for n in names]
    return list(dict.fromkeys(names))


def verified(page: dict[str, Any], team: dict[str, Any], kind: str = "club") -> bool:
    """A real, non-disambiguation page whose description fits and whose opening names the
    club's founded year or a distinctive word of its stadium."""
    if not page or page.get("missing") or page.get("invalid") or "disambiguation" in (page.get("pageprops") or {}):
        return False
    description = page.get("description") or ""
    if not DESCRIPTIONS[kind].search(description):
        return False
    team_name = (team.get("name") or "").lower()
    if "women" in description.lower() and "women" not in team_name and "femen" not in team_name:
        return False
    intro = (page.get("extract") or "").lower()
    if kind == "national":
        return bool(intro)
    founded = team.get("founded")
    if founded and str(founded) in intro:
        return True
    venue_words = [w for w in re.findall(r"\w+", (team.get("venue") or "").lower()) if len(w) >= 4 and w not in _GENERIC_VENUE]
    return any(re.search(rf"\b{re.escape(w)}\b", intro) for w in venue_words)


def _resolve(query: dict[str, Any], title: str) -> str:
    for key in ("normalized", "redirects"):
        for step in query.get(key) or []:
            if step.get("from") == title:
                title = step.get("to") or title
    return title


async def _pages(wiki: WikipediaProvider, titles: list[str]) -> list[dict[str, Any]]:
    """The pages for `titles` (redirects followed), in the order asked for."""
    if not titles:
        return []
    body = await wiki.query(
        {
            "titles": "|".join(titles),
            "redirects": 1,
            "prop": "description|pageprops|extracts",
            "ppprop": "disambiguation",
            "exintro": 1,
            "explaintext": 1,
            "exlimit": "max",
        }
    )
    query = (body or {}).get("query") or {}
    by_title = {p.get("title"): p for p in query.get("pages") or []}
    out = []
    for t in titles:
        page = by_title.get(_resolve(query, t))
        if page and page not in out:
            out.append(page)
    return out


async def _search(wiki: WikipediaProvider, text: str) -> list[str]:
    body = await wiki.query({"list": "search", "srsearch": text, "srlimit": 3, "srnamespace": 0})
    return [r["title"] for r in ((body or {}).get("query") or {}).get("search") or [] if r.get("title")]


async def _lists(wiki: WikipediaProvider, title: str) -> dict[str, str]:
    wanted = {kind: pattern.format(title=title) for kind, pattern in LIST_ARTICLES.items()}
    body = await wiki.query({"titles": "|".join(wanted.values()), "redirects": 1, "prop": "info"})
    query = (body or {}).get("query") or {}
    found = {p.get("title") for p in query.get("pages") or [] if not p.get("missing") and not p.get("invalid")}
    return {kind: _resolve(query, t) for kind, t in wanted.items() if _resolve(query, t) in found}


async def find_page(wiki: WikipediaProvider, team: dict[str, Any], kind: str = "club") -> dict[str, Any] | None:
    """The verified page for a team, or None: exact names first, then a search."""
    for page in await _pages(wiki, candidates(team, kind)):
        if verified(page, team, kind):
            return page
    suffix = "national football team" if kind == "national" else "football club"
    found = [t for t in await _search(wiki, f"{team.get('name')} {suffix}")]
    for page in await _pages(wiki, found):
        if verified(page, team, kind):
            return page
    return None


def stored_page(team_id: int) -> dict[str, Any] | None:
    try:
        rows = supabase.table("club_wiki_pages").select("*").eq("team_id", team_id).limit(1).execute().data or []
    except Exception as exc:  # table not created yet: check again each time
        logger.info("Club wiki: mapping table unavailable (%s)", type(exc).__name__)
        return None
    return rows[0] if rows else None


def save_page(row: dict[str, Any]) -> None:
    try:
        supabase.table("club_wiki_pages").upsert(row, on_conflict="team_id").execute()
    except Exception as exc:
        logger.warning("Club wiki: could not save the mapping (%s)", type(exc).__name__)


def _recent(checked_at: Any) -> bool:
    try:
        when = datetime.fromisoformat(str(checked_at).replace("Z", "+00:00"))
    except ValueError:
        return False
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    return datetime.now(timezone.utc) - when < RECHECK_UNSUPPORTED


async def club_page(wiki: WikipediaProvider, team: dict[str, Any]) -> dict[str, Any] | None:
    """{title, page_id, lists} for a club, from the stored mapping or a fresh, verified lookup."""
    row = await run_in_threadpool(stored_page, team["id"])
    if row and row.get("status") == "supported":
        return row
    if row and row.get("status") == "unsupported" and _recent(row.get("checked_at")):
        return None
    page = await find_page(wiki, team)
    now = datetime.now(timezone.utc).isoformat()
    if page is None:
        logger.info("Club wiki: no verified page for team %s (%s)", team["id"], team.get("name"))
        await run_in_threadpool(save_page, {"team_id": team["id"], "status": "unsupported", "checked_at": now})
        return None
    row = {
        "team_id": team["id"],
        "status": "supported",
        "title": page["title"],
        "page_id": page.get("pageid"),
        "description": page.get("description"),
        "lists": await _lists(wiki, page["title"]),
        "checked_at": now,
    }
    await run_in_threadpool(save_page, row)
    return row


# -- articles and chunks ---------------------------------------------------------------


async def article(wiki: WikipediaProvider, cache: ApiCache, title: str) -> dict[str, Any]:
    """{title, revid, timestamp, text}, cached for 7 days."""

    async def fetch() -> dict[str, Any]:
        body = await wiki.query(
            {
                "titles": title,
                "redirects": 1,
                "prop": "extracts|revisions",
                "explaintext": 1,
                "exsectionformat": "wiki",
                "rvprop": "ids|timestamp",
            }
        )
        pages = ((body or {}).get("query") or {}).get("pages") or []
        page = pages[0] if pages else {}
        rev = (page.get("revisions") or [{}])[0]
        if page.get("missing") or not page.get("extract") or not rev.get("revid"):
            raise LookupError(f"no article text for {title!r}")
        return {"title": page.get("title") or title, "revid": rev["revid"], "timestamp": rev.get("timestamp"), "text": page["extract"]}

    # Whole articles (often 50-200 KB) stay in the database cache only, not in process memory.
    res = await cache.get_or_fetch(f"wiki:article:{title}", wiki.name, ARTICLE_TTL, fetch, remember=False)
    return res.payload


_HEADING = re.compile(r"^(={2,6})\s*(.+?)\s*\1$")
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+")


def _pieces(paragraph: str) -> list[str]:
    if len(paragraph) <= SPLIT_CHARS:
        return [paragraph]
    out, current = [], ""
    for sentence in _SENTENCE_END.split(paragraph):
        if current and len(current) + len(sentence) + 1 > SPLIT_CHARS:
            out.append(current)
            current = sentence
        else:
            current = f"{current} {sentence}".strip()
    return out + ([current] if current else [])


def chunk_article(art: dict[str, Any], kind: str = "main") -> list[dict[str, Any]]:
    """Split plain article text into chunks: {id, label, section, text, article, order}.
    Ids are "<prefix>:<section path>#<n>", e.g. "sec:History/Early years#2"."""
    prefix, list_label = PREFIX[kind], LIST_LABELS.get(kind)
    chunks: list[dict[str, Any]] = []
    path: list[tuple[int, str]] = []
    counts: dict[str, int] = {}
    buffer: list[str] = []

    def emit(text: str) -> None:
        names = [name for _, name in path] or ["Introduction"]
        section = "/".join(names)
        counts[section] = counts.get(section, 0) + 1
        label = f"{list_label} – {names[-1]}" if list_label and path else (list_label or names[-1])
        chunks.append({
            "id": f"{prefix}:{section}#{counts[section]}",
            "label": f"Wikipedia: {label}",
            "section": section,
            "text": text,
            "article": art["title"],
            "order": len(chunks),
        })  # fmt: skip

    def flush() -> None:
        if buffer:
            emit(" ".join(buffer))
            buffer.clear()

    for raw in art["text"].splitlines():
        line = " ".join(raw.split())
        heading = _HEADING.match(line)
        if heading:
            flush()
            level = len(heading.group(1))
            path = [p for p in path if p[0] < level] + [(level, heading.group(2))]
            continue
        if not line or any(name.lower() in SKIP_SECTIONS for _, name in path):
            continue
        for piece in _pieces(line):
            if buffer and len(" ".join(buffer)) + len(piece) > CHUNK_CHARS:
                flush()
            buffer.append(piece)
            if len(" ".join(buffer)) >= CHUNK_CHARS:
                flush()
    flush()
    return chunks


# -- choosing chunks for a question ----------------------------------------------------

# Topics: words in an English or Bangla question -> words to look for in sections and text,
# and the list article that may help. Bangla questions can only match through these.
TOPICS: dict[str, dict[str, Any]] = {
    "legends": {
        "ask": ["legend", "greatest", "best player", "icon", "famous player", "star", "কিংবদন্তি", "সেরা খেলোয়াড়", "তারকা", "বিখ্যাত খেলোয়াড়"],
        "find": ["legend", "greatest", "ballon d'or", "iconic", "retired", "notable", "players", "captain", "best"],
        "lists": [],
    },
    "scorers": {
        "ask": ["top scorer", "scorer", "most goals", "goalscorer", "goals", "গোলদাতা", "সবচেয়ে বেশি গোল", "গোল"],
        "find": ["top scorer", "goalscorer", "all-time", "goals", "record", "scorer"],
        "lists": ["records"],
    },
    "appearances": {
        "ask": ["appearances", "most games", "most matches", "সবচেয়ে বেশি ম্যাচ"],
        "find": ["appearances", "record", "all-time"],
        "lists": ["records"],
    },
    "honours": {
        "ask": ["honour", "honor", "trophy", "trophies", "title", "titles", "won", "cup", "silverware", "achievement",
                "শিরোপা", "ট্রফি", "সাফল্য", "সম্মান", "জিতেছে", "অর্জন"],
        "find": ["honours", "honors", "trophies", "titles", "won", "champions", "league", "cup", "treble", "double", "record"],
        "lists": [],
    },
    "memorable": {
        "ask": ["memorable", "famous match", "greatest match", "best match", "biggest win", "comeback", "final",
                "স্মরণীয়", "ফাইনাল", "বিখ্যাত ম্যাচ", "সেরা ম্যাচ"],
        "find": ["final", "victory", "defeat", "comeback", "famous", "historic", "won", "beat"],
        "lists": [],
    },
    "coaches": {
        "ask": ["coach", "manager", "trainer", "কোচ", "ম্যানেজার", "প্রশিক্ষক"],
        "find": ["manager", "coach", "appointed", "managers", "coaches"],
        "lists": [],
    },
    "founding": {
        "ask": ["founded", "founder", "origin", "established", "began", "formed", "প্রতিষ্ঠা", "প্রতিষ্ঠাতা", "শুরু"],
        "find": ["founded", "founder", "established", "formed", "history", "foundation"],
        "lists": [],
    },
    "stadium": {
        "ask": ["stadium", "ground", "venue", "arena", "home ground", "স্টেডিয়াম", "মাঠ", "ভেন্যু"],
        "find": ["stadium", "ground", "capacity", "opened", "built", "grounds"],
        "lists": [],
    },
    "rivalry": {
        "ask": ["rival", "rivalry", "derby", "clasico", "clásico", "প্রতিদ্বন্দ্বী", "ডার্বি"],
        "find": ["rival", "rivalry", "derby", "clásico"],
        "lists": [],
    },
    "seasons": {
        "ask": ["season", "best season", "মৌসুম"],
        "find": ["season"],
        "lists": ["seasons"],
    },
    "history": {"ask": ["history", "ইতিহাস"], "find": ["history"], "lists": []},
}  # fmt: skip

_STOP = {
    "the", "and", "for", "who", "what", "when", "where", "which", "how", "was", "were", "are", "is", "did", "does", "has",
    "have", "had", "club", "club's", "clubs", "their", "they", "them", "with", "from", "this", "that", "most", "ever",
    "about", "tell", "there", "been", "into", "its", "it's", "you", "your", "our", "all", "any", "some", "biggest",
}  # fmt: skip


def _nfc(text: str) -> str:
    return unicodedata.normalize("NFC", text)


def topics_for(question: str) -> list[str]:
    q = _nfc(question).lower()
    return [name for name, topic in TOPICS.items() if any(_nfc(word) in q for word in topic["ask"])]


def lists_for(question: str) -> list[str]:
    return list(dict.fromkeys(kind for name in topics_for(question) for kind in TOPICS[name]["lists"]))


def _words(question: str, team: dict[str, Any]) -> list[str]:
    club = {w for w in re.findall(r"[a-zà-ÿ0-9']+", " ".join(str(team.get(k) or "") for k in ("name", "short_name")).lower())}
    return [w for w in re.findall(r"[a-zà-ÿ0-9']+", question.lower()) if len(w) >= 3 and w not in _STOP and w not in club]


def select_chunks(chunks: list[dict[str, Any]], question: str, team: dict[str, Any]) -> list[dict[str, Any]]:
    """The most relevant chunks (at most MAX_CHUNKS and MAX_CHARS), in article order.
    With no match at all, the opening of the article (so the AI can say it isn't there)."""
    words = _words(question, team)
    finds = [term for name in topics_for(question) for term in TOPICS[name]["find"]]

    def score(chunk: dict[str, Any]) -> float:
        text, section = chunk["text"].lower(), chunk["section"].lower()
        s = sum(min(text.count(w), 3) for w in words)
        s += sum(2 * min(text.count(t), 3) for t in finds)
        s += 4 * sum(1 for t in set(words) | set(finds) if t in section)
        return s + (0.5 if section == "introduction" else 0)

    scored = sorted(((score(c), c["order"], c) for c in chunks), key=lambda x: (-x[0], x[1]))
    picked, size = [], 0
    for s, _, chunk in scored:
        if s < 1 or len(picked) >= MAX_CHUNKS:
            break
        if size + len(chunk["text"]) > MAX_CHARS:
            continue
        picked.append(chunk)
        size += len(chunk["text"])
    if not picked:
        picked = [c for c in chunks if c["section"] == "Introduction"][:3]
    return sorted(picked, key=lambda c: (c["article"] != (chunks[0]["article"] if chunks else ""), c["order"]))
