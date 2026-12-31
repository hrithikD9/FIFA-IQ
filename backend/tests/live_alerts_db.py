"""In-memory stand-ins for the functions in supabase_live_alerts.sql, and a football API with a clock. The real functions have their own
test: tests/sql/test_live_alerts.sql."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import httpx

from app.services import api_cache, told_scores
from app.services.api_cache import ApiCache
from app.services.football import FootballService
from app.services.providers import FootballDataProvider, SlidingWindowLimiter, TheSportsDbProvider

KICKOFF = datetime(2026, 12, 28, 20, 0, tzinfo=timezone.utc)
BARCA, MADRID = (81, "FC Barcelona", "Barça"), (86, "Real Madrid CF", "Real Madrid")


def add_sql(db):
    """`users`: rows of auth.users, {id, favorites: {club: {id}, national_team: {id}}}."""

    def told(row, who):
        prefs = next((p["prefs"] for p in db.tables.get("notification_prefs", []) if p["user_id"] == who), {})
        return prefs.get(row["kind"]) is not False if isinstance(prefs, dict) else True

    def send(tables, params):
        out = []
        for a in params["alerts"]:
            teams, national = [a["home"], a["away"]], a["international"]
            follows, people = tables.get("follows", []), {}
            for u in tables.get("users", []):
                team = (u["favorites"].get("national_team" if national else "club") or {}).get("id")
                if team in teams and not (a["kind"] == "countdown" and national):
                    people[u["id"]] = team
            if a["kind"] != "countdown":
                for f in follows:
                    if f["entity_type"] == ("national_team" if national else "club") and f["entity_id"] in teams:
                        people.setdefault(f["user_id"], f["entity_id"])
                for f in follows:
                    if f["entity_type"] == "player" and not national and (f.get("meta") or {}).get("team_id") in teams:
                        people.setdefault(f["user_id"], f["meta"]["team_id"])
            asked = {w["user_id"] for w in tables.get("match_watches", []) if w["match_id"] == a["match_id"]}
            sent = 0
            for who in [*people, *(asked - people.keys())]:
                have = any(n["user_id"] == who and n["dedupe_key"] == a["key"] for n in tables.get("notifications", []))
                if have or not (told(a, who) or (who in asked and a["kind"] in ("match_reminder", "result"))):
                    continue
                image = a["image"] or {a["home"]: a["home_image"], a["away"]: a["away_image"]}.get(people.get(who))
                row = {"user_id": who, **{k: a[k] for k in ("kind", "title", "body", "link", "data")}, "image": image, "dedupe_key": a["key"]}
                db.table("notifications").insert(json.loads(json.dumps(row))).execute()
                sent += 1
            out.append({"key": a["key"], "sent": sent})
        return out

    def over(tables, params):
        ids = params["match_ids"]
        tables["match_watches"] = [w for w in tables.get("match_watches", []) if w["match_id"] not in ids]
        gone = [
            n for n in tables.get("notifications", [])
            if n["link"] in {f"/results/{i}" for i in ids} and n["kind"] in ("goal", "countdown", "match_reminder") and n["dismissed_at"] is None
        ]  # fmt: skip
        for n in gone:
            n["dismissed_at"] = n["read_at"] = "gone"
        return len(gone)

    def add(tables, p):
        rows = tables.setdefault("match_watches", [])
        mine = [w for w in rows if w["user_id"] == p["viewer"] and w["match_id"] != p["match"]]
        if len(mine) >= 20:
            return False
        rows[:] = [w for w in rows if (w["user_id"], w["match_id"]) != (p["viewer"], p["match"])]
        rows.append({"user_id": p["viewer"], "match_id": p["match"], "kickoff": p["starts"], "home": p["home_name"], "away": p["away_name"], "competition": p["competition_name"]})
        return True

    def follow(tables, params):
        for w in tables.get("match_watches", []):
            for m in params["matches"]:
                if m["match_id"] == w["match_id"]:
                    w.update(m)
        return 0

    db.functions |= {"match_alerts_send": send, "match_alerts_over": over, "match_watch_add": add, "match_watches_follow": follow}
    return db


class Football:
    """football-data.org as the free plan has it: extra time and penalties aren't in the live feed. `now` moves by hand."""

    def __init__(self, monkeypatch, now=KICKOFF - timedelta(hours=2)):
        self.now, self.games, self.asked, self.down = now, {}, [], False
        for module in (api_cache, told_scores):
            monkeypatch.setattr(module, "time", SimpleNamespace(time=lambda: self.now.timestamp()))
        monkeypatch.setattr(told_scores, "_told", {})
        self.limiter = SlidingWindowLimiter(1000)
        self.restart()

    def restart(self):
        """A new process: nothing in memory."""
        fd = FootballDataProvider("key", transport=httpx.MockTransport(self._answer), limiter=self.limiter)
        self.svc = FootballService(ApiCache(), fd, TheSportsDbProvider(transport=httpx.MockTransport(lambda r: httpx.Response(500))))

    def game(self, match_id=501, home=BARCA, away=MADRID, kickoff=KICKOFF, status="TIMED", score=(None, None), code="PD", **more):
        def team(t):
            return {"id": t[0], "name": t[1], "shortName": t[2], "crest": f"https://crests/{t[0]}.png"}

        score = {"fullTime": {"home": score[0], "away": score[1]}, "duration": "REGULAR", **more.pop("scores", {})}
        self.games[match_id] = {
            "id": match_id, "utcDate": kickoff.isoformat().replace("+00:00", "Z"), "status": status, "homeTeam": team(home), "awayTeam": team(away),
            "competition": {"id": 1, "code": code, "name": "Primera Division" if code == "PD" else code}, "score": score, **more,
        }  # fmt: skip

    def is_now(self, status, *score, match_id=501, **scores):
        game = self.games[match_id]
        game["status"] = status
        if score:
            game["score"] = {**game["score"], "fullTime": {"home": score[0], "away": score[1]}}
        game["score"] = {**game["score"], **scores}
        if status == "FINISHED":
            h, a = game["score"]["fullTime"].values()
            game["score"]["winner"] = "DRAW" if h == a else "HOME_TEAM" if h > a else "AWAY_TEAM"

    def _answer(self, request):
        path, params = request.url.path.removeprefix("/v4/"), dict(request.url.params)
        self.asked.append("live" if "status" in params else "list" if path == "matches" else path)
        if self.down:
            return httpx.Response(self.down)
        if path.startswith("matches/"):
            game = self.games.get(int(path.split("/")[1]))
            return httpx.Response(200, json=game) if game else httpx.Response(404)
        assert path == "matches", path
        games = [g for g in self.games.values() if not g.get("gone")]
        if "status" in params:
            games = [g for g in games if g["status"] in params["status"].split(",")]
        else:
            games = [g for g in games if params["dateFrom"] <= g["utcDate"][:10] < params["dateTo"]]
        return httpx.Response(200, json={"matches": games})
