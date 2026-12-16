"""Legends import (scripts/legends_import.py): the rules, offline. No request leaves a test."""

from datetime import date

import httpx
import pytest

from app.services.providers import WIKIPEDIA_USER_AGENT
from scripts import legends_import as li

INFOBOX = """{{Infobox football biography
| name = Test Player
| position = [[Midfielder#Attacking midfielder|Attacking midfielder]], [[Forward (association football)|forward]]
| youthyears1 = 1990–1994
| youthclubs1 = [[Youth FC]]
| years1 = 1995–2000
| clubs1 = [[Real Madrid Castilla|Real Madrid B]]
| years2 = 1996–2004
| clubs2 = [[Club A]]
| years3 = 2004
| clubs3 = → [[Club Bravo]] (loan)
| years4 = {{nowrap|2005–2008}}
| clubs4 = [[Club Charlie]]
| years5 = 2013
| clubs5 = [[Comeback FC]]
| years6 = 2026–
| clubs6 = [[Later FC]]
| nationalyears1 = 1998–2008
| nationalteam1 = [[Testland national football team|Testland]]
}}
Some text.
== Honours ==
"""


def test_senior_spells_skip_youth_national_and_reserve_rows():
    spells = li.senior_spells(INFOBOX)
    assert [(s["club"], s["start"], s["end"]) for s in spells] == [
        ("Club A", 1996, 2004), ("Club Bravo", 2004, 2004), ("Club Charlie", 2005, 2008), ("Comeback FC", 2013, 2013), ("Later FC", 2026, None),
    ]  # fmt: skip


def test_main_career_ends_at_the_first_gap_of_more_than_three_years():
    c = li.career(li.senior_spells(INFOBOX), 2026)
    assert (c["first"], c["last"], c["present"]) == (1996, 2008, False)
    assert c["decades"] == [1990, 2000]  # comebacks don't add decades
    assert [(s["club"], s["start"], s["end"]) for s in c["comebacks"]] == [("Comeback FC", 2013, 2013), ("Later FC", 2026, None)]


@pytest.mark.parametrize(
    "spells, expected",
    [
        ([(2004, 2021), (2021, 2023), (2023, None)], (2004, None, True, [])),  # still playing: "2004–present"
        ([(1979, 2000), (2018, 2018)], (1979, 2000, False, [2018])),  # one-off 18 years later
        ([(1993, 2011), (2012, 2013), (2018, 2018)], (1993, 2013, False, [2018])),  # a 1-year break is not a comeback
        ([(1990, 2000), (2003, 2005)], (1990, 2005, False, [])),  # exactly 3 years: still the main career
        ([(1990, 2000), (2004, 2005)], (1990, 2000, False, [2004])),  # 4 years: comeback
        ([(1985, 2005), (2005, None)], (1985, None, True, [])),  # an open spell runs to this year
    ],
)
def test_career_and_comebacks(spells, expected):
    c = li.career([{"club": f"C{i}", "start": s, "end": e} for i, (s, e) in enumerate(spells)], 2026)
    assert (c["first"], c["last"], c["present"], [s["start"] for s in c["comebacks"]]) == expected


def test_no_senior_career_in_the_infobox():
    assert li.career([], 2026) == {"first": None, "last": None, "present": False, "decades": [], "comebacks": []}


def test_infobox_position_and_honours_anchor():
    assert li.infobox_position(INFOBOX) == "Attacking midfielder"
    assert li.position_group(li.infobox_position(INFOBOX)) == "Midfielder"
    assert li.honours_anchor(INFOBOX) == "Honours"
    assert li.honours_anchor("== Career ==") is None


@pytest.mark.parametrize(
    "text, group",
    [("goalkeeper", "Goalkeeper"), ("centre-back", "Defender"), ("full-back", "Defender"), ("wing half", "Midfielder"),
     ("defensive midfielder", "Midfielder"), ("winger", "Forward"), ("Outside right", "Forward"), ("coach", None)],
)  # fmt: skip
def test_position_groups(text, group):
    assert li.position_group(text) == group


