"""Checks shared by "Ask the match" and "Ask about the club": the AI's reply must be the agreed
JSON, its evidence must be ids we sent, it is cut to a word limit, and (for the club) every
number in it must appear in what we sent."""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from typing import Any

from app.services.ai import AIBadOutput

BANGLA_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")

# Part of both answer cache keys (match and club). Raise it whenever these checks change,
# so answers saved under older checks are regenerated instead of served.
CHECKER_VERSION = "2"


def normalize_question(question: str) -> str:
    text = unicodedata.normalize("NFC", question).strip().lower()
    return re.sub(r"\s+", " ", text)


def question_hash(question: str) -> str:
    return hashlib.sha256(normalize_question(question).encode()).hexdigest()


def load_reply(raw: str) -> dict[str, Any]:
    """The reply as {answer: str, answerable: bool, evidence: list, missing}; AIBadOutput otherwise."""
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    try:
        data = json.loads(text)
    except ValueError:
        raise AIBadOutput() from None
    if not isinstance(data, dict) or not isinstance(data.get("answer"), str) or not isinstance(data.get("answerable"), bool):
        raise AIBadOutput()
    data["evidence"] = data.get("evidence") if isinstance(data.get("evidence"), list) else []
    return data


def known_evidence(evidence: list[Any], known: set[str]) -> list[str]:
    """Only ids we actually sent, each once, in the AI's order."""
    return list(dict.fromkeys(e for e in evidence if isinstance(e, str) and e in known))


def clip_words(answer: str, limit: int) -> str:
    answer = " ".join(answer.split())
    words = answer.split(" ")
    if len(words) > limit:
        answer = " ".join(words[:limit]).rstrip(",;:") + "…"
    return answer


# -- highlights ------------------------------------------------------------------------
# The AI marks the key phrases of an answer like [[this]]. The marked text is what gets
# saved; every check runs on plain_text(). Only broken markers (unbalanced or nested) drop
# all highlighting; otherwise the rules below trim highlights, never the answer itself.

_MARKED = re.compile(r"\[\[([^\[\]]+)\]\]")
MAX_HIGHLIGHTS, MAX_HIGHLIGHT_WORDS, MAX_HIGHLIGHT_SHARE = 3, 8, 0.4

# The prompt rule, shared by Ask the match and Ask about the club.
HIGHLIGHT_RULE = (
    "- Highlight key phrases by wrapping them in double square brackets, like [[this]]. "
    "First, always highlight the direct answer to the question (the key number, name, date, score or title). "
    "Then highlight at most 2 other key facts. Each highlight is a short phrase of at most 8 words, "
    "in the answer's language; never wrap a whole sentence or the whole answer.\n"
)


def plain_text(answer: str) -> str:
    return answer.replace("[[", "").replace("]]", "")


def answer_segments(answer: str) -> list[dict[str, Any]]:
    """[{text, highlight}] for the frontend. Unbalanced or nested markers: one plain segment.
    Otherwise a phrase over 8 words isn't highlighted, only the first 3 phrases are, and the
    last ones are dropped until the highlights cover at most 40% of the answer."""
    plain = plain_text(answer)
    parts = _MARKED.split(answer)  # odd positions are the marked phrases
    rest = "".join(parts[0::2])
    if "[[" in rest or "]]" in rest:
        return [{"text": plain, "highlight": False}]

    marked = [i for i in range(1, len(parts), 2) if parts[i].strip() and len(parts[i].split()) <= MAX_HIGHLIGHT_WORDS]
    keep = marked[:MAX_HIGHLIGHTS]
    while keep and sum(len(parts[i]) for i in keep) > MAX_HIGHLIGHT_SHARE * len(plain):
        keep.pop()

    segments: list[dict[str, Any]] = []
    for i, part in enumerate(parts):
        highlight = i in keep
        if not part:
            continue
        if segments and not highlight and not segments[-1]["highlight"]:
            segments[-1]["text"] += part  # a dropped highlight joins the plain text around it
        else:
            segments.append({"text": part, "highlight": highlight})
    return segments or [{"text": plain, "highlight": False}]


# -- numbers ---------------------------------------------------------------------------
# Digits (Western or Bangla), English number words ("five", "twenty-five", "three hundred")
# and common Bangla number words ("পাঁচ", "পাঁচটি", "বিশ") all become the same number, so
# "5", "five" and "৫" match. "one"/"এক" are left out: they are mostly not counts ("one of
# the greatest", "একজন কিংবদন্তি"), and counting them would refuse ordinary answers.

