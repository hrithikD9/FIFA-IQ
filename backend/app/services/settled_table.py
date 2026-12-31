"""Whether a league's table shows final results only.

football-data counts a match that is being played as if it ended with the score of the moment, and we keep a table for up to 30 minutes. So a
table is settled if no match of the league is on, and if it was loaded after the last one had ended. When a match ended nobody says: what counts
is when we first saw a list of matches in which all of them are over (`quiet`). The notifier saves that, so a restart doesn't lose it.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

LATE = timedelta(minutes=10)  # so long after that the table may still be without the last result
HANGS = timedelta(hours=4)  # after its kick-off a match counts as over, whatever its status says: it must not hold up a league for ever
OFF = ("postponed", "cancelled")


def kickoff(match: dict[str, Any]) -> datetime:
    return datetime.fromisoformat(match["utc_date"].replace("Z", "+00:00"))


def settled(matches: list[dict[str, Any]], seen: datetime, loaded: datetime, now: datetime, quiet: datetime | None = None) -> tuple[bool, datetime | None]:
    """`matches`: those of the league, at least from yesterday on, from a list of the time `seen`. `loaded`: the time of the table. `quiet`: what
    this returned last time. Returns whether the table is settled, and `quiet` for the next time."""

    def over(match: dict[str, Any], at: datetime) -> bool:
        return match["status"] == "finished" or at >= kickoff(match) + HANGS

    at = max(now, loaded)  # a match can kick off between the two
    begun = [m for m in matches if m.get("utc_date") and m["status"] not in OFF and kickoff(m) <= at]
    if not all(over(m, at) for m in begun):
        return False, quiet
    if not begun:
        return True, quiet
    last = max(map(kickoff, begun))
    if (quiet is None or quiet < last) and all(over(m, seen) for m in begun):
        quiet = seen
    ended = last + HANGS  # at the latest
    if quiet is not None and quiet >= last:
        ended = min(ended, quiet + LATE)
    return loaded >= ended, quiet


def another_soon(matches: list[dict[str, Any]], now: datetime, within: timedelta) -> bool:
    """Whether the next match of the league starts so soon. Not one of which only the day is known."""
    return any(m["status"] == "scheduled" and m["status_raw"] != "SCHEDULED" and m.get("utc_date") and now < kickoff(m) <= now + within for m in matches)
