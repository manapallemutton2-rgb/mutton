"""Sliding-window throttling.

Two separate concerns live here:

1. **Client identity** — `client_key()` must return an address the *client*
   cannot choose. The old version read the left-most `x-forwarded-for` entry,
   which any caller can set to whatever it likes, so a distributed password
   guesser reset the admin login budget on every request. We now prefer
   `x-real-ip`, which nginx overwrites on the way in and the browser cannot
   forge past it, and only fall back to `x-forwarded-for` when no edge set it.

2. **Budgets** — a generic sliding window used by the endpoints that are cheap
   to call and expensive for us to serve (checkout, Razorpay, WhatsApp, login).

Everything is process-local and in-memory on purpose: it needs no Redis, and
each uvicorn worker keeping its own counters only ever makes a limit *stricter*
for a single worker, never weaker for the fleet as a whole. `MAX_TRACKED_KEYS`
bounds the memory a spoofing client can consume.
"""

from __future__ import annotations

import time
from collections import OrderedDict
from typing import Callable

from fastapi import HTTPException, Request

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


# ------------------------------------------------------- generic budgets


class SlidingWindow:
    """At most ``limit`` hits per ``window`` seconds per key."""

    __slots__ = ("limit", "window", "_hits", "max_keys")

    def __init__(self, limit: int, window: float, max_keys: int = 5000) -> None:
        self.limit = limit
        self.window = window
        self.max_keys = max_keys
        # insertion order == least recently used, so eviction stays O(1)-ish
        self._hits: OrderedDict[str, list[float]] = OrderedDict()

    def hit(self, key: str) -> float | None:
        """Record a hit. Returns ``None`` when allowed, else seconds to wait."""
        now = time.monotonic()
        bucket = self._hits.pop(key, None) or []
        cutoff = now - self.window
        # buckets are appended in time order, so trim from the front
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
            # Drop the least recently touched quarter rather than growing forever.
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


def allow(name: str, key: str, limit: int, window: float) -> float | None:
    """Record a hit under ``name``. ``None`` = allowed, else retry-after seconds."""
    return _window(name, limit, window).hit(key)


def enforce(
    name: str,
    key: str,
    limit: int,
    window: float,
    message: str = "Too many requests. Please wait a moment and try again.",
) -> None:
    """Record a hit and raise 429 when the budget is spent."""
    retry = allow(name, key, limit, window)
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
) -> Callable[..., None]:
    """FastAPI dependency factory: budget keyed on the client address."""

    def dependency(request: Request) -> None:
        enforce(name, client_key(request), limit, window, message)

    dependency.__name__ = f"rate_limit_{name}"
    return dependency


def reset_all() -> None:
    """Test helper: drop every recorded hit."""
    _windows.clear()
    _failures.clear()


# ------------------------------------------------- admin login failures

WINDOW_SECONDS = 600.0  # 10 minutes
MAX_FAILURES = 20
MAX_TRACKED_KEYS = 5000

# key -> failure timestamps (monotonic, ascending)
_failures: dict[str, list[float]] = {}


def _prune(bucket: list[float], now: float) -> list[float]:
    cutoff = now - WINDOW_SECONDS
    start = 0
    while start < len(bucket) and bucket[start] <= cutoff:
        start += 1
    return bucket[start:]


def _evict(now: float) -> None:
    """Keep the tracked-key map bounded (spoofed clients must not grow it)."""
    cutoff = now - WINDOW_SECONDS
    for key in [k for k, v in _failures.items() if not v or v[-1] <= cutoff]:
        del _failures[key]
    if len(_failures) < MAX_TRACKED_KEYS:
        return
    for key, _ in sorted(_failures.items(), key=lambda kv: kv[1][-1])[: len(_failures) // 4]:
        del _failures[key]


def retry_after(key: str) -> float | None:
    """Seconds until the key may try again, or None when it is not blocked."""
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


def record_failure(key: str) -> None:
    now = time.monotonic()
    bucket = _prune(_failures.get(key, []), now)
    bucket.append(now)
    if key not in _failures and len(_failures) >= MAX_TRACKED_KEYS:
        _evict(now)
    _failures[key] = bucket


def reset(key: str) -> None:
    _failures.pop(key, None)
