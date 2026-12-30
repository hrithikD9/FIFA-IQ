"""The weekly email as HTML for real mail programs, as plain text, and its subject. Tables and inline styles; the <style> block is only for dark
mode, and programs that drop it show the light one. Everything that comes from outside is escaped."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from html import escape
from typing import Any

from app.services.notifier import _name, in_league, ordinal
from app.services.weekly_choices import MONTHLY
from app.services.weekly_facts import Facts, Match, possessive

SITE = "https://fifa-iq.vercel.app"
PICKS = f"{SITE}/league"
SETTINGS = f"{SITE}/profile?tab=notifications"
MOST_RESULTS = 9  # besides the last one, in a monthly email
STRIPES = 14
FONT = "font-family:Arial,Helvetica,sans-serif"
ALT = {"goal": "a player celebrates in front of the fans", "fans": "fans hold up their scarves", "shot": "a player shoots", "shirt": "a shirt in the changing room"}

# class, property, light, dark
COLOURS = {
    "page": ("background", "#F4F6FB", "#101319"), "card": ("background", "#FFFFFF", "#1A1E27"), "tile": ("background", "#F1F3F9", "#232936"),
    "line": ("border-color", "#DDE1EA", "#2C3240"), "text": ("color", "#2B3145", "#D5D9E4"), "strong": ("color", "#0E1222", "#F2F4F9"),
    "muted": ("color", "#596178", "#A4ABBC"), "link": ("color", "#3B47C2", "#B4BEFF"),
}  # fmt: skip
DARK = "".join(f".{name}{{{what}:{dark}!important}}" for name, (what, _, dark) in COLOURS.items()) + ".button{background:#A9B4FF!important;color:#11152A!important}"


@dataclass
class Links:
    monthly: str
    stop: str


@dataclass
class Mail:
    subject: str
    html: str
    text: str


def links(token: str | None) -> Links:
    """The token is behind #, so it is never in the address that a server gets."""
    return Links(f"{SITE}/weekly-email#monthly={token}", f"{SITE}/weekly-email#off={token}") if token else Links(SETTINGS, SETTINGS)


# -- words ----------------------------------------------------------------------------------------------------------
def _day(day: date | datetime) -> str:
    return f"{day.day} {day:%B}"


def _dates(facts: Facts) -> str:
    """ "4 to 10 January", "28 December to 3 January", "December 2026" """
    if facts.kind == MONTHLY:
        return f"{facts.start:%B %Y}"
    return f"{facts.start.day if facts.start.month == facts.end.month else _day(facts.start)} to {_day(facts.end)}"


def _title(facts: Facts) -> str:
    return f"{possessive(facts.club)} {f'{facts.start:%B}' if facts.kind == MONTHLY else 'week'}"


def _score(match: Match) -> str:
    return f"{match.goals[0]}–{match.goals[1]}" if match.goals else ""


def _place(facts: Facts) -> str:
    """ ", still 1st", or what else we know """
    table = facts.table
    if table is None:
        return ""
    place = ordinal(table.place)
    if table.before is None:
        return f", {place} {in_league(table.league)}"
    if table.before == table.place:
        return f", still {place}"
    return f", {'up' if table.place < table.before else 'down'} to {place}"


def subject(facts: Facts) -> str:
    return " ".join(_subject(facts).split())  # one line, whatever a name has in it


def _subject(facts: Facts) -> str:
    title, last = _title(facts), facts.last
    if last and (facts.kind != MONTHLY or len(facts.results) == 1):
        own, other = last.own_first
        return f"{title}: {own}–{other} {'against' if last.at_home else 'at'} {_name(last.opponent)}{_place(facts)}"
    if last:
        wins = sum(m.won for m in facts.results)
        return f"{title}: {wins or 'no'} win{'' if wins == 1 else 's'} in {len(facts.results)} matches{_place(facts)}"
    match = facts.upcoming[0]
    return f"{title}: {_name(match.opponent)} on {match.at:%A}{_place(facts)}"


def _standing(facts: Facts) -> str:
    table = facts.table
    points = f"{table.points} point{'' if table.points == 1 else 's'}"
    gap = f"level with {table.other}" if not table.gap else f"{table.gap} {'ahead of' if table.place == 1 else 'behind'} {table.other}"
    return f"{in_league(table.league)} with {points}{f', {gap}' if table.other else ''}."