_UNITS = {
    "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16,
    "seventeen": 17, "eighteen": 18, "nineteen": 19,
}  # fmt: skip
_TENS = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90}
_SCALES = {"hundred": 100, "thousand": 1000, "million": 1_000_000}
_ENGLISH = re.compile(r"\b(?:" + "|".join([*_UNITS, *_TENS, *_SCALES, "one"]) + r")(?:[\s-]+(?:" + "|".join([*_UNITS, *_TENS, *_SCALES, "one"]) + r"))*\b", re.I)

_BANGLA_WORDS = {
    "দুই": 2, "দু": 2, "তিন": 3, "চার": 4, "পাঁচ": 5, "ছয়": 6, "সাত": 7, "আট": 8, "দশ": 10,
    "এগারো": 11, "বারো": 12, "তেরো": 13, "চৌদ্দ": 14, "পনেরো": 15, "ষোলো": 16, "সতেরো": 17, "আঠারো": 18,
    "উনিশ": 19, "বিশ": 20, "কুড়ি": 20, "ত্রিশ": 30, "চল্লিশ": 40, "পঞ্চাশ": 50, "ষাট": 60, "সত্তর": 70, "আশি": 80,
    "নব্বই": 90, "একশো": 100, "একশ": 100, "শত": 100, "হাজার": 1000,
}  # fmt: skip
# Text is NFC-normalised before matching (NFC keeps "য়" decomposed), so the keys are too.
_BANGLA = {unicodedata.normalize("NFC", k): v for k, v in _BANGLA_WORDS.items()}
# "নয়" is nine only with a counter word ("নয়টি", "নয়বার"); on its own it means "not".
_COUNTED_ONLY = {unicodedata.normalize("NFC", "নয়"): 9}
_BN_LETTER = "\u0980-\u09ff"  # Bangla letters
_BANGLA_WORD = re.compile(
    rf"(?<![{_BN_LETTER}])(" + "|".join(sorted(map(re.escape, _BANGLA), key=len, reverse=True)) + rf")(?:টি|টা|জন|বার|ই|য়|এর)?(?![{_BN_LETTER}])"
)
_BANGLA_COUNTED = re.compile(
    rf"(?<![{_BN_LETTER}])(" + "|".join(map(re.escape, _COUNTED_ONLY)) + rf")(?:টি|টা|জন|বার)(?![{_BN_LETTER}])"
)
_DIGITS = re.compile(r"\d+(?:[.,]\d+)*")
_SEASON = re.compile(r"\b(\d{2})(\d{2})\s*[–—-]\s*(\d{2})\b")  # 2008–09 also means 2009


def _english_value(phrase: str) -> int | None:
    total, current, seen = 0, 0, False
    for word in re.split(r"[\s-]+", phrase.lower()):
        if word in _UNITS:
            current += _UNITS[word]
        elif word == "one":
            current += 1
        elif word in _TENS:
            current += _TENS[word]
        elif word in _SCALES:
            current = max(current, 1) * _SCALES[word]
            if _SCALES[word] >= 1000:
                total, current = total + current, 0
        else:
            return None
        seen = True
    value = total + current
    if not seen or phrase.strip().lower() == "one":
        return None
    return value


def numbers_in(text: str) -> set[str]:
    """Every number in `text`, as canonical strings ("5", "1899", "2.5")."""
    text = unicodedata.normalize("NFC", text).translate(BANGLA_DIGITS)
    out: set[str] = set()
    for match in _DIGITS.finditer(text):
        token = match.group(0)
        if re.fullmatch(r"\d{1,3}(,\d{3})+", token):  # 1,234 -> 1234
            token = token.replace(",", "")
        for part in token.split(","):
            if part:
                out.add(str(int(part)) if part.isdigit() else part.rstrip("0").rstrip(".") if "." in part else part)
    for century, start, end in _SEASON.findall(text):
        out.add(str(int(century + end)) if int(end) > int(start) else str(int(century + end) + 100))
    for match in _ENGLISH.finditer(text):
        value = _english_value(match.group(0))
        if value is not None:
            out.add(str(value))
    for match in _BANGLA_WORD.finditer(text):
        out.add(str(_BANGLA[match.group(1)]))
    for match in _BANGLA_COUNTED.finditer(text):
        out.add(str(_COUNTED_ONLY[match.group(1)]))
    return out


def invented_numbers(answer: str, sources: list[str]) -> set[str]:
    """Numbers in the answer that appear in none of the sources."""
    allowed: set[str] = set()
    for text in sources:
        allowed |= numbers_in(text)
    return numbers_in(answer) - allowed
