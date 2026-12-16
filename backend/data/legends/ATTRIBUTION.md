# Legends data: sources and licences

The files `<QID>.json` in this folder are made by `backend/scripts/legends_import.py`
from three Wikimedia projects. Each file keeps what it needs to credit them.

## Wikidata: CC0

Facts (names, birth and death, height, positions, clubs and years, national teams,
individual awards) come from Wikidata, which is in the public domain
([CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)). No credit is required;
we still link each item: the `sources` entry labelled `Wikidata` (for example
`https://www.wikidata.org/wiki/Q615`), and `awards[].source`.

## Wikipedia text: CC BY-SA 4.0

The short biographies are the opening summary of the player's English (and, where it
exists, Bengali) Wikipedia article, licensed
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Each one is stored with
its article link:

- `bio.en.text`, `bio.en.url`, `bio.en.licence` (and the same under `bio.bn`);
- `sources[]` entry labelled `Wikipedia`;
- `honours_url`, `comebacks[].source` and, for Messi, `honours[].source` link the
  Wikipedia pages those facts were checked against.

Wherever the app shows this text it says "From Wikipedia (CC BY-SA)" and links the article.

## Photos: one licence per file

Portraits and photos come from Wikimedia Commons, and only files under CC0, CC BY,
CC BY-SA or public domain are kept; anything else, or anything unclear, is skipped.
The images are not stored here, only links to them. Each one carries its own credit:

| Field | What it holds |
|---|---|
| `portrait.author`, `photos[].author` | The author, as given on Commons |
| `portrait.licence`, `photos[].licence` | The licence, for example `CC BY-SA 4.0` |
| `portrait.licence_url`, `photos[].licence_url` | The licence text |
| `portrait.source`, `photos[].source` | The file's Commons page, with full details |
| `portrait.restrictions`, `photos[].restrictions` | Commons notices such as `personality` (personality rights) |

The app shows the author and licence with every photo, linked to the source page.

## Team honours

Only Messi has a team honours list: written by hand from the Honours section of his
Wikipedia article, one source link per item, each marked `"curated": true`. Other
players show their individual awards from Wikidata and a link to their article's
Honours section.
