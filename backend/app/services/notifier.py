"""Background notifier: turns football data into notifications for followers.

Every few minutes it looks at the data the app already caches (today's matches,
league tables, top-scorer tables) and creates notifications for the users who
follow the clubs, national teams and players involved:

* match_reminder  - a followed team plays within 24 hours / has kicked off
* result          - full-time score
* schedule_change - postponed, suspended or cancelled
* standings       - league position changed, from tables without a match in play: settled_table.py
* player          - a followed player scored or assisted (from scorer tables)
* prediction      - a saved prediction for a real fixture was graded

Kick-offs and results go to more people than followers: match_alerts.py, which also takes a
match's other lines out of the bell once it is over. The live watcher sends the same two, only
sooner, and `goal` and `countdown`: live_watcher.py. "Notify me" matches: match_watches.py.

(comment_like and comment_reply, the other kinds, are created when a comment is liked or
answered: like_notifications.py and reply_notifications.py. `account` and `announcement`
have no setting: account_notices.py and announcements.py.)

Once a day it also downloads the international results dataset used by the
model, which covers friendlies and qualifiers that the free football API lacks
(so those results arrive about a day late).

The `notifications` table is unique on (user_id, dedupe_key), so an event that is
seen on several runs is still delivered only once. Building events is done by
pure functions below; the Notifier class does the I/O.
"""

from __future__ import annotations

import asyncio
import csv
import io
import logging
import os
import urllib.request
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterable

from starlette.concurrency import run_in_threadpool

from app.core.demo import demo_mode
from app.core.memory import release
from app.database import supabase
from app.routers.history import world_cup_summary
from app.services import jobs, match_alerts, match_watches
from app.services.football import CATALOG_LEAGUES, FootballService
from app.services import league
from app.services.grading import OUTCOMES, grade, split_percents
from app.services.on_this_day import _matches_by_day
from app.services.paging import all_rows, chunks
from app.services.predictor import model_data_files, refresh_model_data
from app.services.providers import NotInDemoSnapshot, ProviderError, ProviderRateLimited
from app.services.settled_table import another_soon, settled

logger = logging.getLogger(__name__)

KINDS = ("match_reminder", "countdown", "goal", "result", "schedule_change", "standings", "player", "prediction", "comment_like", "comment_reply")
DEFAULT_PREFS = {kind: True for kind in KINDS}

LEAGUE_NAMES = {"PD": "La Liga", "PL": "Premier League", "BL1": "Bundesliga", "SA": "Serie A", "FL1": "Ligue 1", "CL": "Champions League"}
WITH_THE = {"Premier League", "Bundesliga", "Champions League"}
SCORER_COMPETITIONS = (*CATALOG_LEAGUES, "CL")
SCORER_LIMIT = 50
REMINDER_WINDOW = timedelta(hours=24)
SAME_EVENING = timedelta(hours=2)  # if a league's next match starts so soon, its places wait for that one too: one line per club and evening

INTL_URL = "https://raw.githubusercontent.com/martj42/international_results/master/results.csv"
INTL_LOOKBACK_DAYS = 3
INTL_REFRESH = timedelta(hours=20)
# Already covered (live) by football-data.org, so not repeated from the dataset.
INTL_SKIP_TOURNAMENTS = {"FIFA World Cup", "UEFA Euro"}
ALERTS = ("live:", "result:")  # the keys of kick-offs and results
GRADED_KEY = "league:graded"  # in notifier_state: people were told about the picks graded up to this time
GRADED_OVERLAP = timedelta(minutes=15)  # longer than grading takes: the League page grades too, at the same time
RETENTION_DAYS = 60
API_DATA_RETENTION_DAYS = 30  # api_request_logs rows, and api_cache rows this long past expiry

# football-data.org name -> results dataset name (where they differ).
DATASET_ALIASES = {
    "bosnia-herzegovina": "bosnia and herzegovina",
    "cape verde islands": "cape verde",
    "congo dr": "dr congo",
    "czechia": "czech republic",
}


@dataclass
class Event:
    kind: str
    key: str
    title: str
    body: str = ""
    link: str | None = None
    image: str | None = None
    data: dict[str, Any] = field(default_factory=dict)
    targets: list[tuple[str, int]] = field(default_factory=list)  # followed entities it concerns
    user_ids: list[str] = field(default_factory=list)  # or direct recipients


