"""Refuses comments that contain a word from data/blocked_words.txt.

Whole words and phrases only, so "Scunthorpe" and "Gudjohnsen" pass. Text is split on
spaces and punctuation rather than with \\w, which breaks Bangla words at their vowel signs.
Creative spellings get through; reports are for those.
"""

from __future__ import annotations

import re
import unicodedata
from pathlib import Path

WORDS_FILE = Path(__file__).resolve().parents[2] / "data" / "blocked_words.txt"


def _words(text: str) -> str:
    """The text's words in one form: " word word ", lower case, without invisible characters."""
    text = unicodedata.normalize("NFKC", unicodedata.normalize("NFKC", text).casefold())
    out = []
    for char in text:
        category = unicodedata.category(char)
        if category != "Cf":  # zero-width characters and the like
            out.append(char if category[0] in "LMN" else " ")
    return f" {' '.join(''.join(out).split())} "


def _pattern(phrases: list[str]) -> re.Pattern[str]:
    return re.compile("(?<= )(?:" + "|".join(re.escape(_words(p).strip()) for p in phrases) + ")(?= )")


def _load() -> tuple[re.Pattern[str], re.Pattern[str]]:
    lines = [line.strip() for line in WORDS_FILE.read_text(encoding="utf-8").splitlines()]
    lines = [line for line in lines if line and not line.startswith("#")]
    return _pattern([x for x in lines if not x.startswith("!")]), _pattern([x[1:] for x in lines if x.startswith("!")])


_BLOCKED, _ALLOWED = _load()


def is_blocked(text: str) -> bool:
    return _BLOCKED.search(_ALLOWED.sub("|", _words(text))) is not None
