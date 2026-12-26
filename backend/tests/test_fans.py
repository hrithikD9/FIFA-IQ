"""Fan cards: the exact fields each viewer gets, what is left out, the one answer for everything
that can't be opened, and what the leaderboard says about whose row it is."""

import asyncio
import re
import uuid
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.routers import admin as admin_router
from app.routers import comments as comments_router
from app.routers import fans as fans_router
from app.services import comments, fans, league, moderation, profiles
from app.services.api_cache import ApiCache
from app.services.football import FootballService
from tests.fake_supabase import FakeSupabase

NOW = datetime.now(timezone.utc)
STORAGE = "https://proj.supabase.co/storage/v1/object/public/avatars"
GOOGLE = "https://lh3.googleusercontent.com/a/"
NOT_AVAILABLE = {"detail": "This profile isn't available."}


def uid(n):
    return f"{n}{n}{n}{n}aaaa-0000-4000-8000-00000000000{n}"


ANA, BEN, CAT, DAN = (uid(n) for n in range(1, 5))
PUBLIC_ID = {u: str(uuid.uuid4()) for u in (ANA, BEN, CAT, DAN)}


def person(user_id, name, club=81, **app_metadata):
    favorites = {"club": {"id": club, "name": "Typed by the user"}, "national_team": {"id": 760}} if club else {}
    return {
        "id": user_id, "email": f"{name.lower()}@x.io", "created_at": "2026-03-05T10:00:00+00:00",
        "user_metadata": {"full_name": name, "avatar_url": f"{GOOGLE}{name}", "email": f"{name.lower()}@x.io", "favorites": favorites},
        "app_metadata": {"provider": "google", "providers": ["google"], **app_metadata},
    }  # fmt: skip


def fan_card(db):
    """What supabase_fan_card.sql does; tests/sql/test_fan_card.sql tests the real one."""

    def call(tables, p):
        rows = {c["id"]: c for c in tables["match_comments"]}

        def seen(c):
            parent = rows.get(c["parent_id"])
            return all(x is None or not x["hidden_at"] or x["user_id"] == p["viewer"] for x in (c, parent))

        if p["fan"] is not None:
            found = next((r["id"] for r in tables["profiles"] if r["public_id"] == p["fan"]), None)
        else:
            comment = rows.get(p["from_comment"])
            found = comment["user_id"] if comment and (p["moderator"] or seen(comment)) else None
        user = db.users.get(found)
        if user is None:
            return None
        theirs = sorted((c for c in rows.values() if c["user_id"] == found and seen(c)), key=lambda c: -c["id"])
        shown = [{k: c[k] for k in ("id", "parent_id", "external_match_id", "body", "like_count", "created_at")} for c in theirs]
        model = {r["external_match_id"]: r["points"] for r in tables["league_model_picks"] if r["graded_at"]}
        both = [r for r in tables["league_picks"] if r["user_id"] == found and r["graded_at"] and r["external_match_id"] in model]
        return {
            "user_id": found, "created_at": user["created_at"], "app_metadata": user["app_metadata"],
            "user_metadata": {k: v for k, v in user["user_metadata"].items() if k not in ("email", "phone")},
            "profile": next((r for r in tables["profiles"] if r["id"] == found), None),
            "hidden": any(h["user_id"] == found for h in tables["hidden_profiles"]),
            "comments": len(shown), "likes": sum(c["like_count"] for c in shown),
            "top": max((c for c in shown if c["like_count"]), key=lambda c: (c["like_count"], c["id"]), default=None), "latest": shown[:5],
            "versus_ai": {"matches": len(both), "beaten": sum(r["points"] > model[r["external_match_id"]] for r in both)},
        }  # fmt: skip

    return call


@pytest.fixture
def db(monkeypatch):
    fake = FakeSupabase()
    fake.supabase_url = "https://proj.supabase.co"
    fake.users = {ANA: person(ANA, "Ana"), BEN: person(BEN, "Ben"), CAT: person(CAT, "Cat"), DAN: person(DAN, "Dan", club=None)}
    fake.tables = {"profiles": [], "hidden_profiles": [], "league_picks": [], "league_model_picks": [], "match_comments": []}
    fake.table("profiles").insert([{"id": u, "public_id": PUBLIC_ID[u], "created_at": "x"} for u in fake.users]).execute()
    fake.functions["fan_card"] = fan_card(fake)
    for module in (fans, comments, league, moderation, profiles, admin_router):
        monkeypatch.setattr(module, "supabase", fake)
    monkeypatch.setattr(admin_router, "_list_all_users", lambda: list(fake.users.values()))
    monkeypatch.setitem(league._names, "at", float("-inf"))
    monkeypatch.setitem(league._standings, "at", float("-inf"))
    monkeypatch.setattr(fans_router, "get_football_service", lambda: Matches())
    fans_router.card_limiter.hits.clear()
    yield fake
    app.dependency_overrides.clear()