def ordinal(n: int) -> str:
    suffix = "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suffix}"


def _parse_utc(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _name(team: dict[str, Any] | None) -> str | None:
    return (team or {}).get("short_name") or (team or {}).get("name")


def competition_name(match: dict[str, Any]) -> str:
    comp = match.get("competition") or {}
    return LEAGUE_NAMES.get(comp.get("code")) or comp.get("name") or "Match"


def in_league(name: str) -> str:
    """ "in the Premier League", "in La Liga": for sentences. A name that stands alone has no "the"."""
    return f"in the {name}" if name in WITH_THE else f"in {name}"


# -- pure event builders ------------------------------------------------------


def match_events(matches: Iterable[dict[str, Any]], now: datetime) -> list[Event]:
    """Reminders, kick-offs, results and schedule changes for a list of normalized matches."""
    events = []
    for m in matches:
        home, away = m.get("home_team") or {}, m.get("away_team") or {}
        if not (home.get("id") and away.get("id")):
            continue  # teams not known yet (e.g. knockout slots)
        etype = "national_team" if m.get("is_international") else "club"
        targets = [(etype, home["id"]), (etype, away["id"])]
        h, a = _name(home), _name(away)
        comp = competition_name(m)
        link = f"/results/{m['id']}"
        status = m.get("status")
        base = {"targets": targets, "link": link}

        if status == "scheduled":
            kickoff = _parse_utc(m.get("utc_date"))
            if kickoff and now < kickoff <= now + REMINDER_WINDOW:
                events.append(
                    Event("match_reminder", f"upcoming:{m['id']}", f"Coming up: {h} vs {a}",
                          f"{comp} · kick-off within 24 hours", data={"kickoff": m["utc_date"]}, **base)
                )
        elif status in ("live", "halftime"):
            events.append(
                Event("match_reminder", f"live:{m['id']}", f"Kick-off: {h} vs {a}",
                      f"{comp} · live now", **base)
            )
        elif status == "finished":
            s = m.get("score") or {}
            if s.get("home") is None or s.get("away") is None:
                continue
            title = f"FT: {h} {s['home']}–{s['away']} {a}"
            pens = s.get("penalties") or {}
            if pens.get("home") is not None:
                title += f" ({pens['home']}–{pens['away']} pens)"
                winner = h if s.get("advanced") == "home" else a
                outcome = f"{winner} win on penalties"
            elif s.get("winner") == "draw":
                outcome = "Draw"
            else:
                outcome = f"{h if s.get('winner') == 'home' else a} win"
            events.append(Event("result", f"result:{m['id']}", title, f"{comp} · {outcome}", **base))
        elif status in ("postponed", "suspended", "cancelled"):
            events.append(
                Event("schedule_change", f"status:{m['id']}:{status}", f"{h} vs {a} {status}",
                      f"{comp} · check Fixtures for the new date", **base)
            )
    return events


def standings_events(code: str, standings: dict[str, Any], previous: dict[str, int] | None) -> tuple[list[Event], dict[str, int]]:
    """League position changes since the last settled table. The first one only records positions. The key has everything the line says: a place
    that was announced before, with other points, doesn't hide it."""
    table = next((t for t in standings.get("tables") or [] if t.get("type") == "TOTAL"), None)
    if not table:
        return [], previous or {}
    league = LEAGUE_NAMES.get(code) or (standings.get("competition") or {}).get("name") or code
    current, events = {}, []
    for row in table.get("rows") or []:
        team = row.get("team") or {}
        tid, pos = team.get("id"), row.get("position")
        if not tid or not pos:
            continue
        current[str(tid)] = pos
        before = (previous or {}).get(str(tid))
        if previous is None or before is None or before == pos:
            continue
        direction = "up" if pos < before else "down"
        events.append(
            Event("standings", f"pos:{code}:{tid}:{row.get('played')}:{pos}:{row.get('points')}:{before}",
                  f"{_name(team)} {direction} to {ordinal(pos)} {in_league(league)}",
                  f"{row.get('points')} pts from {row.get('played')} games (was {ordinal(before)})",
                  link=f"/teams/{tid}", targets=[("club", tid)])
        )
    return events, current


def places_events(
    code: str, standings: dict[str, Any], listing: dict[str, Any], saved: Any, now: datetime
) -> tuple[list[Event], dict[str, Any]]:
    """What a table changes, if it is settled. `listing`: the matches from yesterday to tomorrow. `saved`, and what to save next: {places, loaded,
    quiet}, the last settled table, when it was loaded, and see settled_table.py. Until December 2026 it was only the places, maybe from the middle
    of a match: they aren't compared with."""
    saved = saved if isinstance(saved, dict) and "places" in saved else {"places": None, "loaded": None, "quiet": None}
    matches = [m for m in listing["matches"] if (m.get("competition") or {}).get("code") == code]
    seen, loaded = (_parse_utc(answer["meta"]["fetched_at"]) for answer in (listing, standings))
    ready, quiet = settled(matches, seen, loaded, now, _parse_utc(saved["quiet"]))
    new = {**saved, "quiet": quiet.isoformat() if quiet else None}
    before = _parse_utc(saved["loaded"])
    if not ready or (before and (loaded <= before or another_soon(matches, now, SAME_EVENING))):
        return [], new
    events, places = standings_events(code, standings, saved["places"])
    return events, {**new, "places": places, "loaded": loaded.isoformat()}


def _involvement(goals: int, assists: int) -> str:
    def times(n: int, one: str, many: str) -> str:
        return one if n == 1 else many.format(n=n)

    parts = []
    if goals:
        parts.append(times(goals, "scored", "scored {n}"))
    if assists:
        parts.append(times(assists, "got an assist", "got {n} assists"))
    return " and ".join(parts)


def scorer_events(code: str, scorers: list[dict[str, Any]], previous: dict[str, list[int]] | None) -> tuple[list[Event], dict[str, list[int]]]:
    """Goals / assists added since the last run, for players in the scorer table."""
    league = LEAGUE_NAMES.get(code, code)
    current, events = {}, []
    for s in scorers:
        pid = (s.get("player") or {}).get("id")
        if not pid:
            continue
        goals, assists = s.get("goals") or 0, s.get("assists") or 0
        current[str(pid)] = [goals, assists]
        before = (previous or {}).get(str(pid))
        if previous is None or before is None:
            continue  # new to the table: no reliable "before"
        dg, da = goals - before[0], assists - before[1]
        if dg <= 0 and da <= 0:
            continue
        name = s["player"].get("name") or "Player"
        events.append(
            Event("player", f"scorer:{code}:{pid}:{goals}:{assists}",
                  f"{name} {_involvement(max(dg, 0), max(da, 0))}",
                  f"{goals} goals · {assists} assists {in_league(league)} this season",
                  link=f"/players/{pid}", targets=[("player", pid)])
        )
    return events, current


def prediction_events(predictions: list[dict[str, Any]], matches: dict[int, dict[str, Any]]) -> list[Event]:
    """Tell users when a prediction they saved for a real fixture is graded."""
    events = []
    for p in predictions:
        m = matches.get(int(p.get("external_match_id") or 0))
        if not m or not p.get("user_id"):
            continue
        g = grade(p["win_prob_home"], p["draw_prob"], p["win_prob_away"], m)
        if g["status"] != "graded":
            continue
        h, a = _name(m.get("home_team")), _name(m.get("away_team"))
        shown = dict(zip(OUTCOMES, split_percents(p["win_prob_home"], p["draw_prob"], p["win_prob_away"])))
        label = {"home": f"{h} to win", "draw": "a draw", "away": f"{a} to win"}
        verdict = "Correct" if g["correct"] else "Missed"
        body = (
            f"{verdict}: you favoured {label[g['predicted']]} ({shown[g['predicted']]}%)."
            f" Brier score {g['brier']:.2f} (lower is better)."
        )
        events.append(
            Event("prediction", f"graded:{p['id']}", f"Prediction graded: {h} {g['score']['home']}–{g['score']['away']} {a}",
                  body, link="/dashboard", user_ids=[p["user_id"]])
        )
    return events


def league_events(graded: list[dict[str, Any]]) -> list[Event]:
    """Tell users their prediction league pick was graded."""
    verdicts = {3: "Exact score: 3 points", 1: "Correct result: 1 point", 0: "Missed: 0 points"}
    events = []
    for r in graded:
        h, a = r["home_team"], r["away_team"]
        picked = {"home": f"{h} to win", "draw": "a draw", "away": f"{a} to win"}[r["pick"]]
        if r.get("home_goals") is not None:
            picked += f" ({r['home_goals']}–{r['away_goals']})"
        events.append(
            Event("prediction", f"league:{r['id']}", f"Your pick was graded: {h} {r['result_home']}–{r['result_away']} {a}",
                  f"{verdicts[r['points']]}. You picked {picked}.", link="/league", user_ids=[r["user_id"]])
        )
    return events


def deliver_to_users(events: list[Event]) -> None:
    """Deliver events addressed to specific users outside a notifier run (synchronous)."""
    user_ids = sorted({u for e in events for u in e.user_ids})
    if not user_ids:
        return
    rows = fan_out(events, [], Notifier._load_prefs(user_ids))
    if rows:
        Notifier._insert(rows)


def intl_result_events(csv_text: str, name_to_id: dict[str, int], today: date) -> list[Event]:
    """Recent national-team results from the international results dataset."""
    since = today - timedelta(days=INTL_LOOKBACK_DAYS)
    events = []
    for row in csv.DictReader(io.StringIO(csv_text)):
        try:
            day = date.fromisoformat(row["date"])
        except (KeyError, ValueError):
            continue
        if day < since or row.get("tournament") in INTL_SKIP_TOURNAMENTS:
            continue
        if row.get("home_score") in ("", "NA", None) or row.get("away_score") in ("", "NA", None):
            continue
        targets = [("national_team", name_to_id[n.lower()]) for n in (row["home_team"], row["away_team"]) if n.lower() in name_to_id]
        if not targets:
            continue
        h, a, hs, as_ = row["home_team"], row["away_team"], int(row["home_score"]), int(row["away_score"])
        outcome = "Draw" if hs == as_ else f"{h if hs > as_ else a} win"
        events.append(
            Event("result", f"intl:{day.isoformat()}:{h.lower()}:{a.lower()}", f"FT: {h} {hs}–{as_} {a}",
                  f"{row.get('tournament')} · {outcome} · from the daily international results update",
                  link="/predict", targets=targets, data={"date": day.isoformat()})
        )
    return events


def fan_out(
    events: list[Event],
    follows: list[dict[str, Any]],
    prefs: dict[str, dict[str, bool]],
) -> list[dict[str, Any]]:
    """Notification rows for everyone who follows what each event concerns."""
    followers: dict[tuple[str, int], list[dict[str, Any]]] = {}
    for f in follows:
        followers.setdefault((f["entity_type"], int(f["entity_id"])), []).append(f)

    rows: dict[tuple[str, str], dict[str, Any]] = {}
    for e in events:
        recipients: dict[str, str | None] = {uid: e.image for uid in e.user_ids}
        for target in e.targets:
            for f in followers.get((target[0], int(target[1])), []):
                recipients.setdefault(f["user_id"], e.image or f.get("crest"))
        for uid, image in recipients.items():
            if not {**DEFAULT_PREFS, **prefs.get(uid, {})}.get(e.kind, True):
                continue
            rows.setdefault(
                (uid, e.key),
                {"user_id": uid, "kind": e.kind, "title": e.title, "body": e.body, "link": e.link,
                 "image": image, "data": e.data, "dedupe_key": e.key},
            )
    return list(rows.values())


def national_team_names(follows: list[dict[str, Any]], directory: dict[str, dict[str, Any]]) -> dict[str, int]:
    """Lower-case results-dataset name -> football-data id, for followed national teams. The names
    come from the provider's `directory` (FootballService.national_teams): a follow's own name is
    whatever its user sent, and must not decide which team other followers hear about."""
    followed = {int(f["entity_id"]) for f in follows if f["entity_type"] == "national_team"}
    return {DATASET_ALIASES.get(name, name): team["id"] for name, team in directory.items() if team.get("id") in followed}


# -- I/O -----------------------------------------------------------------------


class Notifier:
    def __init__(self, svc: FootballService, spacing_seconds: float = 6.0) -> None:
        self.svc = svc
        self.spacing = spacing_seconds
        self.issues: list[str] = []  # what went wrong in the last run, for the admin dashboard
        self.data_problems: list[str] = []  # the model's files that the last daily download couldn't update: shown until the next one

    def _load_follows(self) -> list[dict[str, Any]]:
        return all_rows(lambda: supabase.table("follows").select("user_id, entity_type, entity_id, name, crest").order("id"))

    @staticmethod
    def _load_prefs(user_ids: list[str]) -> dict[str, dict[str, bool]]:
        prefs: dict[str, dict[str, bool]] = {}
        for chunk in chunks(user_ids, 200):
            resp = supabase.table("notification_prefs").select("user_id, prefs").in_("user_id", chunk).execute()
            # Anything but an object counts as "all on": one bad row must not stop everyone's notifications.
            prefs.update({r["user_id"]: r["prefs"] if isinstance(r.get("prefs"), dict) else {} for r in resp.data or []})
        return prefs

    def _get_state(self, key: str) -> Any:
        resp = supabase.table("notifier_state").select("value").eq("key", key).limit(1).execute()
        return (resp.data or [{}])[0].get("value")

    def _set_state(self, key: str, value: Any) -> None:
        supabase.table("notifier_state").upsert(
            {"key": key, "value": value, "updated_at": datetime.now(timezone.utc).isoformat()}, on_conflict="key"
        ).execute()

    @staticmethod
    def _insert(rows: list[dict[str, Any]]) -> None:
        for chunk in chunks(rows, 500):
            supabase.table("notifications").upsert(chunk, on_conflict="user_id,dedupe_key", ignore_duplicates=True).execute()

    def _predictions_for(self, match_ids: list[int]) -> list[dict[str, Any]]:
        rows = []
        for chunk in chunks(match_ids, 100):
            rows += all_rows(
                lambda: supabase.table("predictions")
                .select("id, user_id, win_prob_home, draw_prob, win_prob_away, external_match_id")
                .in_("external_match_id", chunk).order("id")
            )  # fmt: skip
        return rows

    def _delete_old(self, now: datetime) -> None:
        cutoff = (now - timedelta(days=RETENTION_DAYS)).isoformat()
        supabase.table("notifications").delete().lt("created_at", cutoff).execute()
        api_cutoff = (now - timedelta(days=API_DATA_RETENTION_DAYS)).isoformat()
        try:
            supabase.table("api_request_logs").delete().lt("created_at", api_cutoff).execute()
            supabase.table("api_cache").delete().lt("expires_at", api_cutoff).execute()
        except Exception as exc:  # tables from supabase_football_api.sql may not exist
            logger.warning("Notifier: API log / cache clean-up failed (%s)", exc)

    @staticmethod
    def _download_intl() -> str:
        if demo_mode():  # frozen data: no results download, no model data refresh
            raise NotInDemoSnapshot()
        return _download(os.getenv("NOTIFIER_INTL_URL", INTL_URL))

    @staticmethod
    def _refresh_model_data(text: str) -> list[str]:
        """Serve the model with the downloaded dataset, and with the other files it needs from the same folder. Of a bad
        download the current copy stays. Returns what wasn't updated."""
        folder = os.getenv("NOTIFIER_INTL_URL", INTL_URL).rpartition("/")[0]
        extras, problems = {}, []
        for name in model_data_files():
            try:
                extras[name] = _download(f"{folder}/{name}")
            except Exception as exc:
                logger.warning("Notifier: %s download failed (%s)", name, exc)
                problems.append(f"{name} not updated (download failed)")
        try:
            data_up_to, refused = refresh_model_data(text, extras)
        except Exception as exc:
            logger.warning("Notifier: results dataset not updated (%s)", exc)
            return ["the model's data not updated (results.csv refused)"]
        if data_up_to:
            world_cup_summary.cache_clear()  # history pages read the same file
            _matches_by_day.cache_clear()
            logger.info("Notifier: model data now up to %s", data_up_to)
        return problems + [f"{name} not updated (refused)" for name in refused]

    @staticmethod
    def _tell(events: list[Event], matches: list[dict[str, Any]]) -> tuple[int, list[Event]]:
        """The kick-offs and results, then the bell keeps only the result. Returns how many notifications were written, and the events
        that are left for the followers: all of them if supabase_live_alerts.sql hasn't been run."""
        by_id = {m["id"]: m for m in matches}
        alerts = [match_alerts.alert(by_id[int(e.key.split(":")[1])], e.kind, e.key, e.title, e.body, e.data) for e in events if e.key.startswith(ALERTS)]
        try:
            match_watches.follow([m for m in matches if m.get("utc_date")])
            sent = match_alerts.send(alerts) if alerts else {}
            over = [m["id"] for m in matches if m.get("status") == "finished"]
            if over:
                match_alerts.over(over)
        except match_alerts.NotReady:
            return 0, events
        return sum(sent.values()), [e for e in events if not e.key.startswith(ALERTS)]

    async def _pause(self) -> None:
        if self.spacing:
            await asyncio.sleep(self.spacing)

    async def run_once(self, now: datetime | None = None) -> dict[str, int]:
        """One pass. Returns the number of events per source and rows written."""
        now = now or datetime.now(timezone.utc)
        today = now.date()
        self.issues = []
        follows = await run_in_threadpool(self._load_follows)
        events: list[Event] = []
        # Saved only after the notifications are: if a run fails before that, the next one finds the same changes.
        state: dict[str, Any] = {}

        # Matches: yesterday..tomorrow (the same request the cache warm-up makes).
        finished: dict[int, dict[str, Any]] = {}
        matches: list[dict[str, Any]] = []
        listing = None
        try:
            listing = await self.svc.matches(today - timedelta(days=1), today + timedelta(days=1), None, None)
            matches = listing["matches"]
            events += match_events(matches, now)
            finished = {m["id"]: m for m in matches if m.get("status") == "finished"}
        except ProviderError as exc:
            logger.info("Notifier: matches unavailable (%s)", type(exc).__name__)
            self.issues.append(f"matches unavailable ({_reason(exc)})")

        if finished:
            predictions = await run_in_threadpool(self._predictions_for, list(finished))
            events += prediction_events(predictions, finished)

        # Prediction league: club ratings, the model's picks before kick-off, grading after.
        league_state, league_detail = "ok", "Model picks and grading up to date"
        if league.club_elo_due(now):
            try:
                await league.refresh_club_elo(self.svc, now, self._pause)
                league_detail = "Club ratings rebuilt; model picks and grading up to date"
            except ProviderError as exc:  # cached seasons make the next try cheaper
                logger.info("Notifier: club Elo not refreshed (%s)", type(exc).__name__)
                league_state, league_detail = "degraded", f"Club ratings not refreshed ({_reason(exc)})"
        try:
            await run_in_threadpool(league.ensure_model_picks, matches, now)
            if finished:
                await run_in_threadpool(league.grade_matches, finished, now)
            # Not only the picks graded now: an earlier run, or the League page, may have failed to tell someone.
            told = _parse_utc(await run_in_threadpool(self._get_state, GRADED_KEY)) or now - timedelta(days=1)
            told = max(told, now - timedelta(days=RETENTION_DAYS - 1))  # older ones may have been told and cleaned up
            events += league_events(await run_in_threadpool(league.graded_since, told - GRADED_OVERLAP))
            state[GRADED_KEY] = now.isoformat()
        except Exception as exc:  # tables from supabase_league.sql may not exist
            logger.warning("Notifier: prediction league step failed (%s)", exc)
            league_state, league_detail = "failed", f"Model picks or grading failed ({type(exc).__name__})"
        if league_state != "ok":
            self.issues.append(league_detail[0].lower() + league_detail[1:])
        await run_in_threadpool(jobs.record, jobs.LEAGUE, league_state, league_detail, now)

        if follows:
            types = {f["entity_type"] for f in follows}
            if "club" in types:
                for code in CATALOG_LEAGUES:
                    await self._pause()
                    try:
                        standings = await self.svc.standings(code)
                    except ProviderError as exc:
                        self.issues.append(f"{code} standings skipped ({_reason(exc)})")
                        continue
                    if listing is None:
                        continue  # nobody knows whether a match is on
                    previous = await run_in_threadpool(self._get_state, f"standings:{code}")
                    found, current = places_events(code, standings, listing, previous, now)
                    events += found
                    if current != previous:
                        state[f"standings:{code}"] = current
            if "player" in types:
                for code in SCORER_COMPETITIONS:
                    await self._pause()
                    try:
                        scorers = (await self.svc.scorers(code, SCORER_LIMIT))["scorers"]
                    except ProviderError as exc:
                        self.issues.append(f"{code} scorers skipped ({_reason(exc)})")
                        continue
                    previous = await run_in_threadpool(self._get_state, f"scorers:{code}")
                    found, current = scorer_events(code, scorers, previous)
                    events += found
                    state[f"scorers:{code}"] = current

        # Daily: international results dataset (followers' results + the model's data),
        # clean-up of old notifications, API logs and cache.
        daily = await run_in_threadpool(self._get_state, "daily") or {}
        last = _parse_utc(daily.get("checked_at"))
        if last is None or now - last >= INTL_REFRESH:
            names = {}
            if any(f["entity_type"] == "national_team" for f in follows):
                await self._pause()
                names = national_team_names(follows, await self.svc.national_teams())
                if not names:  # tomorrow's update looks back far enough to include today's results
                    self.issues.append("international results not sent (national teams unavailable)")
            done = True
            try:
                text = await run_in_threadpool(self._download_intl)
                if names:
                    events += intl_result_events(text, names, today)
            except Exception as exc:  # network trouble: try again next run
                logger.info("Notifier: international results download failed (%s)", exc)
                self.issues.append("international results download failed")
                done = False
            else:
                self.data_problems = await run_in_threadpool(self._refresh_model_data, text)
            if done:
                await run_in_threadpool(self._delete_old, now)
                try:
                    await match_watches.drop_old(self.svc, now, self._pause)
                except Exception as exc:  # the table from supabase_live_alerts.sql may not exist
                    logger.info("Notifier: old \"Notify me\" matches not dropped (%s)", type(exc).__name__)
                state["daily"] = {"checked_at": now.isoformat()}
        self.issues += self.data_problems

        found, told = len(events), 0
        if matches:
            told, events = await run_in_threadpool(self._tell, events, matches)
        if events:
            user_ids = sorted({f["user_id"] for f in follows} | {u for e in events for u in e.user_ids})
            prefs = await run_in_threadpool(self._load_prefs, user_ids) if user_ids else {}
            rows = fan_out(events, follows, prefs)
            if rows:
                await run_in_threadpool(self._insert, rows)
            told += len(rows)
        stats = {"events": found, "rows": told}
        for key, value in state.items():
            await run_in_threadpool(self._set_state, key, value)
        return stats


def _download(url: str) -> str:
    with urllib.request.urlopen(url, timeout=60) as resp:  # noqa: S310 (fixed https URL)
        return resp.read().decode("utf-8")


def _reason(exc: Exception) -> str:
    return "rate limit" if isinstance(exc, ProviderRateLimited) else "provider unavailable"


def run_status(stats: dict[str, int], issues: list[str]) -> tuple[str, str]:
    """(state, detail) of a run that finished: degraded when any step was skipped."""
    if not issues:
        return "ok", f"{stats['events']} event(s), {stats['rows']} notification(s) sent"
    shown = "; ".join(issues[:3]) + (f"; +{len(issues) - 3} more" if len(issues) > 3 else "")
    return "degraded", f"{len(issues)} step(s) skipped: {shown}"


async def notifier_loop(svc: FootballService) -> None:
    interval = float(os.getenv("NOTIFIER_INTERVAL_SECONDS", "300"))
    notifier = Notifier(svc, float(os.getenv("NOTIFIER_SPACING_SECONDS", "6")))
    await asyncio.sleep(float(os.getenv("NOTIFIER_START_DELAY_SECONDS", "60")))  # after the warm-up
    while True:
        try:
            stats = await notifier.run_once()
            logger.info("Notifier run: %d event(s), %d notification row(s)", stats["events"], stats["rows"])
            state, detail = run_status(stats, notifier.issues)
        except Exception as exc:  # never let the background task die (e.g. tables not created yet)
            logger.warning("Notifier run failed: %s", exc)
            state, detail = "failed", f"Run crashed ({type(exc).__name__})"
        release()
        await run_in_threadpool(jobs.record, jobs.NOTIFIER, state, detail)
        await asyncio.sleep(interval)


def notifier_enabled() -> bool:
    return os.getenv("NOTIFIER", "1").lower() not in ("0", "false", "no")
