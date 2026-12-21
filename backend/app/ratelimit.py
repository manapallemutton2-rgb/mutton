"""Throttling — DB-backed fixed windows shared across workers.

1. **Client identity** — `client_key()` must return an address the *client*
   cannot choose. We prefer `x-real-ip`, which nginx overwrites on the
   way in, and only fall back to the right-most `x-forwarded-for` entry
   when no edge set it.

2. **Budgets** — fixed-window counters persisted in PostgreSQL
   (`rate_limits` table) so the limit means the same thing on every
   uvicorn worker. (The previous per-process in-memory windows made
   every budget multiplicatively weaker with `--workers 4`.) When the
   database row is unavailable — unit tests with a stubbed data layer,
   or a transient DB error — the in-memory sliding windows below are
   the fallback, so throttling degrades instead of disabling.
"""

from __future__ import annotations

import logging
import random
import time
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from typing import Callable

from fastapi import HTTPException, Request

from . import db

log = logging.getLogger("ratelimit")

# --------------------------------------------------------------- identity

# Set only by our nginx (`proxy_set_header X-Real-IP $remote_addr`), so it is
# the one forwarded address a client cannot influence.
_REAL_IP_HEADER = "x-real-ip"


def client_key(request: Request) -> str:
    """A throttling key the caller cannot rotate at will."""
    real_ip = (request.headers.get(_REAL_IP_HEADER) or "").strip()
    if real_ip:
        return real_ip[:64]

    # No trusted edge in front (local dev). Take the *right-most* x-forwarded-for
    # entry: proxies append, so the right-most was added by the closest trusted
    # hop, whereas the left-most is whatever the client sent.
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        entries = [e.strip() for e in forwarded.split(",") if e.strip()]
        if entries:
            return entries[-1][:64]

    if request.client and request.client.host:
        return request.client.host
    return "unknown"


# ------------------------------------------------------- in-memory fallback

