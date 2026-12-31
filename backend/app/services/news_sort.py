"""What a headline is about, decided by clear words only: its topic, the clubs and the players it names, and what is left out.

No text of a source goes to an AI. If something isn't clear there is no topic, no club or no player: that is better than a wrong one.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

from app.services.football import normalize_name

TRANSFERS, MATCH, INJURIES, TEAM = "transfers", "match", "injuries", "team"

_LETTERS = str.maketrans({"ø": "o", "ł": "l", "đ": "d", "ı": "i", "ß": "ss", "æ": "ae", "’": "'", "‘": "'", "–": "-", "—": "-", "‑": "-"})


def fold(text: str | None) -> str:
    return normalize_name(text).translate(_LETTERS)


def _any(*patterns: str) -> re.Pattern[str]:
    return re.compile(rf"\b(?:{'|'.join(patterns)})\b")


# -- left out: our users are 14 and older --------------------------------------------------------------------------
_NOT_ODDS = _any("(?:against|defy|defies|defied|defying|beat|beats|beating) (?:all )?(?:the )?odds", "at odds")
_BETTING = _any(
    "odds", "bets?", "betting", "bettors?", "bet ?365", "wagers?", "wagering", "sports ?books?", "bookmakers?", "bookies?", "parlays?", "accumulators?", "accas?",
    "moneyline", "point spread", "over/under", "tipsters?", "punters?", "gambl\\w+", "casinos?", "draftkings", "fanduel", "betmgm", "paddy power", "william hill",
    "ladbrokes", "(?:promo|bonus|offer|referral) codes?", "free tips", "best tips",
)  # fmt: skip


def is_betting(*texts: str | None) -> bool:
    return any(_BETTING.search(_NOT_ODDS.sub(" ", fold(text).replace("-", " "))) for text in texts)


# -- women's football: in News, but not under the men's club -------------------------------------------------------
_WOMEN = _any(
    "wom[ae]n'?s?", "females?", "girls'?", "lionesses", "matildas", "wsl\\d?", "nwsl", "uwcl", "uswnt", "liga f", "femeni", "femenin[ao]", "femminile", "feminin[ea]?s?", "frauen",
    # The best known, for headlines that don't say it.
    "putellas", "bonmati", "graham hansen", "caroline hansen", "ewa pajor", "patri guijarro", "salma paralluelo", "mapi leon", "alessia russo", "leah williamson", "beth mead",
    "lucy bronze", "millie bright", "lauren james", "lauren hemp", "chloe kelly", "mary earps", "hannah hampton", "keira walsh", "georgia stanway", "ella toone", "sam kerr",
    "bunny shaw", "khadija shaw", "vivianne miedema", "ada hegerberg", "wendie renard", "kadidiatou diani", "alex morgan", "trinity rodman", "naomi girma", "sophia (?:smith|wilson)",
    "mallory swanson", "lindsey heaps", "linda caicedo", "emma hayes", "sarina wiegman", "sonia bompastor", "renee slegers",
)  # fmt: skip


def is_women(*texts: str | None) -> bool:
    return any(_WOMEN.search(fold(text).replace("-", " ")) for text in texts)


# -- the topic -----------------------------------------------------------------------------------------------------
# What only looks like a topic, and is taken out first.
_NOT_MEANT = [
    (re.compile(r"\b(?:shows?|showing|shown|no|good|bad|warning|worrying|early|positive|encouraging|first|clear|a|the) signs?\b"), " "),
    (re.compile(r"\bsign(?:s|ed)? (?:of|that|off)\b|\binsult to injury\b|\bgoals? (?:is |was |were )?ruled out\b"), " "),
    (re.compile(r"\binjury[- ]time\b"), "stoppage time"),
    # Reviews and awards look back at transfers: "Best players, worst signings", "Signing of the season", "Ranking every club's signings".
    (re.compile(r"\b(?:best|worst|top|greatest|smartest|favou?rite|flop) (?:[\w'-]+ ){0,2}(?:signings?|transfers)\b"), " "),
    (re.compile(r"\b(?:ranking|rating|grading|reviewing|ranked|rated|graded):? (?:[\w'-]+ ){0,4}(?:signings?|transfers)\b"), " "),
    (re.compile(r"\b(?:signings?|transfers?) (?:of the (?:season|year|month|window|summer|winter|decade)|ranked|rated|graded|reviewed)\b"), " "),
]
_TOPICS = {
    TRANSFERS: _any(
        "transfers?", "signs?", "signed", "(?:re-?)?signings?", "on loan", "loan (?:deal|move|spell|switch|offer)", "release clause", "buy-?out clause", "free agents?",
        "contract (?:extension|talks|offer|renewal)s?", "new (?:contract|deal)", "years?[- ](?:deal|contract)", "bids? for", "transfer window",
        "agree(?:s|d)? (?:a )?(?:deal|fee|terms)",
    ),
    MATCH: _any(
        r"(?<![\d-])\d-\d(?![\d-]| (?:day|week|month|year))", "beats?", "beaten", "defeats?", "defeated", "thrash(?:es|ed|ing)?", "held to a draw", "late winner",
        "stoppage[- ]time", "equali[sz]ers?", "hat-?\\s?tricks?", "player ratings", "(?:penalty )?shoot-?out", "knocked out of", "match report", "goalless", "comeback (?:win|draw)",
        "wins? (?:over|against|at)", "draws? (?:with|against|at)", "kick-?off",
    ),
    INJURIES: _any(
        "injur(?:y|ies|ed)", "ruled out (?:for|of|until)", "sidelined", "hamstring", "acl", "cruciate", "surgery", "fractur(?:e|es|ed)", "concussion", "torn",
        "broken (?:leg|ankle|foot|arm|hand|wrist|nose|toe|collarbone)", "(?:knee|ankle|calf|groin|thigh|muscle|back) (?:problem|issue|strain|scan)",
        "out for (?:the (?:season|year)|(?:\\w+ ){1,3}(?:weeks?|months?))",
    ),
}  # fmt: skip
_TEAM = _any("squads?", "line-?ups?", "captain(?:s|cy)?", "coach(?:es)?", "managers?", "sack(?:s|ed)?", "appoint(?:s|ed)?", "call(?:ed|s)?[- ]ups?", "academy", "training")


def _meant(text: str | None) -> str:
    folded = fold(text)
    for pattern, instead in _NOT_MEANT:
        folded = pattern.sub(instead, folded)
    return folded


def topic(title: str, summary: str | None) -> str | None:
    """The headline decides. The summary only if the headline has no word for any topic, and it has words for one."""
    head = _meant(title)
    found = [name for name, words in _TOPICS.items() if words.search(head)]
    if found:
        return found[0] if len(found) == 1 else None
    if _TEAM.search(head):
        return TEAM
    more = _meant(summary)
    found = [name for name, words in _TOPICS.items() if words.search(more)]
    return found[0] if len(found) == 1 else None


# -- names ---------------------------------------------------------------------------------------------------------
_WORD = re.compile(r"[^\W_]+")
_CLUB_WORDS = {"fc", "cf", "afc"}
# One word alone that is also a city, an ordinary word, or part of several clubs' names.
_VAGUE = {
    "city", "united", "real", "atletico", "athletic", "sporting", "racing", "union", "inter", "milan", "nice", "lens", "brest", "angers", "nancy", "como", "paris", "metz", "villa",
    "forest", "palace", "town", "county", "rovers", "rangers", "wanderers", "albion", "borussia", "olympique", "stade", "dynamo", "dinamo", "red", "star", "club", "sport",
}  # fmt: skip
# How English headlines call a club -> words of its name in our team list. Only used for clubs that are in it.
_ALSO = {
    "man united": "manchester united", "man utd": "manchester united", "manchester utd": "manchester united", "man city": "manchester city",
    "spurs": "tottenham hotspur", "tottenham": "tottenham hotspur", "newcastle": "newcastle united", "wolves": "wolverhampton wanderers",
    "brighton": "brighton hove albion", "west ham": "west ham united", "leeds": "leeds united", "nottm forest": "nottingham forest",
    "barca": "barcelona", "atletico madrid": "club atletico de madrid", "atletico de madrid": "club atletico de madrid", "atleti": "club atletico de madrid",
    "athletic bilbao": "athletic club", "real betis": "real betis balompie", "betis": "real betis balompie", "real sociedad": "real sociedad de futbol",
    "celta vigo": "rc celta de vigo", "espanyol": "rcd espanyol de barcelona", "mallorca": "rcd mallorca", "osasuna": "ca osasuna", "rayo vallecano": "rayo vallecano de madrid",
    "bayern munich": "bayern munchen", "bayern": "bayern munchen", "dortmund": "borussia dortmund", "leverkusen": "bayer 04 leverkusen", "bayer leverkusen": "bayer 04 leverkusen",
    "monchengladbach": "borussia monchengladbach", "gladbach": "borussia monchengladbach", "cologne": "1 koln",
    "werder bremen": "sv werder bremen", "stuttgart": "vfb stuttgart", "wolfsburg": "vfl wolfsburg", "leipzig": "rb leipzig",
    "inter milan": "internazionale milano", "internazionale": "internazionale milano", "juve": "juventus", "napoli": "ssc napoli", "roma": "as roma", "lazio": "ss lazio",
    "psg": "paris saint germain", "marseille": "olympique de marseille", "lyon": "olympique lyonnais", "monaco": "as monaco", "rennes": "stade rennais 1901", "lille": "lille osc",
    "sporting cp": "sporting clube de portugal", "sporting lisbon": "sporting clube de portugal", "benfica": "sport lisboa e benfica",
}  # fmt: skip
# Clubs and people that have a club's name in theirs.
_OTHERS = [
    "inter miami", "barcelona sc", "barcelona de guayaquil", "barcelona guayaquil", "arsenal sarandi", "arsenal de sarandi", "everton de vina", "everton de chile", "liverpool montevideo",
    "liverpool de montevideo", "valencia venezuela", "enner valencia", "antonio valencia", "jose valencia", "everton ribeiro", "everton soares", "everton cebolinha", "chelsea green",
]  # fmt: skip
# Players' last names that are also ordinary words, first names, places or other people's names.
_NOT_NAMES = {
    "white", "young", "stones", "bright", "king", "cash", "power", "gray", "grey", "brown", "green", "black", "best", "long", "short", "strong", "wood", "woods", "field", "fields", "hill", "bell",
    "cook", "baker", "smith", "march", "august", "junior", "senior", "james", "thomas", "daniel", "samuel", "adams", "george", "henry", "jordan", "martin", "simon", "david", "marcos", "paulo",
    "france", "england", "spain", "italy", "santos", "madrid", "milan", "london", "torres", "rice", "sessions", "champion", "winks", "guardiola", "mourinho", "ancelotti", "klopp",
    "alonso", "zidane", "ronaldinho", "beckham", "world", "europa", "league", "sources", "transfer", "premier",
}  # fmt: skip


def words(text: str | None) -> tuple[str, ...]:
    return tuple(fold(word) for word in _WORD.findall((text or "").replace("’", "'")))


@dataclass
class Names:
    """The clubs and players we know. `clubs`: id -> its short name. Empty until the football data has answered."""

    clubs: dict[int, str] = field(default_factory=dict)
    _clubs: dict[tuple[str, ...], int | None] = field(default_factory=dict)
    _full: dict[tuple[str, ...], str] = field(default_factory=dict)  # players' whole names
    _last: dict[str, str] = field(default_factory=dict)  # last names that only one player has

    @classmethod
    def of(cls, clubs: Iterable[dict[str, Any]], players: Iterable[str]) -> "Names":
        names = cls()
        known: dict[tuple[str, ...], set[int]] = {}
        for club in clubs:
            names.clubs.setdefault(club["id"], club.get("short_name") or club["name"])
            for name in (club["name"], club.get("short_name")):
                said = words(name)
                for phrase in {said, tuple(w for w in said if w not in _CLUB_WORDS)}:
                    if phrase and not (len(phrase) == 1 and (phrase[0] in _VAGUE or len(phrase[0]) < 3)):
                        known.setdefault(phrase, set()).add(club["id"])
        for said, name in _ALSO.items():
            if ids := known.get(tuple(name.split())):
                known.setdefault(tuple(said.split()), set()).update(ids)
        names._clubs = {phrase: next(iter(ids)) if len(ids) == 1 else None for phrase, ids in known.items()}
        names._clubs.update({tuple(other.split()): None for other in _OTHERS})
        full: dict[tuple[str, ...], set[str]] = {}
        last: dict[str, set[str]] = {}
        for player in players:
            said = words(player)
            if said:
                full.setdefault(said, set()).add(player)
                last.setdefault(said[-1], set()).add(player)
        in_clubs = {word for phrase in names._clubs for word in phrase}
        clear = lambda word: len(word) >= 4 and word not in _NOT_NAMES and word not in in_clubs  # noqa: E731
        names._full = {said: next(iter(who)) for said, who in full.items() if len(who) == 1 and (len(said) > 1 or clear(said[0]))}
        names._last = {word: next(iter(who)) for word, who in last.items() if len(who) == 1 and clear(word)}
        return names

    def _clubs_in(self, said: tuple[str, ...]) -> tuple[set[int], set[int]]:
        """The clubs, and the places of all words that belong to a club's name. The longest name counts: "Inter Miami" isn't Inter."""
        found, used, i = set(), set(), 0
        while i < len(said):
            for size in range(min(6, len(said) - i), 0, -1):
                if (phrase := said[i : i + size]) in self._clubs:
                    if (club := self._clubs[phrase]) is not None:
                        found.add(club)
                    used.update(range(i, i + size))
                    i += size
                    break
            else:
                i += 1
        return found, used

    def clubs_in(self, title: str) -> list[int]:
        """Only from the headline: a summary can name one club as an example in an article about the whole league."""
        return sorted(self._clubs_in(words(title))[0])

    def players_in(self, title: str) -> set[str]:
        """By the whole name, or by a last name that only one player we know has: written with a capital, and not after another first name."""
        text = title.replace("’", "'")
        spans = list(_WORD.finditer(text))
        said = tuple(fold(m.group()) for m in spans)
        taken = self._clubs_in(said)[1]
        found: set[str] = set()
        i = 0
        while i < len(said):
            size = next((n for n in range(min(5, len(said) - i), 1, -1) if said[i : i + n] in self._full), 0)
            if size:
                found.add(self._full[said[i : i + size]])
                i += size
                continue
            who = self._last.get(said[i]) or self._full.get(said[i : i + 1])
            if who and i not in taken and spans[i].group()[0].isupper():
                before = i - 1
                named = before >= 0 and before not in taken and text[spans[before].end() : spans[i].start()] == " " and spans[before].group()[0].isupper()
                after = i + 1
                longer = after < len(said) and after not in taken and text[spans[i].end() : spans[after].start()] in (" ", "-") and spans[after].group()[0].isupper()
                if not named and not longer:
                    found.add(who)
            i += 1
        return found


# -- "Trending now" ------------------------------------------------------------------------------------------------
LEAST_HEADLINES, LEAST_NAMES, MOST_NAMES = 2, 3, 5


def trending(headlines: Iterable[tuple[str, str | None, Iterable[str]]]) -> list[dict[str, Any]]:
    """`headlines`: (headline, topic, the clubs and players in it), newest first. The same headline twice counts once. `topic` is the one that
    more than half of a name's headlines have."""
    seen: set[tuple[str, ...]] = set()
    counts: Counter[str] = Counter()
    topics: dict[str, Counter[str]] = {}
    for title, about, names in headlines:
        if (key := words(title)) in seen:
            continue
        seen.add(key)
        for name in sorted(set(names)):
            counts[name] += 1
            if about:
                topics.setdefault(name, Counter())[about] += 1
    rows = []
    for name, n in counts.most_common(MOST_NAMES):
        if n >= LEAST_HEADLINES:
            top = topics.get(name, Counter()).most_common(1)
            rows.append({"name": name, "headlines": n, "topic": top[0][0] if top and top[0][1] * 2 > n else None})
    return rows if len(rows) >= LEAST_NAMES else []