@pytest.mark.parametrize(
    "code, short, ok",
    [("cc0", "CC0", True), ("cc-by-4.0", "CC BY 4.0", True), ("cc-by-sa-3.0-de", "CC BY-SA 3.0 de", True),
     ("pd", "Public domain", True), ("pd-old-70", None, True), ("cc-by-nc-2.0", "CC BY-NC 2.0", False),
     ("gfdl", "GFDL", False), ("fal", "Free Art License", False), (None, None, False), ("", "Attribution", False)],
)  # fmt: skip
def test_only_clearly_free_licences(code, short, ok):
    assert li.free_licence(code, short) is ok


def test_restrictions_and_credits():
    assert li.restrictions_ok(None) and li.restrictions_ok("personality") and li.restrictions_ok("personality|trademarked")
    assert not li.restrictions_ok("insignia") and not li.restrictions_ok("personality|ngo")
    assert li.plain('<span>Unknown author</span> <span>Unknown author</span>') == "Unknown author"
    assert li.plain('<a href="//commons.wikimedia.org/wiki/User:X">Bryan&nbsp;Berlin</a>') == "Bryan Berlin"


def test_photo_candidates_prefer_match_photos_and_drop_other_images():
    files = ["File:Messi yawn.jpg", "File:Barcelona graffiti Messi.jpg", "File:Messi signature.png",
             "File:Ecuador vs Argentina.jpg", "File:Messi with FC Barcelona 2011.jpg", "File:Portrait.jpg"]  # fmt: skip
    out = li.photo_candidates(files, ["FC Barcelona", "Argentina"], exclude="File:Portrait.jpg")
    assert out == ["File:Ecuador vs Argentina.jpg", "File:Messi with FC Barcelona 2011.jpg"]


def test_up_to_date_needs_same_revisions_version_and_recent_media():
    prev = {"import_version": li.IMPORT_VERSION, "revisions": {"wikidata": 5, "enwiki": 9}, "media_checked": "2026-12-01"}
    today = date(2026, 12, 17)
    assert li.up_to_date(prev, 5, 9, today)
    assert not li.up_to_date(prev, 6, 9, today)  # Wikidata item edited
    assert not li.up_to_date(prev, 5, 10, today)  # article edited
    assert not li.up_to_date({**prev, "import_version": li.IMPORT_VERSION - 1}, 5, 9, today)
    assert not li.up_to_date(prev, 5, 9, date(2027, 1, 15))  # photos and licences checked again monthly
    assert not li.up_to_date(None, 5, 9, today)


# -- a player built from Wikidata-shaped data, without requests ---------------------------------
def snak(value):
    return {"datavalue": {"value": value}}


def item(qid):
    return snak({"id": qid})


def time_(year, precision=9):
    return {"time": f"+{year}-00-00T00:00:00Z" if precision < 11 else f"+{year}-06-24T00:00:00Z", "precision": precision}


def team_claim(qid, start, end, apps=None):
    q = {"P580": [snak(time_(start))], "P582": [snak(time_(end))] if end else []}
    if apps is not None:
        q["P1350"] = [snak({"amount": f"+{apps}"})]
    return {"mainsnak": item(qid), "qualifiers": {k: v for k, v in q.items() if v}, "rank": "normal"}


