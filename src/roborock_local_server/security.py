"""Admin password and session helpers."""

from __future__ import annotations

from dataclasses import dataclass
import asyncio
import base64
import hashlib
import hmac
import json
import secrets
import time


def _urlsafe_b64encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _urlsafe_b64decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode((data + padding).encode("ascii"))


def hash_password(password: str, *, iterations: int = 600_000) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return (
        f"pbkdf2_sha256${iterations}$"
        f"{_urlsafe_b64encode(salt)}$"
        f"{_urlsafe_b64encode(digest)}"
    )


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, raw_iterations, raw_salt, raw_digest = stored_hash.split("$", 3)
    except ValueError:
        return False
    if scheme != "pbkdf2_sha256":
        return False
    try:
        iterations = int(raw_iterations)
        salt = _urlsafe_b64decode(raw_salt)
        expected = _urlsafe_b64decode(raw_digest)
    except Exception:
        return False
    actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return hmac.compare_digest(actual, expected)


class LoginThrottle:
    """Makes guessing slow: from the fifth wrong try in a row, each one is followed by a wait of 1, 2, 4... up to 60 seconds.

    It counts for the login as a whole and not per address, because Docker Desktop shows every visitor under one address.
    """

    def __init__(self, free_tries: int = 5, longest_wait: float = 60.0) -> None:
        self._free_tries, self._longest_wait = free_tries, longest_wait
        self._wrong_tries, self._open_again_at = 0, 0.0
        self._lock = asyncio.Lock()  # one check at a time, or many at once would all slip in before the wait

    async def check(self, secret: str, stored_hash: str) -> bool | None:
        """Whether the secret is right, or None when it wasn't looked at because of the wait."""
        async with self._lock:
            if time.monotonic() < self._open_again_at:
                return None
            # The check is slow on purpose, so it runs beside the server instead of holding it up.
            if await asyncio.to_thread(verify_password, secret, stored_hash):
                self._wrong_tries = 0
                return True
            self._wrong_tries += 1
            if self._wrong_tries >= self._free_tries:
                wait = 2.0 ** min(self._wrong_tries - self._free_tries, 10)
                self._open_again_at = time.monotonic() + min(wait, self._longest_wait)
            return False


@dataclass(frozen=True)
class SessionClaims:
    issued_at: int
    expires_at: int


class AdminSessionManager:
    """Stateless HMAC-signed admin session tokens."""

    def __init__(self, *, secret: str, ttl_seconds: int, cookie_name: str = "rrls_admin") -> None:
        self._secret = secret.encode("utf-8")
        self.ttl_seconds = ttl_seconds
        self.cookie_name = cookie_name

    def issue(self) -> str:
        now = int(time.time())
        payload = {
            "iat": now,
            "exp": now + self.ttl_seconds,
            "nonce": secrets.token_urlsafe(16),
        }
        raw_payload = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
        signature = hmac.new(self._secret, raw_payload, hashlib.sha256).digest()
        return f"{_urlsafe_b64encode(raw_payload)}.{_urlsafe_b64encode(signature)}"

    def verify(self, token: str | None) -> SessionClaims | None:
        if not token or "." not in token:
            return None
        raw_payload, raw_sig = token.split(".", 1)
        try:
            payload_bytes = _urlsafe_b64decode(raw_payload)
            signature = _urlsafe_b64decode(raw_sig)
        except Exception:
            return None
        expected = hmac.new(self._secret, payload_bytes, hashlib.sha256).digest()
        if not hmac.compare_digest(signature, expected):
            return None
        try:
            payload = json.loads(payload_bytes.decode("utf-8"))
        except Exception:
            return None
        issued_at = int(payload.get("iat"))
        expires_at = int(payload.get("exp"))
        now = int(time.time())
        if expires_at <= now or issued_at > now:
            return None
        return SessionClaims(issued_at=issued_at, expires_at=expires_at)

