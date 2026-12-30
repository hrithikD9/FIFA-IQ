"""Sends one email through Brevo's HTTP API (the host blocks SMTP). https://developers.brevo.com/reference/sendtransacemail"""

from __future__ import annotations

import logging
import os
import re
from dataclasses import dataclass
from typing import Any

import httpx

from app.core import outbound

logger = logging.getLogger(__name__)

URL = "https://api.brevo.com/v3/smtp/email"
SENDER = {"name": "FIFA-IQ", "email": "footballiq.neub@gmail.com"}
TIMEOUT = httpx.Timeout(20, connect=10)
A_DAY, A_MOMENT = 20 * 3600, 600  # how long to wait after Brevo has refused, and if it can't be reached
_IP = re.compile(r"\bip\b", re.IGNORECASE)
_ADDRESS = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b|\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f:]*", re.IGNORECASE)


@dataclass
class Answer:
    """`result`: "sent", "failed" (this email is wrong), "unknown" (nobody knows whether it was taken) or "refused" (it surely wasn't, and more
    mustn't be sent for `wait` seconds). `problem`: in plain words. Never Brevo's own text, which can have the reader's address in it."""

    result: str
    problem: str | None = None
    wait: int = 0


def key() -> str | None:
    return (os.getenv("BREVO_API_KEY") or "").strip() or None


def _refused(status: int, said: str) -> Answer:
    if status == 401 and _IP.search(said):
        address = _ADDRESS.search(said)
        whose = f"IP address ({address[0]})" if address else "IP address"
        return Answer("refused", f"Brevo blocks this server’s {whose}. Allow it in Brevo under Security, Authorized IPs, then send yourself a test.", A_DAY)
    text = {
        401: "Brevo doesn’t accept the key. Check BREVO_API_KEY on Render, then send yourself a test.",
        402: "Brevo sends nothing at the moment: the account has no emails left today, or it isn’t activated yet.",
        403: "Brevo doesn’t allow this account to send. Look at the account in Brevo, then send yourself a test.",
        429: "Brevo says that too many emails were sent.",
    }.get(status, f"Brevo gave an answer that we don’t know ({status}).")
    return Answer("refused", text, A_DAY)


class Brevo:
    def __init__(self, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._transport, self._client = transport, None
        self.own_headers = True  # until Brevo refuses them

    async def send(self, address: str, subject: str, html: str, text: str, headers: dict[str, str]) -> Answer:
        """Never raises, and never sends the same email again."""
        token = key()
        if token is None:
            return Answer("refused", "BREVO_API_KEY isn’t set.", A_DAY)
        body: dict[str, Any] = {"sender": SENDER, "to": [{"email": address}], "subject": subject, "htmlContent": html, "textContent": text}
        if headers and self.own_headers:
            body["headers"] = headers
        if self._client is None:
            self._client = httpx.AsyncClient(transport=self._transport, timeout=TIMEOUT, follow_redirects=False, trust_env=False, event_hooks=outbound.async_hooks("Brevo"))
        try:
            answer = await self._client.post(URL, json=body, headers={"api-key": token, "accept": "application/json"})
        except (httpx.ConnectError, httpx.ConnectTimeout):
            return Answer("refused", "Brevo couldn’t be reached.", A_MOMENT)
        except Exception as exc:  # it may have been taken
            logger.warning("Brevo: no answer (%s)", type(exc).__name__)
            return Answer("unknown", "Brevo didn’t answer in time.")
        status = answer.status_code
        if status in (200, 201, 202):
            return Answer("sent")
        logger.warning("Brevo: %d", status)
        if status >= 500:
            return Answer("unknown", f"Brevo had a problem ({status}).")
        if status != 400:
            return _refused(status, answer.text)
        if "headers" in body and "header" in answer.text.lower():
            self.own_headers = False  # its documentation doesn't say whether it takes List-Unsubscribe. It took nothing, so without them
            return await self.send(address, subject, html, text, {})
        return Answer("failed", "Brevo refused an email (400).")

    async def close(self) -> None:
        if self._client:
            await self._client.aclose()
            self._client = None