class SlidingWindow:
    """At most ``limit`` hits per ``window`` seconds per key (fallback)."""

    __slots__ = ("limit", "window", "_hits", "max_keys")

    def __init__(self, limit: int, window: float, max_keys: int = 5000) -> None:
        self.limit = limit
        self.window = window
        self.max_keys = max_keys
        self._hits: OrderedDict[str, list[float]] = OrderedDict()

    def hit(self, key: str) -> float | None:
        """Record a hit. Returns ``None`` when allowed, else seconds to wait."""
        now = time.monotonic()
        bucket = self._hits.pop(key, None) or []
        cutoff = now - self.window
        start = 0
        while start < len(bucket) and bucket[start] <= cutoff:
            start += 1
        bucket = bucket[start:]

        if len(bucket) >= self.limit:
            self._hits[key] = bucket
            return max(0.0, bucket[0] + self.window - now)

        bucket.append(now)
        self._hits[key] = bucket
        if len(self._hits) > self.max_keys:
            for stale in list(self._hits)[: max(1, self.max_keys // 4)]:
                self._hits.pop(stale, None)
        return None


_windows: dict[str, SlidingWindow] = {}


def _window(name: str, limit: int, window: float) -> SlidingWindow:
    existing = _windows.get(name)
    if existing is None or existing.limit != limit or existing.window != window:
        existing = SlidingWindow(limit, window)
        _windows[name] = existing
    return existing


def _memory_allow(name: str, key: str, limit: int, window: float) -> float | None:
    return _window(name, limit, window).hit(key)


# ------------------------------------------------------------- DB counters

_UPSERT_SQL = """
INSERT INTO rate_limits AS r (bucket, key, window_start, cnt)
VALUES ($1, $2, now(), 1)
ON CONFLICT (bucket, key) DO UPDATE SET
  window_start = CASE WHEN r.window_start <= now() - $3 * interval '1 second'
                      THEN now() ELSE r.window_start END,
  cnt = CASE WHEN r.window_start <= now() - $3 * interval '1 second'
             THEN 1 ELSE r.cnt + 1 END
RETURNING cnt, window_start
"""

_db_warned = False


async def _db_hit(bucket: str, key: str, window: float) -> dict | None:
    """Atomic fixed-window increment. None => caller uses memory fallback."""
    global _db_warned
    try:
        row = await db.fetchrow(_UPSERT_SQL, bucket, key, float(window))
    except Exception:
        if not _db_warned:
            _db_warned = True
            log.warning("rate_limits unavailable; falling back to in-memory windows")
        return None
    # Opportunistic sweep so expired rows cannot grow the table forever
    # (one row per bucket+key ever seen). ~1 in 200 hits pays for it.
    if random.random() < 0.005:
        try:
            await db.execute(
                "DELETE FROM rate_limits WHERE window_start < now() - interval '2 days'"
            )
        except Exception:  # noqa: BLE001 - cleanup must never break throttling
            pass
    return row


async def allow(name: str, key: str, limit: int, window: float) -> float | None:
    """Record a hit under ``name``. ``None`` = allowed, else retry-after seconds."""
    row = await _db_hit(name, key, window)
    if row is None:
        return _memory_allow(name, key, limit, window)
    if int(row["cnt"]) <= limit:
        return None
    start = row["window_start"]
    if isinstance(start, datetime):
        retry = (start + timedelta(seconds=window) - datetime.now(timezone.utc)).total_seconds()
        return max(0.0, retry)
    return float(window)


async def enforce(
    name: str,
    key: str,
    limit: int,
    window: float,
    message: str = "Too many requests. Please wait a moment and try again.",
) -> None:
    """Record a hit and raise 429 when the budget is spent."""
    retry = await allow(name, key, limit, window)
    if retry is not None:
        raise HTTPException(
            status_code=429,
            detail=message,
            headers={"Retry-After": str(int(retry) + 1)},
        )


def ip_limit(
    name: str,
    limit: int,
    window: float,
    message: str = "Too many requests. Please wait a moment and try again.",
) -> Callable[..., object]:
    """FastAPI dependency factory: budget keyed on the client address."""

    async def dependency(request: Request) -> None:
        await enforce(name, client_key(request), limit, window, message)

    dependency.__name__ = f"rate_limit_{name}"
    return dependency


async def reset_all() -> None:
    """Test helper: drop every recorded hit (DB + memory)."""
    _windows.clear()
    _failures.clear()
    try:
        await db.execute("DELETE FROM rate_limits")
    except Exception:
        pass


# ------------------------------------------------- admin login failures

WINDOW_SECONDS = 600.0  # 10 minutes
MAX_FAILURES = 20
MAX_TRACKED_KEYS = 5000
FAIL_BUCKET = "admin-login-fail"

# key -> failure timestamps (monotonic, ascending) — fallback only
_failures: dict[str, list[float]] = {}


def _prune(bucket: list[float], now: float) -> list[float]:
    cutoff = now - WINDOW_SECONDS
    start = 0
    while start < len(bucket) and bucket[start] <= cutoff:
        start += 1
    return bucket[start:]


def _evict(now: float) -> None:
    cutoff = now - WINDOW_SECONDS
    for key in [k for k, v in _failures.items() if not v or v[-1] <= cutoff]:
        del _failures[key]
    if len(_failures) < MAX_TRACKED_KEYS:
        return
    for key, _ in sorted(_failures.items(), key=lambda kv: kv[1][-1])[: len(_failures) // 4]:
        del _failures[key]


def _memory_retry_after(key: str) -> float | None:
    now = time.monotonic()
    bucket = _failures.get(key)
    if not bucket:
        return None
    bucket = _prune(bucket, now)
    if not bucket:
        _failures.pop(key, None)
        return None
    _failures[key] = bucket
    if len(bucket) < MAX_FAILURES:
        return None
    return max(0.0, bucket[0] + WINDOW_SECONDS - now)


async def retry_after(key: str) -> float | None:
    """Seconds until the key may try again, or None when it is not blocked."""
    try:
        row = await db.fetchrow(
            "SELECT cnt, window_start FROM rate_limits WHERE bucket = $1 AND key = $2",
            FAIL_BUCKET,
            key,
        )
    except Exception:
        row = None
    if row is None:
        return _memory_retry_after(key)
    start = row["window_start"]
    if isinstance(start, datetime):
        end = start + timedelta(seconds=WINDOW_SECONDS)
        if datetime.now(timezone.utc) >= end:
            return None
        if int(row["cnt"]) < MAX_FAILURES:
            return None
        return max(0.0, (end - datetime.now(timezone.utc)).total_seconds())
    return _memory_retry_after(key)


async def record_failure(key: str) -> None:
    row = await _db_hit(FAIL_BUCKET, key, WINDOW_SECONDS)
    if row is not None:
        return
    now = time.monotonic()
    bucket = _prune(_failures.get(key, []), now)
    bucket.append(now)
    if key not in _failures and len(_failures) >= MAX_TRACKED_KEYS:
        _evict(now)
    _failures[key] = bucket


async def reset(key: str) -> None:
    _failures.pop(key, None)
    try:
        await db.execute(
            "DELETE FROM rate_limits WHERE bucket = $1 AND key = $2",
            FAIL_BUCKET,
            key,
        )
    except Exception:
        pass
