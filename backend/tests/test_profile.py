"""Profile: validation, photo links and their display priority, removing a photo,
leaderboard privacy and names, and deleting your own account."""

from datetime import timedelta
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.routers import admin as admin_router
from app.services import comments, league, photos, profiles, roles
from tests.fake_supabase import FakeSupabase
from tests.test_league import NOW, graded_picks

PROJECT = "https://proj.supabase.co"
OWN = f"{PROJECT}/storage/v1/object/public/avatars/u1/avatar.webp?v=1734000000"
GOOGLE = "https://lh3.googleusercontent.com/a/photo"
ANA = {"id": "u1", "email": "ana@x.io", "user_metadata": {"full_name": "Ana", "avatar_url": GOOGLE},
       "app_metadata": {"provider": "google", "providers": ["google"]}}
BEN = {"id": "u2", "email": "ben@x.io", "user_metadata": {"full_name": "Ben"}, "app_metadata": {}}
SHOWN = {"show_on_leaderboard": True}
NOT_ALLOWED = "That leaderboard name isn't allowed. Please choose another."


class MissingTable(Exception):
    code = "PGRST205"


class FakeProject(FakeSupabase):
    """The fake database plus Auth admin and Storage calls, recorded."""

    def __init__(self, users):
        super().__init__()
        self.supabase_url = PROJECT
        self.users = users
        self.metadata_updates: list[tuple[str, dict]] = []
        self.deleted_users: list[str] = []
        self.supabase_key = "test-key"
        self.files = {"u1": [{"name": "avatar.webp"}], "u2": [{"name": "avatar.webp"}]}
        self.removed: list[str] = []
        self.missing_tables: set[str] = set()
        self.auth = SimpleNamespace(
            admin=SimpleNamespace(
                list_users=lambda page, per_page: self.users if page == 1 else [],
                update_user_by_id=lambda uid, attrs: self.metadata_updates.append((uid, attrs["user_metadata"])),
                delete_user=lambda uid: self.deleted_users.append(uid),
                get_user_by_id=self.get_user,
            )
        )
        bucket = SimpleNamespace(list=lambda folder, options=None: self.files.get(folder, []), remove=lambda paths: self.removed.extend(paths),
                                 copy=lambda source, target: self.copies.append(target))  # fmt: skip
        self.copies: list[str] = []
        self.storage = SimpleNamespace(from_=lambda name: bucket)

    def get_user(self, uid):
        user = next(u for u in self.users if u["id"] == uid)
        return SimpleNamespace(user=SimpleNamespace(model_dump=lambda: user))

    def table(self, name):
        if name in self.missing_tables:
            def fail(*args, **kwargs):
                raise MissingTable(f"relation {name} does not exist")
            return SimpleNamespace(select=fail, delete=fail, update=fail, upsert=fail, insert=fail)
        return super().table(name)


@pytest.fixture
def db(monkeypatch):
    fake = FakeProject([ANA, BEN])
    for module in (profiles, league, comments, admin_router, photos, roles):
        monkeypatch.setattr(module, "supabase", fake)
    monkeypatch.setattr(photos, "_opens", lambda file: file in fake.copies)
    monkeypatch.setitem(league._names, "at", float("-inf"))
    yield fake
    app.dependency_overrides.clear()


def shown_link(db):
    return f"{PROJECT}/storage/v1/object/public/avatars/{db.copies[-1]}"


def as_user(user):
    app.dependency_overrides[get_current_user] = lambda: user
    return TestClient(app)


# -- photo links -------------------------------------------------------------------------
@pytest.mark.parametrize(
    "url, shown",
    [
        (OWN, True),
        (f"{PROJECT}/storage/v1/object/public/avatars/u2/avatar.webp", False),  # someone else's folder
        ("https://evil.example/avatars/u1/avatar.webp", False),  # not our storage
        (f"{PROJECT}/storage/v1/object/public/avatars/u1/../u2/avatar.webp", False),
        (f"{PROJECT}/storage/v1/object/public/avatars/u1/nested/avatar.webp", False),
        (f"{PROJECT}/storage/v1/object/public/avatars/u1/", False),
        (f'{PROJECT}/storage/v1/object/public/avatars/u1/a.webp"onerror="x', False),
        (12, False),
    ],
)
def test_custom_photo_must_be_in_the_users_own_folder(db, url, shown):
    user = {"id": "u1", "user_metadata": {"custom_avatar_url": url}}
    assert (profiles.custom_avatar(user) == url) is shown