ENTITY = {
    "id": "Q1", "lastrevid": 100, "labels": {"mul": {"value": "Test Player"}},
    "sitelinks": {"enwiki": {"title": "Test Player"}},
    "claims": {
        "P106": [{"mainsnak": item("Q937857")}], "P21": [{"mainsnak": item("Q6581097")}],
        "P569": [{"mainsnak": snak(time_(1975, 11))}], "P413": [{"mainsnak": item("Qwing")}],
        "P2048": [{"mainsnak": snak({"amount": "+1.70", "unit": "http://www.wikidata.org/entity/Q11573"})}],
        "P1477": [{"mainsnak": snak({"text": "Test Andrés Player", "language": "es"})}],
        "P54": [team_claim("Qa", 1996, 2004, 300), team_claim("Qres", 1995, 1996, 20),
                team_claim("Qnat", 1998, 2008, 80), team_claim("Qu20", 1994, 1995, 10), team_claim("Qcat", 2000, 2004, 5)],
        "P166": [{"mainsnak": item("Qaward"), "qualifiers": {"P585": [snak(time_(2001))]}},
                 {"mainsnak": item("Qaward"), "qualifiers": {"P585": [snak(time_(2001))]}},
                 {"mainsnak": item("Qaward"), "qualifiers": {"P585": [snak(time_(2002))]}},
                 {"mainsnak": item("Qaward"), "qualifiers": {"P585": [snak(time_(2005)), snak(time_(2003))]}},  # two years, one statement
                 {"mainsnak": item("Qshoe")},  # no year
                 {"mainsnak": item("Qnolabel"), "qualifiers": {"P585": [snak(time_(2004))]}}],  # no name to show
    },
}  # fmt: skip
REFS = {
    "Qwing": {"labels": {"en": {"value": "wing half"}}},
    "Qa": {"labels": {"en": {"value": "Club A"}}, "claims": {"P31": [{"mainsnak": item("Q476028")}]}},
    "Qres": {"labels": {"en": {"value": "Club A Reserves"}}, "claims": {"P31": [{"mainsnak": item("Q2412834")}]}},
    "Qnat": {"labels": {"en": {"value": "Testland men's national football team"}},
             "claims": {"P31": [{"mainsnak": item("Q6979593")}], "P463": [{"mainsnak": item("Q58733")}], "P1532": [{"mainsnak": item("Qland")}]}},
    "Qu20": {"labels": {"en": {"value": "Testland national under-20 football team"}}, "claims": {"P31": [{"mainsnak": item("Q6979593")}]}},
    "Qcat": {"labels": {"en": {"value": "Catalonia national football team"}}, "claims": {"P31": [{"mainsnak": item("Q6979593")}]}},
    "Qland": {"claims": {"P297": [{"mainsnak": snak("TL")}]}},
    "Qaward": {"labels": {"en": {"value": "Player of the Year"}}},
    "Qshoe": {"labels": {"mul": {"value": "Golden Shoe"}}},
    "Qnolabel": {"labels": {"fr": {"value": "Prix sans nom anglais"}}},
}  # fmt: skip


def build(entry=None, goat=False):
    entry = entry or {"qid": "Q1"}
    return li.build_player(entry, ENTITY, REFS, {"revid": 9, "text": INFOBOX}, "Test Player", None, date(2026, 12, 17), goat)


def test_build_player_record():
    r = build()
    assert (r["name"], r["full_name"], r["birth"]["date"], r["height_cm"]) == ("Test Player", "Test Andrés Player", "1975-06-24", 170)
    assert (r["nation"], r["nation_code"], r["continent"]) == ("Testland", "tl", "South America")
    assert r["position_group"] == "Midfielder" and r["positions"] == ["wing half"]
    assert r["career"] == {"first": 1996, "last": 2008, "present": False} and r["decades"] == [1990, 2000]
    assert [c["club"] for c in r["comebacks"]] == ["Comeback FC", "Later FC"]
    assert r["comebacks"][0]["source"] == "https://en.wikipedia.org/wiki/Test_Player"
    assert [(c["name"], c["first_team"]) for c in r["clubs"]] == [("Club A Reserves", False), ("Club A", True)]
    assert [(n["name"], n["senior"]) for n in r["national_teams"]] == [
        ("Testland", True), ("Testland national under-20 football team", False), ("Catalonia", False)]  # fmt: skip
    assert [(a["name"], a["year"]) for a in r["awards"]] == [
        ("Player of the Year", 2001), ("Player of the Year", 2002), ("Player of the Year", 2003), ("Player of the Year", 2005), ("Golden Shoe", None)]  # fmt: skip
    assert r["honours_url"] == "https://en.wikipedia.org/wiki/Test_Player#Honours"
    assert r["revisions"] == {"wikidata": 100, "enwiki": 9}
    assert r["portrait"] is None and r["photos"] == [] and r["bio"] == {"en": None, "bn": None}