def _open(n: int) -> str:
    return f"{n} match{' is' if n == 1 else 'es are'} open for your picks this week."


def _when(match: Match, now: datetime) -> tuple[str, str]:
    """Day and hour on the reader's clock. The hour is empty while it isn't fixed."""
    near = (match.at.date() - now.astimezone(match.at.tzinfo).date()).days < 7
    return f"{match.at:%a}" if near else f"{match.at:%a} {match.at.day} {match.at:%b}", f"{match.at:%H:%M}" if match.timed else ""


def _played(facts: Facts, match: Match) -> str:
    """ "La Liga · Saturday", with the date in a monthly one """
    day = f"{match.at:%A}{f' {_day(match.at)}' if facts.kind == MONTHLY else ''}"
    kicks = f"{match.penalties[0]}–{match.penalties[1]} on penalties" if match.penalties else None
    return " · ".join(filter(None, (match.competition, day, kicks)))


def _where(match: Match) -> str:
    return f"{'Home' if match.at_home else 'Away'} · {match.competition}"


def _also(facts: Facts) -> str:
    return f"Also in {facts.start:%B}" if facts.kind == MONTHLY else "Also this week"


def _next(facts: Facts) -> str:
    return f"Next match{'' if len(facts.upcoming) == 1 else 'es'}{' (times in UTC)' if facts.zone == 'UTC' else ''}"


WHY = "You asked for this email on FIFA-IQ."


# -- HTML --------------------------------------------------------------------------------------------------------------
def _css(*names: str, more: str = "") -> str:
    """The class for dark mode, and the light colours inline."""
    style = ";".join(f"{COLOURS[n][0]}:{COLOURS[n][1]}" for n in names)
    return f'class="{" ".join(names)}" style="{FONT};{style};{more}"'


def _p(text: str, colour: str, more: str) -> str:
    """`text` is HTML."""
    return f"<p {_css(colour, more=f'margin:0;{more}')}>{text}</p>"


def _table(rows: str, more: str = "") -> str:
    return f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;{more}">{rows}</table>'


def _part(content: str, top: bool = True, more: str = "padding:22px 20px") -> str:
    return f'<tr><td {_css("line", "text", more=f"{more}{";border-top:1px solid #DDE1EA" if top else ""}")}>{content}</td></tr>'


def _heading(text: str) -> str:
    return f"<h2 {_css('strong', more='margin:0 0 10px;font-size:18px;line-height:1.3;font-weight:bold')}>{escape(text)}</h2>"


def _crest(team: dict[str, Any], size: int) -> str:
    """Only PNG: Gmail shows no SVG. Without one the name alone, which is there anyway, so the picture needs no words of its own. White behind it:
    on the dark card a black crest couldn't be seen."""
    link = team.get("crest") or ""
    if not link.startswith("https://") or not link.lower().endswith(".png"):
        return ""
    return f'<img src="{escape(link)}" width="{size}" height="{size}" alt="" style="display:block;border:0;width:{size}px;height:{size}px;object-fit:contain;background:#FFFFFF;border-radius:8px;padding:2px">'


def _side(team: dict[str, Any], own: bool) -> str:
    colour, weight = ("strong", "bold") if own else ("text", "normal")
    crest = _crest(team, 52)
    crest = f'<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto 8px"><tr><td>{crest}</td></tr></table>' if crest else ""
    return f'<td width="38%" align="center" valign="middle" style="width:38%">{crest}{_p(escape(_name(team) or ""), colour, f"font-size:15px;line-height:1.35;font-weight:{weight};text-align:center")}</td>'


def _row(match: Match, right: str) -> str:
    crest = _crest(match.opponent, 30)
    crest = f'<td {_css("line", more="width:42px;padding:12px 0;border-top:1px solid #DDE1EA")} width="42" valign="middle">{crest}</td>' if crest else ""
    cell = "padding:12px 0;border-top:1px solid #DDE1EA"
    name = _p(escape(_name(match.opponent) or ""), "strong", "font-size:16px;line-height:1.35;font-weight:bold") + _p(escape(_where(match)), "muted", "padding-top:2px;font-size:14px;line-height:1.4")
    return (
        f"<tr>{crest}<td {_css('line', more=cell)} valign=\"middle\"{'' if crest else ' colspan=2'}>{name}</td>"
        f"<td {_css('line', 'text', more=f'{cell};padding-left:12px;font-size:15px;line-height:1.45;white-space:nowrap')} align=\"right\" valign=\"middle\">{right}</td></tr>"
    )