def test_photo_priority_is_custom_then_google_then_initials(db):
    assert profiles.avatar_url({**ANA, "user_metadata": {**ANA["user_metadata"], "custom_avatar_url": OWN}}) == OWN
    assert profiles.avatar_url(ANA) == GOOGLE
    bad_custom = {**ANA, "user_metadata": {**ANA["user_metadata"], "custom_avatar_url": "https://evil.example/x.png"}}
    assert profiles.avatar_url(bad_custom) == GOOGLE
    assert profiles.avatar_url(BEN) is None  # initials


@pytest.mark.parametrize(
    "app_metadata, url, shown",
    [
        ({"provider": "google"}, GOOGLE, True),
        ({"provider": "email", "providers": ["email", "google"]}, GOOGLE, True),  # Google linked later
        ({"provider": "email", "providers": ["email"]}, GOOGLE, False),  # typed in, not from Google sign-in
        ({}, GOOGLE, False),
        ({"provider": "google"}, "https://evil.example/me.png", False),  # any other https link
        ({"provider": "google"}, "http://lh3.googleusercontent.com/a/x", False),
        ({"provider": "google"}, "https://lh3.googleusercontent.com.evil.example/a/x", False),
        ({"provider": "google"}, "https://lh3.googleusercontent.com@evil.example/a/x", False),
        ({"provider": "google"}, "https://googleusercontent.com/a/x", False),
    ],
)
def test_provider_photo_only_from_google_sign_in(db, app_metadata, url, shown):
    user = {"id": "u3", "user_metadata": {"avatar_url": url}, "app_metadata": app_metadata}
    assert (profiles.avatar_url(user) == url) is shown
    assert (profiles.avatar_url({**user, "user_metadata": {"picture": url}}) == url) is shown


def test_github_account_shows_its_upload_then_initials(db):
    """GitHub sign-in: the uploaded photo wins; GitHub's own photo is not used as a fallback."""
    github = {"id": "u1", "user_metadata": {"full_name": "Leo Fan", "avatar_url": "https://avatars.githubusercontent.com/u/123?v=4"},
              "app_metadata": {"provider": "github", "providers": ["github"]}}  # fmt: skip
    uploaded = {**github, "user_metadata": {**github["user_metadata"], "custom_avatar_url": OWN}}
    assert profiles.avatar_url(uploaded) == OWN
    assert profiles.leaderboard_identity(uploaded, SHOWN)["avatar_url"] == OWN
    assert profiles.avatar_url(github) is None  # initials
    assert profiles.leaderboard_identity(github, SHOWN)["avatar_url"] is None


# -- read and update ---------------------------------------------------------------------
def test_first_read_creates_the_missing_profile_row(db):
    body = as_user(ANA).get("/api/v1/profile/").json()
    assert body == {"full_name": "Ana", "bio": None, "leaderboard_name": None, "show_on_leaderboard": True,
                    "leaderboard_shown_as": "Ana", "leaderboard_fallback": "Ana", "custom_avatar_url": None, "avatar_url": GOOGLE,
                    "public_id": db.tables["profiles"][0]["public_id"]}  # fmt: skip
    assert [r["id"] for r in db.tables["profiles"]] == ["u1"]


