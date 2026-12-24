"""The comment word filter: what it refuses, and what it must let through."""

import csv
import json

import pytest

from app.ml.dl_predictor import DATA
from app.services.word_filter import WORDS_FILE, is_blocked

LEGENDS = WORDS_FILE.parent / "legends"
LISTED = [x for x in (line.strip() for line in WORDS_FILE.read_text(encoding="utf-8").splitlines()) if x and x[0] not in "#!"]


@pytest.mark.parametrize("word", LISTED)
def test_every_listed_word_is_refused_alone_and_in_a_sentence(word):
    assert is_blocked(word) and is_blocked(f"ref, {word}! খেলা") and is_blocked(word.upper())


@pytest.mark.parametrize(
    "text",
    [
        "What the FUCK was that",
        "ｆｕｃｋ",  # full-width letters
        "fu\u200bck",  # zero-width space inside
        "(shit)",
        "boka-choda",
        "Boka   Choda",
        "boka\nchoda",
        "তুই একটা হারামি।",  # Bangla full stop
        "খানকির\u200c ছেলে",  # zero-width non-joiner
        "Atalanta BC, bc!",  # the exception covers only the club's name
    ],
)
def test_case_spacing_punctuation_and_invisible_characters_dont_hide_a_word(text):
    assert is_blocked(text)


@pytest.mark.parametrize(
    "text",
    ["foul", "faul", "faltu", "abal", "shala", "sala", "kutta", "shuyor", "shuor", "janowar", "bolod", "gadha",
     "What a foul, faltu ref! kutta, shala, abal"],
)  # fmt: skip
def test_words_left_out_on_purpose_pass(text):
    assert not is_blocked(text)


@pytest.mark.parametrize(
    "text",
    [
        "Clear foul, penalty and a red card",
        "Great shot, what an assist and a class finish",
        "Shoot! Pass! Tackle! Cross it!",
        "Scunthorpe United",
        "Arsenal, Goodison Park, Sussex, Penistone",
        "Eidur Gudjohnsen", "Gudmundsson", "Albert Gudmundsson scored",  # gud
        "Mahendra Singh Dhoni", "Dhonburi",  # dhon
        "Atalanta BC", "Atalanta BC vs AC Milan",  # bc is refused on its own
        "Dick Advocaat", "Imagine that", "Magic night", "Hogan",  # magi, hoga
        "Rashit",  # ends in a listed word
        "দারুণ গোল!", "বার্সা জিতবে, ইনশাআল্লাহ", "বাংলাদেশ",
        "গুদাম", "ধোনি", "হারামিন",  # longer words that contain a listed one
        "⚽🔥 3-1", "",
    ],
)  # fmt: skip
def test_football_words_and_longer_words_pass(text):
    assert not is_blocked(text)


def test_real_team_player_and_place_names_pass():
    names = set()
    for path in LEGENDS.glob("Q*.json"):
        legend = json.loads(path.read_text(encoding="utf-8"))
        names |= {legend["name"], legend["full_name"] or "", *(legend["nicknames"] or [])}
        names |= {team["name"] for team in (*legend["clubs"], *legend["national_teams"])}
    with open(DATA, encoding="utf-8") as file:
        for row in csv.DictReader(file):
            names |= {row["home_team"], row["away_team"], row["city"], row["tournament"]}
    assert len(names) > 1000 and "Atalanta BC" in names
    assert [n for n in names if is_blocked(n)] == []