class Matches:
    async def cached_match_name(self, match_id):
        return {7: "Barça vs Sevilla"}.get(match_id)


def setting(db, user_id, **columns):
    db.table("profiles").update(columns).eq("id", user_id).execute()


def write(db, comment_id, user_id, **columns):
    db.table("match_comments").insert(
        {"id": comment_id, "user_id": user_id, "external_match_id": 7, "body": f"Comment {comment_id}", "created_at": f"2026-12-0{comment_id}", **columns}
    ).execute()


def picks(db, user_id, points, model=()):
    """Graded picks this season, and the model's on the first of them."""
    when = NOW.isoformat()
    first = 100 * int(user_id[0])
    db.tables["league_picks"] += [{"id": first + i, "user_id": user_id, "external_match_id": first + i, "kickoff": when, "graded_at": when, "points": p}
                                  for i, p in enumerate(points)]  # fmt: skip
    db.tables["league_model_picks"] += [{"external_match_id": first + i, "kickoff": when, "graded_at": when, "points": p} for i, p in enumerate(model)]


def get(db, viewer, path):
    app.dependency_overrides[get_current_user] = lambda: db.users[viewer]
    return TestClient(app).get(f"/api/v1/{path}")


def by_id(db, viewer, whose):
    return get(db, viewer, f"fans/{PUBLIC_ID[whose]}")


def by_comment(db, viewer, comment_id):
    return get(db, viewer, f"comments/{comment_id}/author")


@pytest.fixture
def ana_public(db):
    """Ana: ten graded picks (three better than the model's), two comments and a reply."""
    picks(db, ANA, [3, 1, 1, 0, 0, 1, 1, 1, 1, 1], model=[1, 0, 1, 1, 0, 0])
    write(db, 1, ANA, like_count=4)
    write(db, 2, BEN)
    write(db, 3, ANA, parent_id=2, external_match_id=8, like_count=1)
    return db


FULL = {
    "is_you": False, "name": "Ana", "avatar_url": f"{GOOGLE}Ana", "club_id": 81, "national_team_id": 760,
    "member_since": "2026-03", "badge": None,
    "league": {"rank": 1, "points": 10, "graded": 10, "correct": 8, "accuracy": 0.8, "beat_ai": {"times": 3, "matches": 6}},
    "comments": {
        "total": 2, "likes": 5,
        "top": {"body": "Comment 1", "like_count": 4, "created_at": "2026-12-01", "link": "/results/7#comment-1", "match": "Barça vs Sevilla"},
        "latest": [
            {"body": "Comment 3", "like_count": 1, "created_at": "2026-12-03", "link": "/results/8#comment-2-reply-3", "match": None},
            {"body": "Comment 1", "like_count": 4, "created_at": "2026-12-01", "link": "/results/7#comment-1", "match": "Barça vs Sevilla"},
        ],
    },
}  # fmt: skip


# -- the exact fields, for each viewer ---------------------------------------------------------
def test_a_card(ana_public):
    assert by_comment(ana_public, CAT, 1).json() == FULL
    assert by_comment(ana_public, CAT, 3).json() == FULL  # from a reply
    assert by_id(ana_public, CAT, ANA).json() == FULL
    assert ana_public.loop_calls == 0


def test_without_a_profile_row_there_are_no_league_numbers(ana_public):
    ana_public.tables["profiles"] = [r for r in ana_public.tables["profiles"] if r["id"] != ANA]
    assert by_comment(ana_public, CAT, 1).json() == {**FULL, "league": None}  # it isn't known if they want to be shown


def test_your_own_card(ana_public):
    for resp in (by_id(ana_public, ANA, ANA), by_comment(ana_public, ANA, 1)):
        assert resp.json() == {**FULL, "is_you": True}


def test_a_hidden_profile_has_only_a_neutral_name_and_the_club(ana_public):
    ana_public.tables["hidden_profiles"] = [{"user_id": ANA}]
    hidden = {"is_you": False, "name": "Fan 1111", "avatar_url": None, "club_id": 81}
    assert by_comment(ana_public, CAT, 1).json() == hidden
    # By an id kept from the leaderboard: not the name on her comments, which would tell whose row it was.
    assert by_id(ana_public, CAT, ANA).json() == {**hidden, "name": "Anonymous fan"}
    # Their own card doesn't tell them.
    assert by_id(ana_public, ANA, ANA).json() == {**FULL, "is_you": True}


