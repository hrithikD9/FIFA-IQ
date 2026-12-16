"""Import the legends in data/legends.json from Wikidata, Wikipedia and Wikimedia Commons.

    cd backend && venv/bin/python -m scripts.legends_import [--force] [--only Q615,Q12897]

Offline tool: the app never calls these sites on a page load. Writes one file per
player to data/legends/<QID>.json and skips players whose Wikidata item and English
Wikipedia article haven't changed since the last import (unless --force). Uses the
app's Wikipedia User-Agent, one request at a time with a 1 s pause, and logs every
failure; a failed player keeps the file from the previous run.

Sources:
- Wikidata: names, birth and death, citizenship, height, positions, clubs and national
  teams (P54) with years, caps and goals, individual awards (P166) with years, nicknames.
- English Wikipedia: the infobox's senior career (career span and comebacks) and first
  position, the Honours section's link, and the summary (bio). Bengali summary if any.
- Wikimedia Commons: the Wikidata image (P18) as portrait and up to 6 photos from the
  player's Commons category, only under CC0, CC BY, CC BY-SA or public domain.
Team honours are never imported: only the curated list in legends.json (Messi) is used.
"""

from __future__ import annotations

import argparse
import html
import json
import logging
import re
import sys
import time
import urllib.parse
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Iterable

import httpx

from app.services.providers import WIKIPEDIA_USER_AGENT

logger = logging.getLogger("legends_import")

IMPORT_VERSION = 5  # bump when the output format or the rules change: every player is redone
DATA = Path(__file__).resolve().parent.parent / "data"
LIST_FILE, OUT_DIR = DATA / "legends.json", DATA / "legends"
WIKIDATA, COMMONS = "https://www.wikidata.org/w/api.php", "https://commons.wikimedia.org/w/api.php"
PAUSE_SECONDS = 1.0
MAX_PHOTOS = 6
COMEBACK_GAP_YEARS = 3  # a senior spell starting more than this after the previous one ended is a comeback
MEDIA_MAX_AGE_DAYS = 30  # photos and their licences are checked again after this

FOOTBALLER, MALE = "Q937857", "Q6581097"
NATIONAL_TEAM_TYPES = {"Q6979593", "Q1194951", "Q23847779", "Q23904673", "Q23901137", "Q23905105", "Q23901123", "Q23759293"}
NOT_FIRST_TEAM_TYPES = {"Q2412834", "Q134468886", "Q2312838"}  # reserve team, football academy, sports school
RESERVE_NAME = re.compile(
    r"^Sevilla Atlético$|\s(II|III|B|C)$|\b(Youth|Academy|Reserves?|Juvenil|Primavera|Castilla|Atlètic|U-?\d{2}|Under-\d{2})\b", re.I
)
NOT_SENIOR_NATIONAL = re.compile(
    r"under-|U-?\d\d|olympic|\bB\b|beach|futsal|amateur|Catalonia|Basque|Galicia|Andalusia|United Kingdom|Great Britain", re.I
)
NATION_NAME = re.compile(r"\s*(men's\s+)?national\s+(association\s+)?(football|soccer)\s+team.*$", re.I)
CONFEDERATIONS = {"Q35572": "Europe", "Q58733": "South America", "Q168360": "Africa", "Q83276": "Asia",
                  "Q160549": "North and Central America", "Q166570": "Oceania"}  # fmt: skip
POSITION_GROUPS = (
    ("Goalkeeper", r"goal ?keeper"),
    ("Defender", r"defender|centre[- ]back|center[- ]back|full[- ]back|sweeper|wing[- ]back|libero|left[- ]back|right[- ]back|stopper"),
    ("Midfielder", r"midfield|wing[- ]half|half[- ]back|playmaker|regista|inside forward"),
    ("Forward", r"forward|striker|winger|outside (left|right)|centre[- ]forward"),
)
# Commons licence codes (extmetadata "License") accepted as clearly free: CC0, CC BY, CC BY-SA, public domain.
FREE_LICENCE = re.compile(r"^(cc0|cc-by-\d|cc-by-sa-\d|pd\b|pd-|public domain)", re.I)
IMAGE_FILE = re.compile(r"\.(jpe?g|png|webp)$", re.I)
# Commons "Restrictions" that don't limit showing a photo to identify its subject (personality rights,
# a club crest on a shirt). Any other restriction: skipped.
ALLOWED_RESTRICTIONS = {"personality", "trademarked"}
# File names that are clearly not a photo of the player himself.
NOT_A_PLAYER_PHOTO = re.compile(
    r"graffiti|mural|statue|wax|stamp|signature|autograph|logo|poster|sticker|coin|banknote|tattoo|shirt|jersey|"
    r"boots?\b|ticket|card|store|shop|grave|tomb|museum|street|avenue|plaque|painting|drawing|caricature|cake|tv boy|"
    r"firma|plate|casa\b|house|birthplace|acta\b|document|libro|book|cover|yawn",
    re.I,
)
WIKI_LINK = re.compile(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]")
YEAR = re.compile(r"(?<!\d)(1[89]\d\d|20\d\d)(?!\d)")


