"""Customer session tokens.

The old app stored name/phone straight in localStorage with no server
involved, so anybody could read anybody's order history by editing a key.
Login now goes through the backend, which signs a token bound to the phone
number; `/api/orders/history` refuses any other phone.

**Known limitation (documented deliberately):** login still accepts any phone
number without proving ownership of it — there is no OTP, because the shop has
no transactional SMS/WhatsApp provider (AiSensy is campaign-based). Until one
is added, possession of a phone number is the authentication factor.

What this module *does* do is make harvesting impractical:

  * a hard per-IP budget on login attempts, so one host cannot mint tokens for
    thousands of numbers;
  * a per-phone budget, so a single number cannot be re-issued endlessly;
  * a bounded distinct-phone budget per IP per day, which is what actually
    caps enumeration volume.

The complete fix is an OTP sent to the phone — see `verify_otp` notes in the
README.
"""

from __future__ import annotations

import logging
import re

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from .. import db, ratelimit
from ..auth import (
    CUSTOMER,
    CUSTOMER_TTL_SECONDS,
    clear_token_cookie,
    issue_token,
    set_token_cookie,
)
from ..ratelimit import client_key

log = logging.getLogger("auth")

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Indian mobile numbers: 10 digits starting 6-9, optionally with +91/0 prefix.
PHONE_RE = re.compile(r"^(?:\+?91|0)?([6-9]\d{9})$")

# Login attempts: 10 per 5 minutes per IP (≈2,880/day ceiling — nowhere near
# enough to sweep a 4-billion-number space, but plenty for real shoppers).
LOGIN_IP_LIMIT, LOGIN_IP_WINDOW = 10, 300.0
# The same number may only be re-issued 5 times per hour per process.
LOGIN_PHONE_LIMIT, LOGIN_PHONE_WINDOW = 5, 3600.0
# Distinct numbers one address may obtain tokens for in a rolling day.
DISTINCT_PHONES_PER_IP = 10
DISTINCT_WINDOW = 24 * 3600.0

# ip -> phone numbers seen in the window (bounded by the per-IP cap above)
_seen_phones: dict[str, dict[str, float]] = {}


def normalize_phone(raw: object) -> str | None:
    if not isinstance(raw, str):
        return None
    match = PHONE_RE.match(raw.strip().replace(" ", "").replace("-", ""))
    return match.group(1) if match else None


def _distinct_phone_budget_memory(ip: str, phone: str) -> float | None:
    """In-memory fallback (stubbed DB in tests / DB outage)."""
    import time

    now = time.monotonic()
    seen = {p: t for p, t in _seen_phones.get(ip, {}).items() if now - t < DISTINCT_WINDOW}
    if phone in seen or len(seen) < DISTINCT_PHONES_PER_IP:
        seen[phone] = now
        _seen_phones[ip] = seen
        if len(_seen_phones) > 5000:
            for stale in sorted(_seen_phones, key=lambda k: max(_seen_phones[k].values()))[:1000]:
                _seen_phones.pop(stale, None)
        return None
    oldest = min(seen.values())
    return max(0.0, oldest + DISTINCT_WINDOW - now)


async def _distinct_phone_budget(ip: str, phone: str) -> float | None:
    """Seconds to wait, or None when this IP may still mint for `phone`.

    DB-backed (login_phones) so the budget is shared across workers;
    falls back to the in-memory tracker when the row is unavailable.
    """
    from datetime import datetime, timedelta, timezone

    try:
        row = await db.fetchrow(
            """
            SELECT COUNT(*) AS cnt, MIN(seen_at) AS oldest,
                   EXISTS(SELECT 1 FROM login_phones WHERE ip = $1 AND phone = $2) AS known
              FROM login_phones
             WHERE ip = $1 AND seen_at > now() - interval '24 hours'
            """,
            ip,
            phone,
        )
    except Exception:
        row = None
    if row is None:
        return _distinct_phone_budget_memory(ip, phone)
    if row["known"]:
        await db.execute(
            "UPDATE login_phones SET seen_at = now() WHERE ip = $1 AND phone = $2",
            ip,
            phone,
        )
        return None
    if int(row["cnt"]) >= DISTINCT_PHONES_PER_IP:
        oldest = row["oldest"]
        if isinstance(oldest, datetime):
            retry = (oldest + timedelta(seconds=DISTINCT_WINDOW) - datetime.now(timezone.utc)).total_seconds()
            return max(0.0, retry)
        return _distinct_phone_budget_memory(ip, phone)
    await db.execute(
        "INSERT INTO login_phones (ip, phone) VALUES ($1, $2) "
        "ON CONFLICT (ip, phone) DO UPDATE SET seen_at = now()",
        ip,
        phone,
    )
    return None


@router.post("/login")
async def customer_login(payload: dict, request: Request) -> dict:
    name = payload.get("name")
    phone = normalize_phone(payload.get("phone"))

    if not isinstance(name, str) or not name.strip():
        raise RuntimeError("Please enter your name")
    if not phone:
        raise RuntimeError("Please enter a valid 10-digit mobile number")

    ip = client_key(request)
    await ratelimit.enforce(
        "auth-login-ip",
        ip,
        LOGIN_IP_LIMIT,
        LOGIN_IP_WINDOW,
        "Too many login attempts. Please wait a few minutes and try again.",
    )
    await ratelimit.enforce(
        "auth-login-phone",
        phone,
        LOGIN_PHONE_LIMIT,
        LOGIN_PHONE_WINDOW,
        "Too many attempts for this number. Please wait and try again.",
    )
    retry = await _distinct_phone_budget(ip, phone)
    if retry is not None:
        raise RuntimeError(
            "Too many different numbers from this device. Please try again later."
        )

    # Community picked at login (list pick or typed "Others" name).
    # Optional at the API level for older clients; the login form
    # requires it. Stored so the admin Customers tab can show it and
    # checkout can pre-fill from it.
    community_raw = payload.get("community_name")
    community = (
        community_raw.strip()[:120]
        if isinstance(community_raw, str) and community_raw.strip()
        else None
    )

    # Record the login for the admin Customers tab (people who signed in
    # but never ordered, with name + mobile). Analytics only: a failure
    # here must never block a sign-in, so it is logged and swallowed.
    try:
        await db.execute(
            """
            INSERT INTO customer_logins (phone, name, community_name, first_seen, last_seen)
            VALUES ($1, $2, $3, now(), now())
            ON CONFLICT (phone) DO UPDATE
               SET name = EXCLUDED.name, last_seen = now(),
                   community_name = COALESCE(
                       NULLIF(EXCLUDED.community_name, ''),
                       customer_logins.community_name
                   )
            """,
            phone,
            name.strip()[:80],
            community,
        )
    except Exception:
        log.exception("recording customer login failed")

    token = issue_token(CUSTOMER, phone, CUSTOMER_TTL_SECONDS)
    resp = JSONResponse(
        {
            "token": token,
            "phone": phone,
            "name": name.strip()[:80],
            "community_name": community,
        }
    )
    set_token_cookie(resp, request, token, CUSTOMER_TTL_SECONDS)
    return resp


@router.post("/logout")
async def customer_logout() -> JSONResponse:
    resp = JSONResponse({"ok": True})
    clear_token_cookie(resp)
    return resp