@pytest.mark.parametrize("role", ["moderator", "admin"])
def test_moderators_can_hide_the_profile_from_the_card(ana_public, role):
    db = ana_public
    db.users[CAT]["app_metadata"]["role"] = role
    hide = {"moderation": {"public_id": PUBLIC_ID[ANA], "hidden": False}}
    assert by_comment(db, CAT, 1).json() == by_id(db, CAT, ANA).json() == {**FULL, **hide}  # and nothing more
    db.tables["hidden_profiles"] = [{"user_id": ANA}]
    shown = {"is_you": False, "name": "Fan 1111", "avatar_url": None, "club_id": 81, "moderation": {**hide["moderation"], "hidden": True}}
    assert by_comment(db, CAT, 1).json() == shown
    db.tables["profiles"] = [r for r in db.tables["profiles"] if r["id"] != ANA]  # never opened the settings or the league
    made = by_comment(db, CAT, 1).json()["moderation"]["public_id"]
    assert made and made == next(r["public_id"] for r in db.tables["profiles"] if r["id"] == ANA)
    for whose in ("moderator", "admin"):  # they can't be hidden
        db.users[ANA]["app_metadata"]["role"] = whose
        assert "moderation" not in by_comment(db, CAT, 1).json()
    write(db, 4, CAT)
    assert "moderation" not in by_comment(db, CAT, 4).json()  # nor can you


def test_off_the_leaderboard_there_are_no_league_numbers(ana_public):
    setting(ana_public, ANA, show_on_leaderboard=False)
    assert by_comment(ana_public, CAT, 1).json() == {**FULL, "league": None}
    assert by_comment(ana_public, ANA, 1).json()["league"] is None
    write(ana_public, 4, DAN)  # someone who never played gets the same
    assert by_comment(ana_public, CAT, 4).json()["league"] is None


@pytest.mark.parametrize("name, own", [("AM", False), ("ana", False), ("Fuck You", False), ("Ana", True), (None, True)])
def test_nothing_links_another_leaderboard_name_to_the_profile(ana_public, name, own):
    setting(ana_public, ANA, leaderboard_name=name)
    row = next(r for r in get(ana_public, CAT, "league/leaderboard").json()["ranked"] if not r["is_model"])
    shown = "Fan 1111" if name == "Fuck You" else name or "Ana"
    assert (row["name"], row["avatar_url"], row["public_id"]) == (shown, *((f"{GOOGLE}Ana", PUBLIC_ID[ANA]) if own else (None, None)))
    for viewer in (CAT, ANA):
        card = by_comment(ana_public, viewer, 1).json()
        assert card == {**FULL, "is_you": viewer == ANA, "league": FULL["league"] if own else None} and "AM" not in str(card)
    assert by_id(ana_public, CAT, ANA).status_code == (200 if own else 404)  # an id kept from before
    assert by_id(ana_public, ANA, ANA).status_code == 200  # your own always opens
    ana_public.tables["hidden_profiles"] = [{"user_id": ANA}]
    assert by_id(ana_public, CAT, ANA).status_code == (200 if own else 404)


def test_another_name_than_a_refused_one_isnt_linked_either(ana_public):
    ana_public.users[ANA]["user_metadata"]["full_name"] = "FIFA-IQ model"
    assert by_comment(ana_public, CAT, 1).json()["league"]["points"] == 10
    setting(ana_public, ANA, leaderboard_name="AM")
    assert by_comment(ana_public, CAT, 1).json()["league"] is None


def test_without_favourites_or_with_made_up_ones(ana_public):
    write(ana_public, 4, DAN)
    for favorites in ({}, "x", {"club": {"id": "81"}, "national_team": 5}, {"club": {"id": -1}}):
        ana_public.users[DAN]["user_metadata"]["favorites"] = favorites
        card = by_comment(ana_public, CAT, 4).json()
        assert card["club_id"] is None and card["national_team_id"] is None and card["name"] == "Dan"


def test_a_card_without_comments_or_enough_picks(db):
    picks(db, DAN, [3])
    card = by_id(db, CAT, DAN).json()
    assert card["comments"] == {"total": 0, "likes": 0, "top": None, "latest": []}
    assert card["league"] == {"rank": None, "points": 3, "graded": 1, "correct": 1, "accuracy": 1.0, "beat_ai": {"times": 0, "matches": 0}}
    db.tables["league_picks"][0] |= {"points": None, "graded_at": None}  # a pick, nothing graded yet
    league._standings["at"] = float("-inf")
    assert by_id(db, CAT, DAN).json()["league"]["accuracy"] is None