def test_team_honours_come_only_from_the_curated_list():
    assert build()["honours"] == []  # nothing is imported or guessed
    curated = [{"team": "Testland", "competition": "Cup", "season": "2004", "source": "https://en.wikipedia.org/wiki/2004_Cup", "curated": True}]
    assert build({"qid": "Q1", "honours": curated}, goat=True)["honours"] == curated


def test_position_group_override_wins():
    assert build({"qid": "Q1", "position_group": "Forward"})["position_group"] == "Forward"


def test_identity_check_refuses_non_footballers_and_women():
    assert li.check_identity(ENTITY) is None
    singer = {**ENTITY, "claims": {**ENTITY["claims"], "P106": [{"mainsnak": item("Q177220")}]}}
    assert li.check_identity(singer) == "not an association football player on Wikidata"
    woman = {**ENTITY, "claims": {**ENTITY["claims"], "P21": [{"mainsnak": item("Q6581072")}]}}
    assert li.check_identity(woman) == "not male on Wikidata"


# -- the list ---------------------------------------------------------------------------------------
def test_the_list_has_messi_first_and_no_duplicates():
    entries = li.load_list()
    assert entries[0]["qid"] == "Q615" and entries[0]["goat"] is True
    assert len(entries) >= 101 and len({e["qid"] for e in entries}) == len(entries)
    assert all(e.get("position_group") in (None, "Goalkeeper", "Defender", "Midfielder", "Forward") for e in entries)


def test_messis_honours_are_curated_and_each_has_a_source():
    honours = li.load_list()[0]["honours"]
    assert len(honours) >= 40
    for h in honours:
        assert h["curated"] is True and h["source"].startswith("https://en.wikipedia.org/wiki/") and h["season"] and h["competition"]
    assert not any(h["competition"] == "Supercopa de España" and h["season"] == "2005" for h in honours)  # not credited


# -- requests ---------------------------------------------------------------------------------------
def test_requests_use_the_shared_user_agent_and_retry(monkeypatch):
    seen = []

    def handler(request):
        seen.append(request.headers["User-Agent"])
        return httpx.Response(503) if len(seen) == 1 else httpx.Response(200, json={"ok": True})

    client = httpx.Client(transport=httpx.MockTransport(handler), headers={"User-Agent": WIKIPEDIA_USER_AGENT})
    monkeypatch.setattr(li.time, "sleep", lambda s: None)
    net = li.Wikimedia(client, pause=0)
    assert net.get("https://www.wikidata.org/w/api.php") == {"ok": True}
    assert seen == [WIKIPEDIA_USER_AGENT] * 2 and net.requests == 2


def test_requests_are_spaced_by_the_pause(monkeypatch):
    clock, waits = [0.0], []
    monkeypatch.setattr(li.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(li.time, "sleep", lambda s: waits.append(s))
    client = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={})))
    net = li.Wikimedia(client, pause=1.0)
    net.get("https://a")
    net.get("https://b")
    assert waits and waits[-1] == pytest.approx(1.0)


