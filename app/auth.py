"""Single-owner authentication: argon2 password, optional TOTP, server-side sessions,
login rate limiting. Sessions live in memory, so a container restart logs you out."""
from __future__ import annotations

import hmac
import secrets
import time
from collections import defaultdict, deque
from dataclasses import dataclass

import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from .config import settings

COOKIE_NAME = "hd_session"
_ph = PasswordHasher()
# Used when the username is wrong, so both paths cost the same time.
_DUMMY_HASH = _ph.hash(secrets.token_urlsafe(16))

MAX_FAILURES = 5
WINDOW_SECONDS = 15 * 60
LOCK_SECONDS = 15 * 60


@dataclass
class Session:
    user: str
    expires: float


_sessions: dict[str, Session] = {}
_failures: dict[str, deque[float]] = defaultdict(deque)
_locked_until: dict[str, float] = {}


def _prune(now: float) -> None:
    for token in [t for t, s in _sessions.items() if s.expires < now]:
        _sessions.pop(token, None)


def is_locked(ip: str) -> int:
    """Seconds remaining on a lockout for this IP (0 = not locked)."""
    until = _locked_until.get(ip, 0)
    remaining = int(until - time.time())
    return remaining if remaining > 0 else 0


def _record_failure(ip: str) -> None:
    now = time.time()
    q = _failures[ip]
    q.append(now)
    while q and q[0] < now - WINDOW_SECONDS:
        q.popleft()
    if len(q) >= MAX_FAILURES:
        _locked_until[ip] = now + LOCK_SECONDS
        q.clear()


def check_credentials(username: str, password: str, otp: str, ip: str) -> bool:
    user_ok = hmac.compare_digest(username.encode(), settings.username.encode()) and bool(settings.username)
    target_hash = settings.password_hash if user_ok else _DUMMY_HASH
    try:
        pw_ok = _ph.verify(target_hash, password)
    except (VerificationError, InvalidHashError):
        pw_ok = False
    otp_ok = True
    if settings.totp_secret:
        otp_ok = pyotp.TOTP(settings.totp_secret).verify(otp.strip().replace(" ", ""), valid_window=1)
    ok = user_ok and pw_ok and otp_ok
    if ok:
        _failures.pop(ip, None)
    else:
        _record_failure(ip)
    return ok


def create_session(user: str) -> str:
    now = time.time()
    _prune(now)
    token = secrets.token_urlsafe(32)
    _sessions[token] = Session(user=user, expires=now + settings.session_hours * 3600)
    return token


def get_session(token: str | None) -> Session | None:
    if not token:
        return None
    sess = _sessions.get(token)
    if not sess:
        return None
    if sess.expires < time.time():
        _sessions.pop(token, None)
        return None
    return sess


def destroy_session(token: str | None) -> None:
    if token:
        _sessions.pop(token, None)


def hash_password(password: str) -> str:
    return _ph.hash(password)
