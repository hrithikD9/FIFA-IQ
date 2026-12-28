"""In-memory stand-ins for the functions in supabase_push.sql, push services that answer as they are told, and a browser that can read what it gets.
The real functions have their own test: tests/sql/test_push.sql."""

from __future__ import annotations

import base64
import json
from collections import deque
from datetime import datetime, timedelta, timezone

import httpx
import jwt
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.services import web_push

URGENT = ("goal", "countdown")


def _value(tables, key):
    return next((r["value"] for r in tables.get("notifier_state", []) if r["key"] == key), None)


def add_sql(db):
    def add(tables, p):
        rows = tables.setdefault("push_devices", [])
        rows[:] = [d for d in rows if d["endpoint"] != p["address"] or d["user_id"] == p["viewer"]]
        new = {"user_id": p["viewer"], "endpoint": p["address"], "p256dh": p["key"], "auth": p["secret"], "device": p["kind"]}
        old = next((d for d in rows if d["endpoint"] == p["address"]), None)
        if old:
            old.update(new)
            return old["id"]
        rows.append({"id": next(db.ids), "created_at": "2026-12-28T10:00:00+00:00", "last_ok_at": None, **new})
        mine = [d for d in rows if d["user_id"] == p["viewer"]]
        for d in mine[: max(0, len(mine) - 10)]:
            rows.remove(d)
        return rows[-1]["id"]

    def claim(tables, p):
        """Everything unread that wasn't given out before."""
        given, out = tables.setdefault("push_given", []), []
        if (_value(tables, "push") or {}).get("on") is False:
            return []
        for q in tables.pop("push_messages", []) if p["most"] else []:
            out.append({"id": next(db.ids), "notification_id": None, "kind": "community_talking", "title": None, "body": None, "link": None, "image": None, "urgent": False, "created_at": now(), **q})
        for n in tables.get("notifications", []):
            devices = [d for d in tables.get("push_devices", []) if d["user_id"] == n["user_id"]]
            if len(out) >= p["most"] or n["id"] in given or n.get("read_at") or n.get("dismissed_at") or not devices:
                continue
            given.append(n["id"])
            urgent = n["kind"] in URGENT or n.get("dedupe_key", "").startswith("live:")
            out.append({"notification_id": n["id"], "urgent": urgent, **{k: n.get(k) for k in ("id", "user_id", "kind", "title", "body", "link", "image", "data", "created_at")}})
        for row in out:
            row["devices"] = [{k: d[k] for k in ("id", "endpoint", "p256dh", "auth")} for d in tables["push_devices"] if d["user_id"] == row["user_id"]]
        return out

    def report(tables, p):
        tables.setdefault("reports", []).append(p)
        for d in tables.get("push_devices", []):
            if d["id"] in p["good"]:
                d["last_ok_at"] = now()
        tables["push_devices"] = [d for d in tables.get("push_devices", []) if d["id"] not in p["gone"]]

    def numbers(tables, p):
        devices, reports = tables.get("push_devices", []), tables.get("reports", [])
        problem = next((r["problem"] for r in reversed(reports) if r["problem"]), None)
        return [{"people": len({d["user_id"] for d in devices}), "devices": len(devices), "sent": sum(len(r["good"]) for r in reports),
                 "failed": sum(r["failures"] for r in reports), "problem": problem, "problem_at": now() if problem else None}]  # fmt: skip

    db.functions |= {"push_device_add": add, "push_claim": claim, "push_report": report, "push_numbers": numbers}
    return db


def now(seconds_ago: float = 0) -> str:
    return (datetime.now(timezone.utc) - timedelta(seconds=seconds_ago)).isoformat()


def b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


class Browser:
    """One device: its address and keys, and it can open what is sent to it."""

    def __init__(self, name: str, host: str = "fcm.googleapis.com") -> None:
        self.key, self.auth = ec.generate_private_key(ec.SECP256R1()), name.encode().ljust(16, b"-")[:16]
        self.endpoint = f"https://{host}/fcm/send/{name}"

    @property
    def keys(self) -> dict[str, str]:
        return {"p256dh": b64(web_push._point(self.key.public_key())), "auth": b64(self.auth)}

    def open(self, body: bytes) -> dict:
        salt, size, length = body[:16], int.from_bytes(body[16:20], "big"), body[20]
        theirs, sealed = body[21 : 21 + length], body[21 + length :]
        assert len(sealed) <= size
        shared = self.key.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), theirs))

        def derive(ikm, salt, info, length):
            return HKDF(hashes.SHA256(), length, salt, info).derive(ikm)

        ikm = derive(shared, self.auth, b"WebPush: info\0" + web_push._point(self.key.public_key()) + theirs, 32)
        key, nonce = derive(ikm, salt, b"Content-Encoding: aes128gcm\0", 16), derive(ikm, salt, b"Content-Encoding: nonce\0", 12)
        plain = AESGCM(key).decrypt(nonce, sealed, None)
        assert plain[-1:] == b"\x02"
        return json.loads(plain[:-1])


class PushServices:
    """`answers`: by the last part of the address, what to answer each time; the last one stays. A number, a response, an error, or a function."""

    def __init__(self) -> None:
        self.browsers: dict[str, Browser] = {}
        self.answers: dict[str, deque] = {}
        self.requests: list[httpx.Request] = []
        self.shown: list[tuple[str, dict]] = []  # what arrived: (device, message)

    def browser(self, name: str, host: str = "fcm.googleapis.com", *answers) -> Browser:
        self.browsers[name] = Browser(name, host)
        self.answers[name] = deque(answers or [201])
        return self.browsers[name]

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        name = request.url.path.rsplit("/", 1)[-1]
        waiting = self.answers[name]
        answer = waiting.popleft() if len(waiting) > 1 else waiting[0]
        if callable(answer):
            answer = await answer()
        if isinstance(answer, Exception):
            raise answer
        answer = httpx.Response(answer) if isinstance(answer, int) else answer
        if answer.status_code < 300:
            token, key = request.headers["Authorization"].removeprefix("vapid t=").split(", k=")
            public = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), web_push._bytes(key))
            jwt.decode(token, public, algorithms=["ES256"], audience=f"https://{request.url.host}")
            self.shown.append((name, self.browsers[name].open(request.content)))
        return answer

    def told(self, name: str) -> list[str]:
        return [message["title"] for device, message in self.shown if device == name]