def test_media_keeps_only_free_licences(monkeypatch):
    def page(title, licence, restrictions=""):
        return {"title": title, "imageinfo": [{"thumburl": f"https://upload/{title}", "descriptionurl": f"https://commons/{title}",
                "mime": "image/jpeg", "extmetadata": {"License": {"value": licence}, "LicenseShortName": {"value": licence.upper()},
                "Artist": {"value": "<b>Ana</b>"}, "Restrictions": {"value": restrictions}}}]}  # fmt: skip

    body = {"query": {"pages": [page("File:A.jpg", "cc-by-sa-4.0", "personality"), page("File:B.jpg", "cc-by-nc-2.0"),
                                page("File:C.jpg", "cc0", "insignia"), page("File:D.jpg", "pd")]}}  # fmt: skip
    client = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json=body)))
    monkeypatch.setattr(li.time, "sleep", lambda s: None)
    out = li.Wikimedia(client, pause=0).media(["File:A.jpg", "File:B.jpg", "File:C.jpg", "File:D.jpg"], 640)
    assert [(m["file"], m["author"], m["restrictions"]) for m in out] == [("File:A.jpg", "Ana", ["personality"]), ("File:D.jpg", "Ana", [])]


def test_several_fields_on_one_infobox_line():
    text = """{{Use dmy dates|date=May 2020}}
{{Infobox football biography
| years1 = 1981–1984 |clubs1 = [[Gladsaxe-Hero Boldklub|Gladsaxe-Hero]]     |caps1 = 46  |goals1 = 0
| youth_years1 = 1975–1980 | youth_clubs1 = [[Youth FC]]
| years2 = {{nowrap|1991–1999}} | clubs2 = [[Manchester United F.C.|Manchester United]] | caps2 = 292
| nationalyears1 = 1987–2001 | nationalteam1 = [[Denmark national football team|Denmark]]
}}"""
    assert li.senior_spells(text) == [
        {"club": "Gladsaxe-Hero", "start": 1981, "end": 1984}, {"club": "Manchester United", "start": 1991, "end": 1999}]  # fmt: skip


def test_football_infobox_embedded_in_another():
    text = """{{Infobox officeholder
| spouse = {{Plainlist|
* {{Marriage|A|1988|1995|end=div}}
}}
| module = {{Infobox football biography
| embed = yes
| years1 = 1985–1988 | clubs1 = [[CR Vasco da Gama|Vasco da Gama]] | caps1 = 141
| years2 = 2009 | clubs2 = [[America Football Club (Rio de Janeiro)|America-RJ]]
}}
}}"""
    assert [(s["club"], s["start"], s["end"]) for s in li.senior_spells(text)] == [("Vasco da Gama", 1985, 1988), ("America-RJ", 2009, 2009)]


@pytest.mark.parametrize(
    "title, name",
    [("Xavi (footballer, born 1980)", "Xavi"), ("Luis Suárez (Uruguayan footballer)", "Luis Suárez"),
     ("Claude Makélélé", "Claude Makélélé"), ("Park Ji-sung", "Park Ji-sung"), (None, "Test Player")],
)  # fmt: skip
def test_display_name_is_the_article_title_without_disambiguation(title, name):
    assert li.display_name(title, ENTITY) == name


def test_full_name_comes_from_the_infobox_then_wikidata():
    figo = """{{Infobox football biography
| full_name = Luís Filipe Madeira Caeiro Figo<ref>{{cite web |url=https://example.org |title=Squad lists}}</ref>
| birth_date = {{birth date and age|1972|11|4|df=y}} | position = [[Winger (association football)|Winger]]
}}"""
    assert li.infobox_full_name(figo) == "Luís Filipe Madeira Caeiro Figo"
    assert li.infobox_full_name("{{Infobox football biography\n| fullname = '''Andrés Iniesta''' [[Luján]]\n}}") == "Andrés Iniesta Luján"
    assert li.infobox_full_name(INFOBOX) is None
    assert build()["full_name"] == "Test Andrés Player"  # no infobox full name: Wikidata's birth name
    no_name = {**ENTITY, "claims": {k: v for k, v in ENTITY["claims"].items() if k != "P1477"}}
    record = li.build_player({"qid": "Q1"}, no_name, REFS, {"revid": 9, "text": INFOBOX}, "Test Player", None, date(2026, 12, 17), False)
    assert record["full_name"] is None  # "Not available", not the short name