def _tile(label: str, points: int) -> str:
    inner = _p(label, "muted", "font-size:14px;line-height:1.4") + _p(f"{points} pt{'' if points == 1 else 's'}", "strong", "padding-top:4px;font-size:28px;line-height:1.1;font-weight:bold")
    return f'<td {_css("tile", more="width:49%;padding:14px 16px;border-radius:10px")} width="49%" bgcolor="#F1F3F9">{inner}</td>'


def _picture(facts: Facts, picture: tuple[str, str] | None, colours: tuple[str, str]) -> str:
    stripes = "".join(f'<td bgcolor="{colours[i % 2]}" style="background:{colours[i % 2]};height:6px;font-size:0;line-height:0">&nbsp;</td>' for i in range(STRIPES))
    band = _table(f"<tr>{stripes}</tr>")
    if picture is None:
        return f'<tr><td style="font-size:0;line-height:0"><div style="border-radius:13px 13px 0 0;overflow:hidden">{band}</div></td></tr>'
    name, link = picture
    words = escape(f"A drawing in {possessive(facts.club)} colours: {ALT[name]}")
    image = f'<img src="{escape(link)}" width="598" alt="{words}" style="display:block;border:0;width:100%;height:auto;border-radius:13px 13px 0 0;{FONT};font-size:14px;line-height:1.5;color:#FFFFFF">'
    return f'<tr><td bgcolor="#1B1F2B" style="background:#1B1F2B;border-radius:13px 13px 0 0;font-size:14px">{image}</td></tr><tr><td style="font-size:0;line-height:0">{band}</td></tr>'


def html(facts: Facts, picture: tuple[str, str] | None, colours: tuple[str, str], link: Links, now: datetime) -> str:
    """`picture`: its name in club_art.py and its link."""
    last, parts = facts.last, []
    top = _p(escape(_dates(facts)), "muted", "font-size:14px;line-height:1.5;text-align:center")
    top += f"<h1 {_css('strong', more='margin:4px 0 0;font-size:28px;line-height:1.2;font-weight:bold;text-align:center')}>{escape(_title(facts))}</h1>"
    if last:
        score = f'<td align="center" valign="middle" style="padding:0 6px;white-space:nowrap">{_p(_score(last), "strong", "font-size:50px;line-height:1;font-weight:bold;white-space:nowrap")}</td>'
        top += _table(f"<tr>{_side(last.home, last.at_home)}{score}{_side(last.away, not last.at_home)}</tr>", "margin-top:20px")
        top += _p(escape(_played(facts, last)), "muted", "padding-top:16px;font-size:14px;line-height:1.5;text-align:center")
    parts.append(_part(top, top=False, more="padding:22px 20px 20px"))
    others = facts.results[1 : 1 + MOST_RESULTS]
    if others:
        rows = "".join(_row(m, f"<b {_css('strong', more='font-size:18px')}>{_score(m)}</b>") for m in others)
        parts.append(_part(_heading(_also(facts)) + _table(rows), more="padding:22px 20px 10px"))
    if facts.table:
        place = f'<td width="1" valign="middle" style="padding-right:16px">{_p(ordinal(facts.table.place), "strong", "font-size:38px;line-height:1;font-weight:bold;white-space:nowrap")}</td>'
        parts.append(_part(_table(f'<tr>{place}<td valign="middle">{_p(escape(_standing(facts)), "text", "font-size:15px;line-height:1.5")}</td></tr>')))
    if facts.player:
        player = _p(escape(facts.player.label), "muted", "font-size:14px;line-height:1.5") + _p(escape(facts.player.name), "strong", "padding:4px 0;font-size:20px;line-height:1.25;font-weight:bold")
        parts.append(_part(player + (_p(escape(facts.player.line), "text", "font-size:15px;line-height:1.5") if facts.player.line else "")))
    if facts.upcoming:
        rows = "".join(_row(m, "<br>".join(filter(None, _when(m, now)))) for m in facts.upcoming)
        parts.append(_part(_heading(_next(facts)) + _table(rows), more="padding:22px 20px 10px"))
    if facts.points or facts.open:
        league = _heading("You against the AI")
        if facts.points:
            league += _table(f'<tr>{_tile("You", facts.points[0])}<td width="2%" style="width:2%;font-size:0">&nbsp;</td>{_tile("The AI", facts.points[1])}</tr>')
        if facts.open:
            league += _p(_open(facts.open), "text", f"padding-top:{12 if facts.points else 0}px;font-size:15px;line-height:1.5")
            button = f'<a href="{PICKS}" class="button" style="{FONT};display:block;background:#3B47C2;color:#FFFFFF;text-align:center;text-decoration:none;font-weight:bold;font-size:16px;line-height:48px;border-radius:10px">Make your picks</a>'
            league += _table(f'<tr><td class="button" bgcolor="#3B47C2" style="background:#3B47C2;border-radius:10px">{button}</td></tr>', "margin-top:16px")
        parts.append(_part(league))

    def tap(address: str, words: str) -> str:
        return f'<a href="{escape(address)}" class="link" style="color:#3B47C2">{words}</a>'

    stop = f"{tap(link.stop, 'Unsubscribe')} with one tap." if facts.kind == MONTHLY else f"{tap(link.monthly, 'Get it once a month')} or {tap(link.stop, 'unsubscribe')} with one tap."
    card = _table(_picture(facts, picture, colours) + "".join(parts), "border-collapse:separate")
    return (
        '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">'
        f"<title>{escape(subject(facts))}</title><style>:root{{color-scheme:light dark}}@media (prefers-color-scheme:dark){{{DARK}}}</style></head>"
        f'<body class="page" style="margin:0;padding:0;background:#F4F6FB">{_table_page(card, _p(f"{WHY}<br>{stop}", "muted", "padding:18px 12px 0;font-size:13px;line-height:1.6;text-align:center"))}</body></html>'
    )