@pytest.mark.parametrize(
    "change, message",
    [
        ({"full_name": "A"}, "Display name must be 2–60 characters."),
        ({"full_name": "x" * 61}, "Display name must be 2–60 characters."),
        ({"full_name": "   "}, "Enter your name."),
        ({"bio": "x" * 161}, "Bio must be at most 160 characters."),
        ({"leaderboard_name": "A"}, "Leaderboard name must be 2–30 characters."),
        ({"leaderboard_name": "x" * 31}, "Leaderboard name must be 2–30 characters."),
        ({"leaderboard_name": "Fuck You"}, NOT_ALLOWED),
        ({"leaderboard_name": " fifa-iq   MODEL "}, NOT_ALLOWED),
        ({"custom_avatar_url": f"{PROJECT}/storage/v1/object/public/avatars/u2/avatar.webp"}, "That photo link isn't in your own photo folder."),
    ],
)
def test_invalid_changes_are_refused_by_the_server(db, change, message):
    resp = as_user(ANA).patch("/api/v1/profile/", json=change)
    assert resp.status_code == 422 and resp.json()["detail"] == message
    assert db.metadata_updates == []
    assert not any(db.tables["profiles"][0][column] for column in change if column in ("bio", "leaderboard_name"))


def test_unknown_or_empty_updates_are_refused(db):
    client = as_user(ANA)
    assert client.patch("/api/v1/profile/", json={"role": "Admin"}).status_code == 422
    assert client.patch("/api/v1/profile/", json={}).status_code == 422


def test_saving_details_updates_metadata_and_the_profile_row(db):
    resp = as_user(ANA).patch("/api/v1/profile/", json={"full_name": "  Ana   Lopez ", "bio": " Culer since 1999 ",
                                                         "leaderboard_name": "AnaL", "custom_avatar_url": OWN})  # fmt: skip
    assert resp.status_code == 200
    body = resp.json()
    assert (body["full_name"], body["bio"], body["leaderboard_name"], body["custom_avatar_url"], body["avatar_url"]) == (
        "Ana Lopez", "Culer since 1999", "AnaL", shown_link(db), shown_link(db))  # fmt: skip
    assert db.metadata_updates == [("u1", {"custom_avatar_url": OWN}), ("u1", {"full_name": "Ana Lopez"})]
    row = db.tables["profiles"][0]
    assert (row["full_name"], row["bio"], row["leaderboard_name"]) == ("Ana Lopez", "Culer since 1999", "AnaL")
    assert "google" not in str(db.metadata_updates)  # Google's avatar_url is never touched


def test_removing_the_photo_deletes_only_your_files_and_falls_back_to_google(db):
    with_photo = {**ANA, "user_metadata": {**ANA["user_metadata"], "custom_avatar_url": OWN}}
    body = as_user(with_photo).delete("/api/v1/profile/avatar").json()
    assert db.removed == ["u1/avatar.webp"]
    assert db.metadata_updates == [("u1", {"custom_avatar_url": None})]
    assert body["custom_avatar_url"] is None and body["avatar_url"] == GOOGLE


# -- leaderboard -------------------------------------------------------------------------
def test_leaderboard_uses_the_public_name_photo_and_privacy_switch(db):
    old = NOW - timedelta(days=20)
    db.tables["league_picks"] = graded_picks("u1", [1] * 10, 1, old) + graded_picks("u2", [3] * 10, 50, old)
    as_user(ANA).patch("/api/v1/profile/", json={"leaderboard_name": "AnaL"})
    as_user(BEN).patch("/api/v1/profile/", json={"show_on_leaderboard": False})
    board = as_user(ANA).get("/api/v1/league/leaderboard").json()  # overrides are app-wide: set the user each time
    by_name = {e["name"]: e for e in board["ranked"]}
    assert set(by_name) >= {"AnaL", "Anonymous fan"}
    assert by_name["AnaL"]["avatar_url"] is None and by_name["AnaL"]["is_you"]  # her photo would tell whose name it is
    assert by_name["Anonymous fan"]["avatar_url"] is None
    assert "Ben" not in str(board) and "ben@x.io" not in str(board)

    as_user(BEN).patch("/api/v1/profile/", json={"show_on_leaderboard": True})  # shown again at once
    names = {e["name"] for e in as_user(ANA).get("/api/v1/league/leaderboard").json()["ranked"]}
    assert "Ben" in names
    as_user(ANA).patch("/api/v1/profile/", json={"leaderboard_name": ""})  # her own name again, with her photo
    board = as_user(ANA).get("/api/v1/league/leaderboard").json()
    assert next(e["avatar_url"] for e in board["ranked"] if e["name"] == "Ana") == GOOGLE


