"""A club's two colours for the drawings in the weekly email. The same names and hand-tuned clubs as frontend/src/utils/clubTheme.js; a test
checks that both agree."""

from __future__ import annotations

import re

from app.services.club_art import lum

COLOUR_NAMES = {
    "white": "#FFFFFF", "black": "#111111", "red": "#D71920", "blue": "#1E5BC6", "navy blue": "#1B2A57", "navy": "#1B2A57", "dark blue": "#1A2F6B",
    "royal blue": "#1D4BB8", "sky blue": "#6CABDD", "light blue": "#7FB8E6", "green": "#138A43", "dark green": "#0B5D2E", "light green": "#5DBB63",
    "yellow": "#FFD100", "orange": "#F47A20", "gold": "#D4A62A", "amber": "#FFB000", "purple": "#5B2C83", "violet": "#6A3FA0", "maroon": "#7A1F2B",
    "claret": "#7A263A", "burgundy": "#800020", "garnet": "#A50044", "crimson": "#B0122B", "brown": "#6B4226", "grey": "#8A8F98", "gray": "#8A8F98",
    "silver": "#C0C4CC", "pink": "#E85A9B", "turquoise": "#1FB5AD", "cream": "#F3E9D2",
}  # fmt: skip
CLUBS = {  # by football-data.org id
    81: ("#A50044", "#004D98", "#EDBB00"), 86: ("#FFFFFF", "#FEBE10", "#5B2C83"), 57: ("#EF0107", "#FFFFFF"), 64: ("#C8102E", "#FFFFFF"),
    65: ("#6CABDD", "#1C2C5B"), 66: ("#DA291C", "#FBE122"), 61: ("#034694", "#FFFFFF"), 5: ("#DC052D", "#0066B2"), 524: ("#004170", "#DA291C"),
    109: ("#FFFFFF", "#111111"), 108: ("#0068A8", "#111111"), 98: ("#FB090B", "#111111"), 4: ("#FDE100", "#111111"), 78: ("#CB3524", "#272E61"),
}  # fmt: skip
OURS = "#3B47C2"  # for a club whose colours nobody knows
WHITE, DARK = "#FFFFFF", "#111111"
NEARLY = 70  # the distance of two colours that look the same on a shirt: navy and dark blue, white and cream
_BETWEEN = re.compile(r"\s*(?:/|,|&|\band\b|-)\s*", re.IGNORECASE)


def parse(text: str | None) -> list[str]:
    """ "Red / Navy Blue" -> ["#D71920", "#1B2A57"]; unknown names are left out."""
    names = [" ".join(name.lower().split()) for name in _BETWEEN.split(text or "")]
    return [COLOUR_NAMES[name] for name in names if name in COLOUR_NAMES]


def _distance(a: str, b: str) -> float:
    return sum((int(a[i : i + 2], 16) - int(b[i : i + 2], 16)) ** 2 for i in (1, 3, 5)) ** 0.5


def pair(club_id: int, club_colours: str | None) -> tuple[str, str]:
    """The two colours. With only one, or two that are nearly the same, the second is white or near-black."""
    colours = list(CLUBS.get(club_id, ())) or parse(club_colours) or [OURS]
    first = colours[0]
    if len(colours) > 1 and _distance(first, colours[1]) >= NEARLY:
        return first, colours[1]
    return first, WHITE if lum(first) < 0.4 else DARK
