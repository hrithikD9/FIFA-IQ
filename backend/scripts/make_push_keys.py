"""Makes the keys for notifications on phones and computers (Web Push). It only prints them: fill them in on Render, see DEPLOY.md.

    cd backend && venv/bin/python -m scripts.make_push_keys

Run it once. With other keys, every device has to be turned on again: it happens by itself when the person next opens the site.
"""

import sys

from app.services.web_push import PRIVATE_KEY, SUBJECT, new_private_key

SITE = "https://fifa-iq.vercel.app"  # whom the push services can turn to: the site, or "mailto:" and an address

if __name__ == "__main__":
    print(f"\n{PRIVATE_KEY}={new_private_key()}\n{SUBJECT}={SITE}\n")
    print("Fill these in on Render, under Environment. Keep the first one secret: don't send it to anyone or save it in the project.", file=sys.stderr)
