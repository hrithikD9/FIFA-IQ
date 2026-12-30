"""Draws one picture of club_art.py as PNG, in a process of its own: python -m app.services.draw_picture goal "#A50044" "#004D98" striped

The library that turns SVG into PNG holds up everything in its process until it is done, about 10 seconds with Render's 0.1 CPU, so it must not run
inside the server. As a process with the lowest priority the server goes first."""

from __future__ import annotations

import os
import sys

from app.services import club_art


def main() -> None:
    os.nice(19)
    import resvg_py  # after nice(): from here on it takes its time

    picture, primary, secondary, shirt = sys.argv[1:]
    text = club_art.svg(picture, primary, secondary, shirt == "striped")
    sys.stdout.buffer.write(bytes(resvg_py.svg_to_bytes(svg_string=text, skip_system_fonts=True)))


if __name__ == "__main__":
    main()