# -- pure helpers (tested offline) -----------------------------------------------------------
def position_group(text: str | None) -> str | None:
    for name, pattern in POSITION_GROUPS:
        if re.search(pattern, text or "", re.I):
            return name
    return None


def unwrap(value: str) -> str:
    """Wikitext field value without comments, refs and simple wrapping templates."""
    value = re.sub(r"<!--.*?-->|<ref[^>]*/>|<ref[^>]*>.*?</ref>", "", value, flags=re.S)
    value = re.sub(r"\{\{0\}\}|&nbsp;", " ", value)
    return re.sub(r"\{\{(?:nowrap|nobr|small)\|([^{}]*)\}\}", r"\1", value, flags=re.I)


def mask_pipes(wikitext: str) -> str:
    """Pipes inside [[links]], and inside any template other than an infobox, turned into NUL, so a bare |
    always starts an infobox field (infoboxes often put several fields on one line: | years1 = 1981–1984 |clubs1 = …,
    and one can be embedded in another: | module = {{Infobox football biography …)."""
    out, links, infobox = [], 0, []  # infobox: for each open template, whether it is an infobox
    for i, ch in enumerate(wikitext):
        pair = wikitext[i : i + 2]
        if pair == "[[":
            links += 1
        elif pair == "]]" and links:
            links -= 1
        elif pair == "{{":
            infobox.append(wikitext[i + 2 : i + 12].strip().lower().startswith("infobox"))
        elif pair == "}}" and infobox:
            infobox.pop()
        out.append("\0" if ch == "|" and (links or (infobox and not infobox[-1])) else ch)
    return "".join(out)


def infobox_fields(wikitext: str, prefix: str) -> dict[str, str]:
    found = re.finditer(rf"\|\s*{prefix}(\d+)\s*=([^|\n]*)", mask_pipes(wikitext))
    return {m.group(1): unwrap(m.group(2).replace("\0", "|")) for m in found}


def senior_spells(wikitext: str) -> list[dict[str, Any]]:
    """Senior career rows of the infobox (years1/clubs1 …), reserve sides left out, oldest first."""
    years, clubs = infobox_fields(wikitext, "years"), infobox_fields(wikitext, "clubs")
    out = []
    for n, raw in years.items():
        club = WIKI_LINK.sub(r"\1", clubs.get(n, "")).replace("→", " ").replace("(loan)", " ").replace("'''", " ").strip()
        club = re.sub(r"\s+", " ", club)
        if not club or RESERVE_NAME.search(club):
            continue
        found = [int(y) for y in YEAR.findall(raw)]
        if not found:
            continue
        open_end = len(found) == 1 and bool(re.search(r"[–-]\s*(present)?\s*$", raw.strip()))
        out.append({"club": club, "start": found[0], "end": None if open_end else found[-1]})
    return sorted(out, key=lambda s: (s["start"], s["end"] or 9999))