@pytest.mark.parametrize("app_metadata, badge", [({"role": "admin"}, "admin"), ({"role": "moderator"}, "moderator"), ({}, None)])
def test_the_badge(ana_public, app_metadata, badge):
    ana_public.users[ANA]["app_metadata"] |= app_metadata
    assert by_comment(ana_public, CAT, 1).json()["badge"] == badge
    ana_public.users[ANA]["user_metadata"]["role"] = "admin"  # typed in by the user
    assert by_comment(ana_public, CAT, 1).json()["badge"] == badge


def test_a_refused_name_is_neutral(ana_public):
    ana_public.users[ANA]["user_metadata"]["full_name"] = "FIFA-IQ model"
    assert by_comment(ana_public, CAT, 1).json()["name"] == "Fan 1111"


def test_hidden_comments_count_only_for_their_author(ana_public):
    ana_public.table("match_comments").update({"hidden_at": "2026-12-09"}).eq("id", 1).execute()
    write(ana_public, 5, ANA)
    assert by_comment(ana_public, CAT, 5).json()["comments"]["total"] == 2
    mine = by_comment(ana_public, ANA, 5).json()["comments"]
    assert mine["total"] == 3 and "hidden" not in str(mine)


# -- nothing that identifies anyone --------------------------------------------------------------
@pytest.mark.parametrize("kind", ["shown", "hidden", "photo not copied yet"])
def test_no_email_user_id_or_public_id_in_any_answer(ana_public, kind):
    db = ana_public
    if kind == "hidden":
        db.tables["hidden_profiles"] = [{"user_id": ANA}]
    if kind == "photo not copied yet":
        db.users[ANA]["user_metadata"]["custom_avatar_url"] = f"{STORAGE}/{ANA}/avatar.webp?v=1"
        assert by_comment(db, CAT, 1).json()["avatar_url"] is None
    for viewer in (ANA, CAT):
        for resp in (by_id(db, viewer, ANA), by_comment(db, viewer, 1), by_comment(db, viewer, 3), by_comment(db, viewer, 2)):
            assert resp.status_code == 200 and not re.search(r"@|user_id|hidden|[0-9a-f]{8}-[0-9a-f]{4}-", resp.text), resp.text


def test_a_copied_photo_is_shown_by_its_new_link(ana_public):
    ana_public.users[ANA]["app_metadata"]["photo"] = {"file": "shown/abc"}
    assert by_comment(ana_public, CAT, 1).json()["avatar_url"] == f"{STORAGE}/shown/abc"


# -- one answer for everything that can't be opened ------------------------------------------------
def test_everything_that_cannot_be_opened_gets_the_same_answer(ana_public):
    db = ana_public
    write(db, 4, DAN, hidden_at="2026-12-09")
    write(db, 5, CAT, parent_id=4)  # a reply under a hidden comment
    setting(db, BEN, show_on_leaderboard=False)  # nowhere to be found by this id any more
    gone = PUBLIC_ID[DAN]
    db.tables["profiles"] = [r for r in db.tables["profiles"] if r["id"] != DAN]
    answers = [get(db, ANA, f"fans/{i}") for i in (uuid.uuid4(), gone, PUBLIC_ID[BEN])]
    answers += [by_comment(db, ANA, i) for i in (4, 5, 999, 2**63 - 1)]
    assert {(r.status_code, r.text, tuple(r.headers.items())) for r in answers} == {(404, answers[0].text, tuple(answers[0].headers.items()))}
    assert answers[0].json() == NOT_AVAILABLE
    # The hidden comment's author and moderators can still see it, and open its author.
    assert by_comment(db, DAN, 4).json()["is_you"] and by_comment(db, DAN, 5).status_code == 200
    db.users[ANA]["app_metadata"]["role"] = "moderator"
    assert by_comment(db, ANA, 4).json()["name"] == "Dan"


def test_you_must_be_signed_in(db):
    app.dependency_overrides.clear()
    for path in (f"fans/{PUBLIC_ID[ANA]}", "comments/1/author"):
        assert TestClient(app).get(f"/api/v1/{path}").status_code == 401


def test_thirty_cards_a_minute(ana_public):
    for i in range(30):
        assert (by_id(ana_public, CAT, ANA) if i % 2 else by_comment(ana_public, CAT, 1)).status_code == 200
    assert by_id(ana_public, CAT, ANA).status_code == by_comment(ana_public, CAT, 1).status_code == 429
    assert by_id(ana_public, BEN, ANA).status_code == 200


