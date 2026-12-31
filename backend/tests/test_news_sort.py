"""Topics, clubs, players, betting and "Trending now", from clear words only. All headlines are made up."""

import pytest

from app.services.news_sort import Names, is_betting, is_women, topic, trending
from tests.news_data import ATLETI, BARCA, BAYERN, CITY, CLUBS, INTER, NICE, PLAYERS, REAL, UNITED

NAMES = Names.of([c for c in CLUBS if c["league"] != "International"], PLAYERS)


@pytest.mark.parametrize("title, expected", [
    ("Winger agrees a five-year deal", "transfers"), ("Barça sign teenage keeper", "transfers"), ("Marlasca joins on loan until summer: loan deal done", "transfers"),
    ("Two clubs trigger release clause", "transfers"), ("Midfielder signs a new contract", "transfers"), ("Bayern in transfer talks", "transfers"),
    ("Barça beat Real Madrid", "match"), ("Barça 3-1 Atleti", "match"), ("Late winner turns the derby around", "match"), ("Injury-time winner sinks City", "match"), ("Goal ruled out as United held to a draw", "match"),
    ("Captain sidelined for weeks", "injuries"), ("Marlasca out for three weeks", "injuries"), ("Hamstring injury for keeper", "injuries"), ("Defender ruled out of the final", "injuries"),
    ("Barça close to first signing", "transfers"), ("Best friends sign for Barça", "transfers"), ("Barça's top transfer target", "transfers"), ("Club complete signing of the keeper", "transfers"),
    ("Midseason awards: worst signings, and who beat whom", "match"), ("Barça name their squad for Saturday", "team"), ("Club appoint new coach", "team"),
])  # fmt: skip
def test_clear_words_in_the_headline(title, expected):
    assert topic(title, None) == expected


@pytest.mark.parametrize("title", [
    "What a week in football", "Fans show signs of patience", "A good sign for the league", "Season 2026-27: all you need to know", "Coach adds insult to injury".replace("Coach ", "Chairman "),
    "Late winner hides a hamstring injury", "Marlasca signs, then suffers a knee injury", "The 4-4-2 is back", "Back in 1-2 weeks",
    "Midseason awards: Best players, worst signings, more", "The best and worst signings so far", "Ten worst summer signings", "Signing of the season: our vote", "Ranking every club's January signings", "Best transfers of the decade",
    "Summer signings ranked", "Grading the league's new signings",
])  # fmt: skip
def test_no_topic_if_it_isnt_clear(title):
    assert topic(title, None) is None


def test_the_summary_only_helps_a_headline_without_any_word():
    assert topic("A busy night for Marlasca", "He suffered a fractured toe.") == "injuries"
    assert topic("A busy night for Marlasca", "He signed a new contract and got injured.") is None
    assert topic("A busy night for Marlasca", "The coach was happy with the squad.") is None  # nearly every summary has a coach in it
    assert topic("Barça beat Atleti", "Marlasca has a hamstring injury and wants a transfer.") == "match"


@pytest.mark.parametrize("title, expected", [
    ("Barca wait for Marlasca", [BARCA]), ("Barça’s night", [BARCA]), ("BARCELONA win again", [BARCA]), ("Real Madrid and Atletico Madrid share the points", [ATLETI, REAL]),
    ("Man City v Man Utd: the derby", [CITY, UNITED]), ("Manchester United look for a coach", [UNITED]), ("Bayern Munich rest their captain", [BAYERN]), ("Inter Milan are top", [INTER]), ("OGC Nice have a plan", [NICE]),
])  # fmt: skip
def test_clubs_in_the_headline(title, expected):
    assert NAMES.clubs_in(title) == sorted(expected)


@pytest.mark.parametrize("title", [
    "City are back", "United in crisis", "Real problems for the league", "A nice evening", "Nice evening in the league", "Inter Miami sign keeper", "Barcelona SC win in Guayaquil", "Madrid prepares for the final",
    "Milan hosts the opening", "Athletic keeper shines", "Bayernland", "Atletico Mineiro lose",
])  # fmt: skip
def test_better_no_club_than_a_wrong_one(title):
    assert NAMES.clubs_in(title) == []


@pytest.mark.parametrize("title, expected", [
    ("Marlasca stays", {"Teo Marlasca"}), ("Teo Marlasca and Zubeldain start", {"Teo Marlasca", "Iker Zubeldain"}), ("Barça’s Marlasca is fit", {"Teo Marlasca"}), ("Sources: Marlasca to leave", {"Teo Marlasca"}),
    ("Vidalito scores", {"Vidalito"}), ("Rafa Oltrán scores", {"Rafa Oltrán"}), ("Rafa Oltran scores", {"Rafa Oltrán"}),
    ("Oltrán scores", set()), ("Pablo Marlasca scores", set()), ("Marlasca Junior scores", set()), ("Stones in the road", set()), ("marlasca", set()), ("Nobody we know", set()),
])  # fmt: skip
def test_players(title, expected):
    assert NAMES.players_in(title) == expected


def test_without_the_football_data_there_are_no_names():
    assert (Names().clubs_in("Barça beat Real Madrid"), Names().players_in("Teo Marlasca scores")) == ([], set())


@pytest.mark.parametrize("text", [
    "Best bets for Saturday", "Betting tips: who wins?", "Barça v Real Madrid: odds and picks", "The bookies’ favourites", "Free bet: 20 for 5", "Get this bonus code", "Weekend accumulator", "Odds-on favourites", "Gambling firm on the shirt",
    "https://www.espn.com/espn/betting/story/_/id/1/made-up",
])  # fmt: skip
def test_betting(text):
    assert is_betting(text)


@pytest.mark.parametrize("text", ["Real Betis win", "Against all odds, they stay up", "Coach at odds with the board", "Alphabet of football", "Real Madrid offer Marlasca a new contract", "Better late than never", None])
def test_not_betting(text):
    assert not is_betting(text)


@pytest.mark.parametrize("text", ["Barça Women win again", "The women's final", "Women’s World Cup draw", "Barça Femení sign keeper", "WSL round-up", "Lionesses name squad", "https://www.espn.com/football/story/_/id/1/womens-super-league"])
def test_womens_football(text):
    assert is_women(text)


def test_trending_counts_each_headline_once():
    rows = [
        ("Barça want Marlasca", "transfers", ["Barça", "Teo Marlasca", "Barça"]), ("BARÇA want Marlasca!", "transfers", ["Barça", "Teo Marlasca"]),  # the same one
        ("Marlasca to Barça?", "transfers", ["Barça", "Teo Marlasca"]), ("Barça beat Atleti", "match", ["Barça", "Atleti"]), ("Atleti lose", None, ["Atleti"]), ("One time only", None, ["Man City"]),
    ]  # fmt: skip
    assert trending(rows) == [
        {"name": "Barça", "headlines": 3, "topic": "transfers"}, {"name": "Teo Marlasca", "headlines": 2, "topic": "transfers"}, {"name": "Atleti", "headlines": 2, "topic": None},
    ]  # fmt: skip


def test_fewer_than_three_names_are_no_trend():
    assert trending([("A", None, ["X", "Y"]), ("B", None, ["X", "Y"]), ("C", None, ["Z"])]) == []
    assert len(trending([(str(n), None, list("UVWXYZ")) for n in range(2)])) == 5