@pytest.mark.parametrize(
    "meta, shown",
    [
        ({"full_name": "  Leo   Fan  "}, "Leo Fan"),  # tidied like the profile form does
        ({"full_name": "L"}, None),  # under 2 characters
        ({"full_name": "x" * 61}, None),  # over 60
        ({"full_name": "   "}, None),
        ({"full_name": {"first": "Leo"}}, None),  # not text
        ({"name": "Leo Fan"}, "Leo Fan"),  # other providers' key
        ({"full_name": "FIFA-IQ model"}, None),  # the league's model player
        ({"full_name": "fifa iq MODEL 🤖"}, None),
        ({"full_name": "FIFA_IQ"}, None),
        ({"full_name": "FIFA-IQ fan Leo"}, "FIFA-IQ fan Leo"),  # only the names themselves are reserved
        ({"full_name": "Fuck You"}, None),  # the comments' word filter
        ({"full_name": "Scunthorpe Fan"}, "Scunthorpe Fan"),  # whole words only
    ],
)
def test_leaderboard_name_from_user_metadata_is_checked(meta, shown):
    """user_metadata can be set by the user directly, bypassing the profile form's checks."""
    assert profiles.leaderboard_identity({"id": "u1", "user_metadata": meta}, SHOWN)["name"] == shown


def test_a_leaderboard_name_impersonating_the_model_is_not_shown():
    user = {"id": "u1", "user_metadata": {"full_name": "Leo Fan"}}
    assert profiles.leaderboard_identity(user, {**SHOWN, "leaderboard_name": "FIFA-IQ Model"})["name"] is None


def test_a_blocked_leaderboard_name_shows_the_same_fallback_as_on_comments(db):
    db.tables["profiles"] = [{"id": "u1", **SHOWN, "leaderboard_name": "Fuck You"}]
    assert board_name(db) == ("Fan u1", None)  # not their full name, Ana, nor her photo
    rude = {**ANA, "user_metadata": {**ANA["user_metadata"], "full_name": "Fuck You"}}
    assert comments.display_name(rude) == "Fan u1"


@pytest.mark.parametrize("full_name, leaderboard_name, shown_as, fallback", [
    ("Ana", None, "Ana", "Ana"), ("Ana", "AnaL", "AnaL", "Ana"),
    ("Ana", "Fuck You", "Fan u1", "Ana"),  # saved before such names were refused
    ("Fuck You", None, "Fan u1", "Fan u1"), ("FIFA-IQ model", "AnaL", "AnaL", "Fan u1"), ("A", None, "Fan u1", "Fan u1"),
])  # fmt: skip
def test_your_profile_says_what_the_leaderboard_shows(db, full_name, leaderboard_name, shown_as, fallback):
    user = {**ANA, "user_metadata": {**ANA["user_metadata"], "full_name": full_name}}
    db.users = [user, BEN]
    db.tables["profiles"] = [{"id": "u1", **SHOWN, "leaderboard_name": leaderboard_name}]
    profile = as_user(user).get("/api/v1/profile/").json()
    assert (profile["leaderboard_shown_as"], profile["leaderboard_fallback"]) == (shown_as, fallback)
    assert board_name(db, user)[0] == shown_as
    as_user(user).patch("/api/v1/profile/", json={"leaderboard_name": ""})
    assert board_name(db, user)[0] == fallback


def test_an_old_refused_name_does_not_block_other_changes(db):
    db.tables["profiles"] = [{"id": "u1", **SHOWN, "leaderboard_name": "Fuck You"}]
    assert as_user(ANA).patch("/api/v1/profile/", json={"show_on_leaderboard": False}).status_code == 200


