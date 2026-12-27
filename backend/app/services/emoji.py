"""Which emoji can be a reaction in Community: those in data/emoji.txt, without those in data/left_out_emoji.txt.

emoji.txt has one emoji per line, then the same one in each skin tone. frontend/scripts/emoji-data.mjs makes it together with
the list of the emoji box. Edit left_out_emoji.txt by hand: the box gets it from GET /community.
"""

from __future__ import annotations

import re
from pathlib import Path

DATA = Path(__file__).resolve().parents[2] / "data"

# The five quick reactions are saved and sent by name, as from the start.
QUICK = {"⚽": "ball", "🔥": "fire", "👏": "clap", "😂": "laugh", "😮": "wow"}


def _plain(emoji: str) -> str:
    """Without skin tones and the invisible "in colour" mark, which is easily lost when copying."""
    return re.sub("[\U0001f3fb-\U0001f3ff\ufe0e\ufe0f]", "", emoji)


def _load() -> tuple[list[str], frozenset[str]]:
    lines = (DATA / "left_out_emoji.txt").read_text(encoding="utf-8").splitlines()
    unwanted = {_plain(line.strip()) for line in lines if not line.startswith("# ")}
    left_out, allowed = [], set(QUICK.values())
    for line in (DATA / "emoji.txt").read_text(encoding="utf-8").splitlines():
        emoji, *tones = line.split()
        if _plain(emoji) in unwanted:
            left_out.append(emoji)
        else:
            allowed |= {emoji, *tones}
    return left_out, frozenset(allowed)


LEFT_OUT, _ALLOWED = _load()


def reaction(text: str) -> str | None:
    """How this reaction is saved, or None if it isn't one: a quick one by its name, any other as the emoji itself."""
    return QUICK.get(text, text) if text in _ALLOWED else None