def _table_page(card: str, foot: str) -> str:
    """At most 600 px wide. Outlook on Windows doesn't know max-width and gets a table of that width."""
    frame = f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="card line" bgcolor="#FFFFFF" style="width:100%;border-collapse:separate;background:#FFFFFF;border:1px solid #DDE1EA;border-radius:14px"><tr><td>{card}</td></tr></table>'
    body = f'<!--[if mso]><table role="presentation" width="600" align="center"><tr><td><![endif]--><div style="max-width:600px;margin:0 auto;text-align:left">{frame}{foot}</div><!--[if mso]></td></tr></table><![endif]-->'
    return f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="page" bgcolor="#F4F6FB" style="width:100%;background:#F4F6FB"><tr><td align="center" style="padding:16px 12px 28px">{body}</td></tr></table>'


# -- plain text -----------------------------------------------------------------------------------------------------------
def text(facts: Facts, link: Links, now: datetime) -> str:
    last, blocks = facts.last, [f"{_title(facts)}\n{_dates(facts)}"]
    if last:
        blocks.append(f"{_name(last.home)} {_score(last)} {_name(last.away)}\n{_played(facts, last)}")
    others = facts.results[1 : 1 + MOST_RESULTS]
    if others:
        blocks.append("\n".join([_also(facts), *(f"- {_name(m.home)} {_score(m)} {_name(m.away)} ({m.competition})" for m in others)]))
    if facts.table:
        blocks.append(f"{ordinal(facts.table.place)} {_standing(facts)}")
    if facts.player:
        blocks.append("\n".join(filter(None, (f"{facts.player.label}: {facts.player.name}", facts.player.line))))
    if facts.upcoming:
        blocks.append("\n".join([_next(facts), *(f"- {' '.join(filter(None, _when(m, now)))}: {_name(m.opponent)} ({_where(m)})" for m in facts.upcoming)]))
    if facts.points or facts.open:
        lines = ["You against the AI"]
        if facts.points:
            lines.append(f"You {facts.points[0]}, the AI {facts.points[1]} points")
        if facts.open:
            lines.append(f"{_open(facts.open)}\n{PICKS}")
        blocks.append("\n".join(lines))
    monthly = "" if facts.kind == MONTHLY else f"Once a month instead: {link.monthly}\n"
    blocks.append(f"{WHY}\n{monthly}Unsubscribe: {link.stop}")
    return "\n\n".join(blocks) + "\n"


def make(facts: Facts, picture: tuple[str, str] | None, colours: tuple[str, str], token: str | None, now: datetime) -> Mail:
    link = links(token)
    return Mail(subject(facts), html(facts, picture, colours, link, now), text(facts, link, now))