def test_a_failure_says_nothing_about_its_cause(ana_public):
    ana_public.fail = f"function fan_card failed for {ANA}"
    resp = by_comment(ana_public, CAT, 1)
    assert resp.status_code == 503 and ANA not in resp.text and "fan_card" not in resp.text


# -- speed and quota -------------------------------------------------------------------------------
def test_the_leaderboard_is_counted_once_a_minute(ana_public, monkeypatch):
    counted, count = [], ana_public.functions["league_leaderboard"]
    ana_public.functions["league_leaderboard"] = lambda *a: counted.append(1) or count(*a)
    clock = {"t": 1000.0}
    monkeypatch.setattr(league.time, "monotonic", lambda: clock["t"])
    for later in (0, 59, 2):
        clock["t"] += later
        assert by_comment(ana_public, CAT, 1).json()["league"]["rank"] == 1
    assert len(counted) == 2


def test_a_card_doesnt_load_everyones_name(ana_public, monkeypatch):
    """That made the first card slow. The leaderboard still loads them."""
    asked = []
    monkeypatch.setattr(admin_router, "_list_all_users", lambda: asked.append("accounts") or [])
    monkeypatch.setattr(profiles, "profiles_by_id", lambda: asked.append("settings") or {})
    assert by_comment(ana_public, CAT, 1).json()["league"] == FULL["league"]
    assert asked == []
    get(ana_public, CAT, "league/leaderboard")
    assert asked == ["accounts", "settings"]


def test_match_names_come_only_from_the_cache():
    cache = ApiCache()
    svc = FootballService(cache, fd=None, tsdb=None)  # asking the provider would crash
    payload = {"id": 7, "status": "FINISHED", "utcDate": "2026-12-01T20:00:00Z", "homeTeam": {"id": 81, "name": "FC Barcelona", "shortName": "Barça"}}

    async def names():
        await cache.put(svc._fd_key("matches/7"), "fd", {**payload, "awayTeam": {"id": 559, "name": "Sevilla FC"}}, 60)
        await cache.put(svc._fd_key("matches/8"), "fd", {**payload, "awayTeam": {"id": None, "name": None}}, 60)
        return [await svc.cached_match_name(i) for i in (7, 8, 9)]

    assert asyncio.run(names()) == ["Barça vs Sevilla FC", None, None]


# -- the leaderboard ---------------------------------------------------------------------------------
def test_your_profile_has_your_public_id_and_no_private_switch(db):
    mine = get(db, ANA, "profile/").json()
    assert mine["public_id"] == PUBLIC_ID[ANA] and "card_public" not in mine
    app.dependency_overrides[get_current_user] = lambda: db.users[ANA]
    for change in ({"card_public": False}, {"public_id": str(uuid.uuid4())}):
        assert TestClient(app).patch("/api/v1/profile/", json=change).status_code == 422


def test_the_leaderboard_has_a_public_id_only_for_people_shown_by_name(db):
    for user in (ANA, BEN, CAT, DAN):
        picks(db, user, [1], model=[1])
    setting(db, BEN, show_on_leaderboard=False)
    db.users[CAT]["user_metadata"]["full_name"] = "Fuck You"
    db.tables["profiles"] = [r for r in db.tables["profiles"] if r["id"] != DAN]  # it isn't known if they want to be shown
    resp = get(db, BEN, "league/leaderboard")
    rows = resp.json()["unranked"]
    assert sorted((r["name"], r["public_id"] or "", r["is_you"]) for r in rows) == [
        ("Ana", PUBLIC_ID[ANA], False), ("Anonymous fan", "", False), ("Anonymous fan", "", True), ("FIFA-IQ model", "", False), ("Fan 3333", "", False),
    ]  # fmt: skip
    assert "user_id" not in resp.text and not any(u in resp.text for u in db.users)
    assert by_id(db, BEN, CAT).status_code == 404  # no name, so no way to open a card by it


def test_the_comment_answers_have_no_public_id(ana_public):
    app.dependency_overrides[get_current_user] = lambda: ana_public.users[CAT]
    ana_public.tables["comment_likes"] = []
    ana_public.tables["user_mutes"] = []
    text = TestClient(app).get("/api/v1/comments/matches/7").text
    assert "Comment 1" in text and "public_id" not in text and PUBLIC_ID[ANA] not in text
    assert comments_router.open_card is fans_router.open_card