def career(spells: list[dict[str, Any]], this_year: int) -> dict[str, Any]:
    """Main senior career and comebacks. The main career ends at the first spell that starts
    more than COMEBACK_GAP_YEARS after every earlier spell ended; it and later spells are comebacks."""
    main: list[dict[str, Any]] = []
    comebacks: list[dict[str, Any]] = []
    reached = None  # the latest year the main career reached so far
    for s in spells:
        end = s["end"] if s["end"] is not None else this_year
        if comebacks or (reached is not None and s["start"] - reached > COMEBACK_GAP_YEARS):
            comebacks.append(s)
            continue
        main.append(s)
        reached = end if reached is None else max(reached, end)
    if not main:
        return {"first": None, "last": None, "present": False, "decades": [], "comebacks": comebacks}
    present = any(s["end"] is None for s in main) and max(main, key=lambda s: (s["start"], s["end"] or 9999))["end"] is None
    years: set[int] = set()
    for s in main:
        years.update(range(s["start"], (s["end"] if s["end"] is not None else this_year) + 1))
    return {
        "first": min(s["start"] for s in main),
        "last": None if present else max(s["end"] for s in main if s["end"] is not None),
        "present": present,
        "decades": sorted({y // 10 * 10 for y in years}),
        "comebacks": comebacks,
    }


def infobox_full_name(wikitext: str) -> str | None:
    """The infobox's full_name, without links, refs and templates."""
    m = re.search(r"\|\s*full_?name\s*=([^|\n]*)", mask_pipes(wikitext))
    if not m:
        return None
    raw = WIKI_LINK.sub(r"\1", unwrap(m.group(1).replace("\0", "|")))
    return plain(re.sub(r"\{\{[^{}]*\}\}|<br\s*/?>|'''", " ", raw))


def infobox_position(wikitext: str) -> str | None:
    m = re.search(r"^\s*\|\s*position\s*=(.+)$", wikitext, re.M)
    if not m:
        return None
    raw = WIKI_LINK.sub(r"\1", unwrap(m.group(1)))
    raw = re.sub(r"\{\{(?:plainlist|flatlist|hlist)\|?|\}\}|\*", " ", raw, flags=re.I).strip()
    first = re.split(r"<br|,|/|;|\band\b|\n", raw)[0].strip(" '[]")
    return first or None


def honours_anchor(wikitext: str) -> str | None:
    """The 'Honours' heading's anchor, if the article has one."""
    m = re.search(r"^==\s*(Honours|Honors|Titles and honours|Achievements)\s*==\s*$", wikitext, re.M)
    return m.group(1).replace(" ", "_") if m else None


def free_licence(code: str | None, short_name: str | None = None) -> bool:
    """CC0, CC BY, CC BY-SA or public domain, and nothing else (GFDL-only, FAL, unknown: skipped)."""
    return bool(FREE_LICENCE.match(code or "") or FREE_LICENCE.match((short_name or "").replace(" ", "-").lower()))


def plain(value: str | None) -> str | None:
    """Commons extmetadata HTML as plain text ("Unknown author Unknown author" -> "Unknown author")."""
    if not value:
        return None
    text = html.unescape(re.sub(r"<[^>]+>", " ", value))
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"^(.+?)\s+\1$", r"\1", text)
    return text or None


def restrictions_ok(value: str | None) -> bool:
    return {r for r in (value or "").split("|") if r} <= ALLOWED_RESTRICTIONS


FOOTBALL_CONTEXT = re.compile(r"\b(v|vs\.?|versus|against|match|game|final|cup|copa|league|liga|fifa|uefa|training|stadium|estadio)\b", re.I)


def photo_candidates(files: list[str], teams: list[str], exclude: str | None) -> list[str]:
    """Files that look like photos of the player: match photos (a club or national team of his,
    or football words, in the name) first, otherwise in the order found."""
    team_words = {w.lower() for t in teams for w in re.findall(r"[^\W\d_]{4,}", t or "") if w.lower() not in {"club", "football", "national", "team"}}
    seen, keep = set(), []
    for f in files:
        if f != exclude and f not in seen and not NOT_A_PLAYER_PHOTO.search(f):
            seen.add(f)
            keep.append(f)

    def score(f: str) -> int:
        low = f.lower()
        return -(2 * any(w in low for w in team_words) + bool(FOOTBALL_CONTEXT.search(f)))

    return sorted(keep, key=score)  # stable: ties keep the search order


def wiki_url(title: str, lang: str = "en", anchor: str | None = None) -> str:
    url = f"https://{lang}.wikipedia.org/wiki/{urllib.parse.quote(title.replace(' ', '_'))}"
    return f"{url}#{anchor}" if anchor else url


def up_to_date(previous: dict[str, Any] | None, wikidata_revid: int, enwiki_revid: int | None, today: date) -> bool:
    if not previous or previous.get("import_version") != IMPORT_VERSION:
        return False
    if previous.get("revisions") != {"wikidata": wikidata_revid, "enwiki": enwiki_revid}:
        return False
    checked = previous.get("media_checked")
    return bool(checked) and (today - date.fromisoformat(checked)).days < MEDIA_MAX_AGE_DAYS


# -- Wikidata statements -----------------------------------------------------------------------
def _value(snak: dict[str, Any]) -> Any:
    return (snak.get("datavalue") or {}).get("value")


def claim_ids(entity: dict[str, Any], prop: str) -> list[str]:
    out = []
    for c in entity.get("claims", {}).get(prop, []):
        if c.get("rank") == "deprecated":
            continue
        v = _value(c["mainsnak"])
        if isinstance(v, dict) and "id" in v:
            out.append(v["id"])
    return out


def wd_time(snak: dict[str, Any]) -> tuple[int | None, str | None]:
    """(year, ISO date when precise to the day)."""
    v = _value(snak)
    if not isinstance(v, dict) or not str(v.get("time", "")).startswith("+"):
        return None, None
    t = v["time"]
    year = int(t[1:5])
    exact = t[1:11] if v.get("precision", 0) >= 11 and t[6:8] != "00" and t[9:11] != "00" else None
    return year, exact


def qualifier(claim: dict[str, Any], prop: str) -> dict[str, Any] | None:
    q = claim.get("qualifiers", {}).get(prop)
    return q[0] if q else None


def qualifier_year(claim: dict[str, Any], prop: str) -> int | None:
    q = qualifier(claim, prop)
    return wd_time(q)[0] if q else None


def qualifier_years(claim: dict[str, Any], prop: str) -> list[int]:
    """Every year among a qualifier's values (one award statement can carry several years)."""
    years = (wd_time(q)[0] for q in claim.get("qualifiers", {}).get(prop, []) if _value(q))
    return sorted({y for y in years if y})


def qualifier_amount(claim: dict[str, Any], prop: str) -> int | None:
    q = qualifier(claim, prop)
    v = _value(q) if q else None
    try:
        return int(float(v["amount"])) if isinstance(v, dict) and "amount" in v else None
    except (TypeError, ValueError):
        return None


def label(entity: dict[str, Any] | None, fallback: str | None = None) -> str | None:
    labels = (entity or {}).get("labels", {})
    return (labels.get("en") or labels.get("mul") or {}).get("value") or fallback


def display_name(enwiki_title: str | None, entity: dict[str, Any] | None) -> str | None:
    """The English Wikipedia title without its disambiguation ("Xavi (footballer, born 1980)" → "Xavi");
    Wikidata's label only when there is no article."""
    return re.sub(r"\s*\([^()]*\)$", "", enwiki_title) if enwiki_title else label(entity)


def height_cm(entity: dict[str, Any]) -> int | None:
    for c in entity.get("claims", {}).get("P2048", []):
        v = _value(c["mainsnak"])
        if not isinstance(v, dict):
            continue
        amount, unit = float(v["amount"]), v.get("unit", "")
        if unit.endswith("/Q11573"):  # metre
            return round(amount * 100)
        if unit.endswith("/Q174728"):  # centimetre
            return round(amount)
    return None


def monolingual(entity: dict[str, Any], prop: str) -> list[str]:
    out = []
    for c in entity.get("claims", {}).get(prop, []):
        v = _value(c["mainsnak"])
        if isinstance(v, dict) and v.get("text") and v["text"] not in out:
            out.append(v["text"])
    return out


# -- network ---------------------------------------------------------------------------------------
class Wikimedia:
    """One request at a time, PAUSE_SECONDS apart, with a few retries."""

    def __init__(self, client: httpx.Client | None = None, pause: float = PAUSE_SECONDS) -> None:
        self.client = client or httpx.Client(timeout=60.0, headers={"User-Agent": WIKIPEDIA_USER_AGENT}, follow_redirects=True)
        self.pause = pause
        self.requests = 0
        self._last = 0.0

    def get(self, url: str, params: dict[str, Any] | None = None, tries: int = 4) -> Any:
        for attempt in range(tries):
            wait = self._last + self.pause * (1 + 3 * attempt) - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            self._last = time.monotonic()
            self.requests += 1
            try:
                resp = self.client.get(url, params=params)
                if resp.status_code == 404:
                    return None
                if resp.status_code in (429, 500, 502, 503, 504):
                    raise httpx.HTTPStatusError("retryable", request=resp.request, response=resp)
                resp.raise_for_status()
                return resp.json()
            except (httpx.HTTPError, ValueError) as exc:
                if attempt == tries - 1:
                    raise
                logger.info("retrying %s (%s)", url, exc)
        return None

    def entities(self, ids: Iterable[str], props: str) -> dict[str, Any]:
        ids, out = sorted(set(ids)), {}
        for i in range(0, len(ids), 50):
            data = self.get(WIKIDATA, {"action": "wbgetentities", "ids": "|".join(ids[i:i + 50]), "props": props,
                                       "languages": "en|mul", "format": "json"})  # fmt: skip
            out.update((data or {}).get("entities", {}))
        return out

    def wikitext(self, titles: list[str]) -> dict[str, dict[str, Any]]:
        """{title: {"revid", "text"}} for English Wikipedia articles (redirects followed)."""
        out: dict[str, dict[str, Any]] = {}
        for i in range(0, len(titles), 20):
            data = self.get("https://en.wikipedia.org/w/api.php", {
                "action": "query", "prop": "revisions", "rvprop": "ids|content", "rvslots": "main", "redirects": 1,
                "titles": "|".join(titles[i:i + 20]), "format": "json", "formatversion": 2})  # fmt: skip
            for page in (data or {}).get("query", {}).get("pages", []):
                rev = (page.get("revisions") or [{}])[0]
                out[page["title"]] = {"revid": rev.get("revid"), "text": rev.get("slots", {}).get("main", {}).get("content", "")}
        return out

    def summary(self, title: str, lang: str = "en") -> dict[str, Any] | None:
        data = self.get(f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(title.replace(' ', '_'), safe='')}")
        if not data or data.get("type") == "disambiguation" or not data.get("extract"):
            return None
        return {"text": data["extract"], "url": ((data.get("content_urls") or {}).get("desktop") or {}).get("page") or wiki_url(title, lang),
                "title": data.get("title") or title, "licence": "CC BY-SA 4.0"}  # fmt: skip

    def depicting(self, qid: str, limit: int = 50) -> list[str]:
        """Commons files whose structured data says they depict this person (P180)."""
        data = self.get(COMMONS, {"action": "query", "list": "search", "srnamespace": 6, "srlimit": limit,
                                  "srsearch": f"haswbstatement:P180={qid} filetype:bitmap", "format": "json"})  # fmt: skip
        return [h["title"] for h in (data or {}).get("query", {}).get("search", []) if IMAGE_FILE.search(h["title"])]

    def category_files(self, category: str, limit: int = 100) -> list[str]:
        data = self.get(COMMONS, {"action": "query", "list": "categorymembers", "cmtitle": f"Category:{category}",
                                  "cmtype": "file", "cmlimit": limit, "format": "json", "formatversion": 2})  # fmt: skip
        return [m["title"] for m in (data or {}).get("query", {}).get("categorymembers", []) if IMAGE_FILE.search(m["title"])]

    def media(self, files: list[str], width: int) -> list[dict[str, Any]]:
        """Licensed images only, in the order given, with author, licence and source page."""
        out = []
        for i in range(0, len(files), 50):
            data = self.get(COMMONS, {"action": "query", "prop": "imageinfo", "titles": "|".join(files[i:i + 50]),
                                      "iiprop": "url|extmetadata|mime|size", "iiurlwidth": width, "format": "json", "formatversion": 2})  # fmt: skip
            by_title = {p["title"]: p for p in (data or {}).get("query", {}).get("pages", [])}
            norm = {n["from"]: n["to"] for n in (data or {}).get("query", {}).get("normalized", [])}
            for f in files[i:i + 50]:
                page = by_title.get(norm.get(f, f))
                info = ((page or {}).get("imageinfo") or [{}])[0]
                meta = {k: (v or {}).get("value") for k, v in (info.get("extmetadata") or {}).items()}
                if not info.get("thumburl") or not free_licence(meta.get("License"), meta.get("LicenseShortName")):
                    continue
                if not restrictions_ok(meta.get("Restrictions")) or info.get("mime") not in ("image/jpeg", "image/png", "image/webp"):
                    continue
                out.append({
                    "file": page["title"],
                    "url": info["thumburl"],
                    "width": info.get("thumbwidth"),
                    "height": info.get("thumbheight"),
                    "author": plain(meta.get("Artist")) or "Unknown author",
                    "licence": meta.get("LicenseShortName") or meta.get("License"),
                    "licence_url": meta.get("LicenseUrl"),
                    "source": info.get("descriptionurl"),
                    "caption": plain(meta.get("ImageDescription")),
                    "restrictions": [r for r in (meta.get("Restrictions") or "").split("|") if r],
                })
        return out


# -- one player ---------------------------------------------------------------------------------
def build_player(entry: dict[str, Any], entity: dict[str, Any], refs: dict[str, Any], article: dict[str, Any] | None,
                 enwiki_title: str | None, net: Wikimedia | None, today: date, goat: bool) -> dict[str, Any]:  # fmt: skip
    """The stored record. With net=None no requests are made (bios and media left empty)."""
    claims = entity.get("claims", {})
    qid = entity["id"]
    sitelinks = entity.get("sitelinks", {})
    wikitext = (article or {}).get("text", "")

    def first_time(prop: str) -> tuple[int | None, str | None]:
        cs = claims.get(prop) or []
        return wd_time(cs[0]["mainsnak"]) if cs else (None, None)

    born_year, born = first_time("P569")
    died_year, died = first_time("P570")

    teams, nationals = [], []
    for c in claims.get("P54", []):
        if c.get("rank") == "deprecated":
            continue
        v = _value(c["mainsnak"])
        tid = v.get("id") if isinstance(v, dict) else None
        if not tid:
            continue
        team = refs.get(tid, {})
        kinds = set(claim_ids(team, "P31"))
        name = label(team, tid)
        row = {"qid": tid, "name": name, "start": qualifier_year(c, "P580"), "end": qualifier_year(c, "P582"),
               "apps": qualifier_amount(c, "P1350"), "goals": qualifier_amount(c, "P1351")}  # fmt: skip
        if kinds & NATIONAL_TEAM_TYPES or "national" in (name or "").lower():
            row["senior"] = not NOT_SENIOR_NATIONAL.search(name or "")
            row["name"] = NATION_NAME.sub("", name or "") or name
            nationals.append(row)
        else:
            row["first_team"] = not (kinds & NOT_FIRST_TEAM_TYPES) and not RESERVE_NAME.search(name or "")
            teams.append(row)
    teams.sort(key=lambda r: (r["start"] or 9999, r["end"] or 9999))
    nationals.sort(key=lambda r: (not r["senior"], r["start"] or 9999))

    # Nation: the senior national team with the most caps (a single senior team if caps are missing).
    senior = [n for n in nationals if n["senior"]]
    main_team = max(senior, key=lambda n: n["apps"] or 0) if senior and max(n["apps"] or 0 for n in senior) > 0 else None
    if main_team is None and len({n["qid"] for n in senior}) == 1:
        main_team = senior[0]
    nation = nation_code = continent = None
    if main_team:
        nation = main_team["name"]
        team = refs.get(main_team["qid"], {})
        continent = next((CONFEDERATIONS[c] for c in claim_ids(team, "P463") if c in CONFEDERATIONS), None)
        country = refs.get((claim_ids(team, "P1532") or claim_ids(team, "P17") or [""])[0], {})
        codes = monolingual_or_string(country, "P300") + monolingual_or_string(country, "P297")
        nation_code = next((c.lower() for c in codes if re.fullmatch(r"GB-(ENG|SCT|WLS|NIR)|[A-Z]{2}", c)), None)
        if continent is None:
            continent = next((label(refs.get(c)) for c in claim_ids(country, "P30")), None)

    awards = []
    for c in claims.get("P166", []):
        if c.get("rank") == "deprecated":
            continue
        v = _value(c["mainsnak"])
        name = label(refs.get(v["id"])) if isinstance(v, dict) and v.get("id") else None
        if not name:  # an award Wikidata has no English name for: nothing to show
            continue
        for year in qualifier_years(c, "P585") or [None]:
            award = {"qid": v["id"], "name": name, "year": year, "source": f"https://www.wikidata.org/wiki/{qid}#P166"}
            if not any(a["qid"] == award["qid"] and a["year"] == award["year"] for a in awards):
                awards.append(award)
    awards.sort(key=lambda a: (a["year"] or 9999, a["name"] or ""))

    positions = [label(refs.get(p), p) for p in claim_ids(entity, "P413")]
    positions = [p for p in positions if p and p != "coach"]
    group = entry.get("position_group") or position_group(positions[0] if positions else None) or position_group(infobox_position(wikitext))

    spells = senior_spells(wikitext)
    span = career(spells, today.year)
    anchor = honours_anchor(wikitext)
    title = enwiki_title or sitelinks.get("enwiki", {}).get("title")
    record: dict[str, Any] = {
        "qid": qid,
        "goat": goat,
        "name": display_name(title, entity),
        "full_name": infobox_full_name(wikitext) or (monolingual(entity, "P1477") or [None])[0],
        "nicknames": monolingual(entity, "P1449"),
        "birth": {"date": born, "year": born_year, "place": label(refs.get((claim_ids(entity, "P19") or [""])[0]))},
        "death": {"date": died, "year": died_year, "place": label(refs.get((claim_ids(entity, "P20") or [""])[0]))} if died_year else None,
        "citizenship": [label(refs.get(c), c) for c in claim_ids(entity, "P27")],
        "height_cm": height_cm(entity),
        "positions": positions,
        "position_group": group,
        "nation": nation,
        "nation_code": nation_code,
        "continent": continent,
        "career": {"first": span["first"], "last": span["last"], "present": span["present"]},
        "decades": span["decades"],
        "comebacks": [{**s, "source": wiki_url(title) if title else None} for s in span["comebacks"]],
        "clubs": teams,
        "national_teams": nationals,
        "awards": awards,
        "honours": entry.get("honours") or [],  # curated only (legends.json), never imported
        "honours_url": wiki_url(title, anchor=anchor) if title and anchor else None,
        "bio": {"en": None, "bn": None},
        "portrait": None,
        "photos": [],
        "sources": [
            {"label": "Wikidata", "url": f"https://www.wikidata.org/wiki/{qid}", "licence": "CC0"},
            *([{"label": "Wikipedia", "url": wiki_url(title), "licence": "CC BY-SA 4.0"}] if title else []),
        ],
        "revisions": {"wikidata": entity.get("lastrevid"), "enwiki": (article or {}).get("revid")},
        "import_version": IMPORT_VERSION,
        "imported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "media_checked": None,
    }
    if entry.get("honours_checked"):
        record["sources"].append({"label": "Honours checked against Wikipedia", "url": entry["honours_checked"]["against"], "licence": "CC BY-SA 4.0"})
    if net is None:
        return record

    if title:
        record["bio"]["en"] = net.summary(title, "en")
    if sitelinks.get("bnwiki"):
        record["bio"]["bn"] = net.summary(sitelinks["bnwiki"]["title"], "bn")
    portrait_file = next((f"File:{_value(c['mainsnak'])}" for c in claims.get("P18", []) if isinstance(_value(c["mainsnak"]), str)), None)
    if portrait_file:
        found = net.media([portrait_file], 640)
        record["portrait"] = found[0] if found else None
    files = net.depicting(qid)
    category = next((_value(c["mainsnak"]) for c in claims.get("P373", []) if isinstance(_value(c["mainsnak"]), str)), None)
    if category and len(files) < MAX_PHOTOS * 2:
        files += net.category_files(category)
    teams_named = [t["name"] for t in teams + nationals]
    files = photo_candidates(files, teams_named, (record["portrait"] or {}).get("file"))
    record["photos"] = net.media(files[: MAX_PHOTOS * 4], 800)[:MAX_PHOTOS] if files else []
    record["media_checked"] = today.isoformat()
    return record


def monolingual_or_string(entity: dict[str, Any], prop: str) -> list[str]:
    out = []
    for c in entity.get("claims", {}).get(prop, []):
        v = _value(c["mainsnak"])
        if isinstance(v, str):
            out.append(v)
    return out


def check_identity(entity: dict[str, Any]) -> str | None:
    """Why this item can't be a legend here (not a male footballer), or None."""
    if FOOTBALLER not in claim_ids(entity, "P106"):
        return "not an association football player on Wikidata"
    if MALE not in claim_ids(entity, "P21"):
        return "not male on Wikidata"
    return None


# -- run ------------------------------------------------------------------------------------------
def load_list() -> list[dict[str, Any]]:
    data = json.loads(LIST_FILE.read_text(encoding="utf-8"))
    entries = [{**data["goat"], "goat": True}] + [{**e, "goat": False} for e in data["legends"]]
    qids = [e["qid"] for e in entries]
    if len(qids) != len(set(qids)):
        raise SystemExit("legends.json has duplicate QIDs")
    return entries


def run(force: bool = False, only: set[str] | None = None, net: Wikimedia | None = None, today: date | None = None) -> dict[str, Any]:
    today = today or date.today()
    net = net or Wikimedia()
    started = time.monotonic()
    entries = [e for e in load_list() if not only or e["qid"] in only]
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    people = net.entities([e["qid"] for e in entries], "claims|labels|sitelinks|info")
    titles = {e["qid"]: people.get(e["qid"], {}).get("sitelinks", {}).get("enwiki", {}).get("title") for e in entries}
    articles = net.wikitext([t for t in titles.values() if t])

    referenced: set[str] = set()
    for e in entries:
        ent = people.get(e["qid"], {})
        for prop in ("P54", "P166", "P413", "P19", "P20", "P27"):
            referenced.update(claim_ids(ent, prop))
    refs = net.entities(referenced, "claims|labels")
    countries = {c for t in refs.values() for c in claim_ids(t, "P1532") + claim_ids(t, "P17")} if refs else set()
    refs.update(net.entities(countries - set(refs), "claims|labels"))
    continents = {c for k in countries for c in claim_ids(refs.get(k, {}), "P30")}
    refs.update(net.entities(continents - set(refs), "labels"))

    stats: dict[str, Any] = {"imported": 0, "skipped": 0, "failed": [], "portraits": 0, "photos": 0, "missing": {}}
    for n, e in enumerate(entries, 1):
        qid, path = e["qid"], OUT_DIR / f"{e['qid']}.json"
        previous = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
        entity = people.get(qid)
        try:
            if not entity or "missing" in entity:
                raise ValueError("Wikidata item not found")
            problem = check_identity(entity)
            if problem:
                raise ValueError(problem)
            article = articles.get(titles[qid] or "")
            if not force and up_to_date(previous, entity.get("lastrevid"), (article or {}).get("revid"), today):
                record, stats["skipped"] = previous, stats["skipped"] + 1
                logger.info("[%d/%d] %s: up to date", n, len(entries), previous["name"])
            else:
                record = build_player(e, entity, refs, article, titles[qid], net, today, e["goat"])
                path.write_text(json.dumps(record, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
                stats["imported"] += 1
                logger.info("[%d/%d] %s: imported (portrait %s, %d photo(s))", n, len(entries), record["name"],
                            "yes" if record["portrait"] else "no", len(record["photos"]))  # fmt: skip
        except Exception as exc:  # keep going; the previous file (if any) stays
            stats["failed"].append({"qid": qid, "label": e.get("label"), "error": str(exc)})
            logger.warning("[%d/%d] %s (%s) failed: %s", n, len(entries), e.get("label"), qid, exc)
            record = previous
        if record:
            stats["portraits"] += bool(record.get("portrait"))
            stats["photos"] += len(record.get("photos") or [])
            for field, empty in missing_fields(record):
                if empty:
                    stats["missing"][field] = stats["missing"].get(field, 0) + 1
    stats["players"] = len(entries)
    stats["requests"] = net.requests
    stats["seconds"] = round(time.monotonic() - started, 1)
    return stats


def missing_fields(r: dict[str, Any]) -> list[tuple[str, bool]]:
    return [
        ("portrait", not r.get("portrait")),
        ("photos", not r.get("photos")),
        ("height", r.get("height_cm") is None),
        ("birth date (day)", not (r.get("birth") or {}).get("date")),
        ("birth place", not (r.get("birth") or {}).get("place")),
        ("nickname", not r.get("nicknames")),
        ("individual awards", not r.get("awards")),
        ("club years", any(c.get("start") is None for c in r.get("clubs") or [])),
        ("club apps", any(c.get("apps") is None for c in r.get("clubs") or [] if c.get("first_team"))),
        ("caps", not any(n.get("apps") for n in r.get("national_teams") or [] if n.get("senior"))),
        ("nation code (flag)", not r.get("nation_code")),
        ("continent", not r.get("continent")),
        ("career span", not (r.get("career") or {}).get("first")),
        ("English bio", not (r.get("bio") or {}).get("en")),
        ("Bengali bio", not (r.get("bio") or {}).get("bn")),
        ("honours link", not r.get("honours_url")),
    ]


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--force", action="store_true", help="redo every player, even if up to date")
    parser.add_argument("--only", help="comma-separated QIDs")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s", stream=sys.stdout)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    stats = run(force=args.force, only=set(args.only.split(",")) if args.only else None)
    print(json.dumps(stats, ensure_ascii=False, indent=1))
    if stats["failed"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