def board_name(db, user=ANA):
    db.tables["league_picks"] = graded_picks("u1", [1] * 10, 1, NOW - timedelta(days=20))
    (entry,) = as_user(user).get("/api/v1/league/leaderboard").json()["ranked"]
    return entry["name"], entry["avatar_url"]


@pytest.mark.parametrize("rows", [[], [{"id": "u1"}], [{"id": "u1", "show_on_leaderboard": None}], [{"id": "u2", **SHOWN}]])
def test_a_missing_profile_or_setting_hides_the_name(db, rows):
    db.tables["profiles"] = rows
    assert board_name(db) == ("Anonymous fan", None)


def test_names_are_hidden_while_the_settings_cannot_be_loaded(db, monkeypatch):
    db.tables["profiles"] = [{"id": "u1", **SHOWN}]
    load = profiles.profiles_by_id

    def fail():
        raise RuntimeError("Server disconnected")

    monkeypatch.setattr(profiles, "profiles_by_id", fail)
    assert board_name(db) == ("Anonymous fan", None)
    monkeypatch.setattr(profiles, "profiles_by_id", load)
    assert board_name(db) == ("Ana", GOOGLE)  # tried again at once, not after the 10 minutes names are kept


def test_names_are_hidden_without_the_profiles_table(db):
    db.missing_tables = {"profiles"}
    assert board_name(db) == ("Anonymous fan", None)


def test_an_unchecked_name_shows_as_fan_on_the_board(db):
    old = NOW - timedelta(days=20)
    db.tables["league_picks"] = graded_picks("u1", [1] * 10, 1, old)
    db.users = [{**ANA, "user_metadata": {**ANA["user_metadata"], "full_name": "FIFA-IQ model"}}, BEN]
    db.tables["profiles"] = [{"id": "u1", **SHOWN}]
    names = [e["name"] for e in as_user(ANA).get("/api/v1/league/leaderboard").json()["ranked"]]
    assert names == ["Fan u1"]  # not "FIFA-IQ model": the model has no picks here, so nobody may use its name


def test_admin_users_table_gets_the_checked_photo(db):
    from app.services.admin_stats import user_row

    spoofed = {**BEN, "user_metadata": {"full_name": "Ben", "custom_avatar_url": "https://evil.example/x.png"}}
    assert user_row(spoofed, 0)["avatar_url"] is None
    assert user_row(ANA, 0)["avatar_url"] == GOOGLE


# -- deleting an account -------------------------------------------------------------------
def test_delete_needs_the_typed_confirmation(db):
    client = as_user(ANA)
    for body in ({}, {"confirm": "delete"}, {"confirm": "yes"}):
        assert client.request("DELETE", "/api/v1/profile/", json=body).status_code == 422
    assert db.deleted_users == []


def test_admins_cannot_delete_themselves(db):
    admin = {**ANA, "app_metadata": {"role": "admin"}}
    resp = as_user(admin).request("DELETE", "/api/v1/profile/", json={"confirm": "DELETE"})
    assert resp.status_code == 403 and db.deleted_users == []


def test_comments_are_part_of_your_data():
    assert {("comment_likes", "user_id"), ("comment_reports", "reporter_id"), ("match_comments", "user_id")} <= set(profiles.USER_TABLES)


def test_deleting_removes_only_your_data_files_and_login(db):
    for table, column in profiles.USER_TABLES:
        db.tables[table] = [{column: "u1", "v": 1}, {column: "u2", "v": 2}]
    db.missing_tables = {"feedback"}  # an optional table this project doesn't have
    resp = as_user(ANA).request("DELETE", "/api/v1/profile/", json={"confirm": "DELETE"})
    assert resp.status_code == 200 and resp.json() == {"deleted": True}
    for table, column in profiles.USER_TABLES:
        if table != "feedback":
            assert [r[column] for r in db.tables[table]] == ["u2"], table
    assert db.removed == ["u1/avatar.webp"] and db.deleted_users == ["u1"]


