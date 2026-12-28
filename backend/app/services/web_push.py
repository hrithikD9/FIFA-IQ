"""Web Push as the standards ask: which addresses we send to, our keys, and the encrypted request (RFC 8030, 8188, 8291 and 8292).

The address of a device comes from its browser, so whoever is signed in can send us any text as an address. Only the push services of the
browsers are accepted, when it is saved and again before every request, and a redirect is never followed.

No address and no token may be logged or shown: whoever has them could send to the device. httpx logs every request with its address, so
those are left out here.
"""

from __future__ import annotations

import base64
import hmac
import json
import logging
import os
import time
from dataclasses import dataclass
from functools import lru_cache
from typing import Any

import httpx
import jwt
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

logger = logging.getLogger(__name__)

PRIVATE_KEY, SUBJECT = "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"  # made by scripts/make_push_keys.py
RECORD = 4096  # push services take at most this much
MOST = RECORD - 86 - 17  # what fits into it: the header, and the padding mark with the check value, need the rest
TOKEN_HOURS = 12  # a token may be valid for 24 at most

# A host itself, or with a dot in front everything below it. From the browsers' own documentation.
SERVICES = {
    "fcm.googleapis.com": "Google",  # Chrome, Edge on Android, Brave, Opera, Samsung Internet
    "jmt17.google.com": "Google",  # the same for Chrome Beta, Dev and Canary, and Chromium: push_messaging_constants.cc in its source
    ".push.apple.com": "Apple",
    ".push.services.mozilla.com": "Mozilla",
    ".notify.windows.com": "Microsoft",
}


class BadDevice(ValueError):
    """Not the address and keys of a device at one of the push services."""


class LeaveOut(logging.Filter):
    """No log line for a request to a push service, nor for looking every few seconds whether something waits."""

    def filter(self, record: logging.LogRecord) -> bool:
        url = next((a for a in record.args if isinstance(a, httpx.URL)), None) if isinstance(record.args, tuple) else None
        return url is None or not (_service(url.host) or url.path.endswith("/rpc/push_claim"))


logging.getLogger("httpx").addFilter(LeaveOut())


def _service(host: str) -> str | None:
    return next((name for end, name in SERVICES.items() if host == end or (end[0] == "." and host.endswith(end))), None)


def service(address: str) -> str:
    """Whose push service this is, by name. Raises BadDevice for every other address."""
    try:
        url = httpx.URL(address)
    except (httpx.InvalidURL, TypeError) as exc:
        raise BadDevice("not an address") from exc
    name = _service(url.host)
    plain = address.isascii() and address.isprintable() and not set(address) & set(" \\#")
    if not (name and plain and url.scheme == "https" and url.port is None and not url.userinfo and len(address) <= 2000):
        raise BadDevice("not the address of a push service")
    return name


def _bytes(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _text(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def check_keys(p256dh: str, auth: str) -> tuple[ec.EllipticCurvePublicKey, bytes]:
    try:
        key, secret = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), _bytes(p256dh)), _bytes(auth)
    except ValueError as exc:
        raise BadDevice("not the keys of a device") from exc
    if len(secret) != 16:
        raise BadDevice("not the keys of a device")
    return key, secret


# -- our keys -------------------------------------------------------------------------------------------------
@dataclass(frozen=True, repr=False)  # no repr: it must never end up in a log
class Keys:
    private: ec.EllipticCurvePrivateKey
    public: str  # as browsers want it
    subject: str


def new_private_key() -> str:
    return _text(ec.generate_private_key(ec.SECP256R1()).private_numbers().private_value.to_bytes(32, "big"))


def _point(key: ec.EllipticCurvePublicKey) -> bytes:
    return key.public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)


@lru_cache(maxsize=1)
def _read(private: str, subject: str) -> Keys | None:
    try:
        raw = _bytes(private)
        if len(raw) != 32 or not subject.startswith(("mailto:", "https://")):
            raise ValueError
        key = ec.derive_private_key(int.from_bytes(raw, "big"), ec.SECP256R1())
    except ValueError:
        logger.warning("%s or %s isn't right, so there are no notifications for devices. See DEPLOY.md.", PRIVATE_KEY, SUBJECT)
        return None
    return Keys(key, _text(_point(key.public_key())), subject)


def keys() -> Keys | None:
    """None without the two environment variables: then nothing is sent to devices, and everything else works."""
    private, subject = os.getenv(PRIVATE_KEY, "").strip(), os.getenv(SUBJECT, "").strip()
    return _read(private, subject) if private and subject else None


# -- one request ------------------------------------------------------------------------------------------------
def encrypt(message: bytes, p256dh: str, auth: str, sender: ec.EllipticCurvePrivateKey | None = None, salt: bytes | None = None) -> bytes:
    """For one device: only it can read this, not the push service. `sender` and `salt` are new each time; the tests give those of the standard."""
    theirs, secret = check_keys(p256dh, auth)
    sender, salt = sender or ec.generate_private_key(ec.SECP256R1()), salt or os.urandom(16)
    ours = _point(sender.public_key())

    def derive(ikm: bytes, salt: bytes, info: bytes, length: int) -> bytes:
        return HKDF(hashes.SHA256(), length, salt, info).derive(ikm)

    ikm = derive(sender.exchange(ec.ECDH(), theirs), secret, b"WebPush: info\0" + _point(theirs) + ours, 32)
    key, nonce = derive(ikm, salt, b"Content-Encoding: aes128gcm\0", 16), derive(ikm, salt, b"Content-Encoding: nonce\0", 12)
    header = salt + RECORD.to_bytes(4, "big") + bytes([len(ours)]) + ours
    return header + AESGCM(key).encrypt(nonce, message + b"\x02", None)


_tokens: dict[tuple[str, str], tuple[float, str]] = {}  # (our public key, push service): until when to use it, the token


def _token(ours: Keys, origin: str) -> str:
    until, token = _tokens.get((ours.public, origin), (0.0, ""))
    now = time.time()
    if now >= until:
        if len(_tokens) > 100:  # Microsoft has a host for each region
            _tokens.clear()
        token = jwt.encode({"aud": origin, "exp": int(now) + TOKEN_HOURS * 3600, "sub": ours.subject}, ours.private, algorithm="ES256")
        _tokens[ours.public, origin] = (now + TOKEN_HOURS * 1800, token)
    return token


def request(ours: Keys, device: dict[str, Any], message: dict[str, Any], ttl: int, urgent: bool, topic: str | None = None) -> dict[str, Any]:
    """The arguments of httpx's `post`. `device`: `endpoint`, `p256dh` and `auth`. `ttl`: for how many seconds the push service keeps it while the
    device is off. `topic`: a newer one with the same topic takes its place there."""
    service(device["endpoint"])
    raw = json.dumps(message, ensure_ascii=False, separators=(",", ":")).encode()
    if len(raw) > MOST:
        raise ValueError("the message is too long")
    url = httpx.URL(device["endpoint"])
    headers = {
        "Authorization": f"vapid t={_token(ours, f'https://{url.host}')}, k={ours.public}", "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream", "TTL": str(max(ttl, 1)),
    }  # fmt: skip
    if urgent:
        headers["Urgency"] = "high"  # not "normal" otherwise, which is the same as nothing: Apple has refused it
    if topic:
        # Not encrypted, so not in plain words: the push service would see which match it is about. It has no `auth` to find that out with.
        headers["Topic"] = _text(hmac.digest(device["auth"].encode(), topic.encode(), "sha256"))[:32]
    return {"url": url, "content": encrypt(raw, device["p256dh"], device["auth"]), "headers": headers}