def test_deleting_takes_you_out_of_community_first(db, monkeypatch):
    """Open pages must hear about it: see community.delete_person."""
    steps = []
    monkeypatch.setattr("app.services.community.delete_person", lambda uid: steps.append((uid, list(db.deleted_users))))
    assert as_user(ANA).request("DELETE", "/api/v1/profile/", json={"confirm": "DELETE"}).status_code == 200
    assert steps == [("u1", [])] and db.deleted_users == ["u1"]


def test_deleting_forgets_which_likes_were_announced(db):
    db.tables["notifier_state"] = [{"key": k, "value": True} for k in ("like:5:u1", "like:6:u1", "like:5:u2", "daily")]
    assert as_user(ANA).request("DELETE", "/api/v1/profile/", json={"confirm": "DELETE"}).status_code == 200
    assert [r["key"] for r in db.tables["notifier_state"]] == ["like:5:u2", "daily"]


def test_a_failed_step_keeps_the_login(db):
    db.fail = "database down"
    resp = as_user(ANA).request("DELETE", "/api/v1/profile/", json={"confirm": "DELETE"})
    assert resp.status_code == 503 and db.deleted_users == []


# -- your earlier comments ---------------------------------------------------------------
@pytest.fixture
def commented(db):
    db.tables["match_comments"] = [
        {"id": i, "user_id": uid, "body": "Hi", "author_name": name, "author_avatar": "old.png", "edited_at": None}
        for i, (uid, name) in enumerate([("u1", "Ana"), ("u1", "Ana"), ("u2", "Ben")], 1)
    ]
    return db


def shown(db):
    return [(r["author_name"], r["author_avatar"]) for r in db.tables["match_comments"]]


def test_a_new_name_shows_on_your_earlier_comments_only(commented):
    assert as_user(ANA).patch("/api/v1/profile/", json={"full_name": "Ana Maria"}).status_code == 200
    assert shown(commented) == [("Ana Maria", GOOGLE), ("Ana Maria", GOOGLE), ("Ben", "old.png")]
    assert all(r["edited_at"] is None for r in commented.tables["match_comments"])  # not an edit of the comment


def test_a_new_or_removed_photo_shows_on_your_earlier_comments(commented):
    assert as_user(ANA).patch("/api/v1/profile/", json={"custom_avatar_url": OWN}).status_code == 200
    assert shown(commented)[0] == ("Ana", shown_link(commented))
    assert as_user(ANA).delete("/api/v1/profile/avatar").status_code == 200
    assert shown(commented) == [("Ana", GOOGLE), ("Ana", GOOGLE), ("Ben", "old.png")]


@pytest.mark.parametrize("change", [("patch", "", {"full_name": "Ana Maria"}), ("patch", "", {"custom_avatar_url": OWN}), ("delete", "avatar", None)])
def test_with_a_new_name_or_photo_they_get_your_club_too(commented, change):
    method, path, body = change
    fan = {**ANA, "user_metadata": {**ANA["user_metadata"], "favorites": {"club": {"id": 81, "name": "FC Barcelona"}}}}
    assert as_user(fan).request(method, f"/api/v1/profile/{path}", json=body).status_code == 200
    assert [r.get("author_club_id") for r in commented.tables["match_comments"]] == [81, 81, None]


def test_a_name_that_is_not_allowed_in_comments_becomes_a_neutral_one(commented):
    assert as_user(ANA).patch("/api/v1/profile/", json={"full_name": "Fuck You"}).status_code == 200
    assert shown(commented)[0][0] == "Fan u1"


def test_other_profile_changes_leave_comments_alone(commented):
    assert as_user(ANA).patch("/api/v1/profile/", json={"bio": "Culé", "leaderboard_name": "AM", "show_on_leaderboard": False}).status_code == 200
    assert shown(commented)[0] == ("Ana", "old.png")


def test_the_profile_is_saved_even_if_the_comments_cannot_be_updated(commented):
    commented.missing_tables = {"match_comments"}
    resp = as_user(ANA).patch("/api/v1/profile/", json={"full_name": "Ana Maria"})
    assert resp.status_code == 200 and resp.json()["full_name"] == "Ana Maria"
