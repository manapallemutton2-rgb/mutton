"""Customer session tokens.

The old app stored name/phone straight in localStorage with no server
involved, so anybody could read anybody's order history by editing a key.
Login now goes through the backend, which signs a token bound to the phone
number; `/api/orders/history` refuses any other phone.

**OTP (optional, env-gated):** with ``OTP_LOGIN_ENABLED=1`` the first
login call sends a 6-digit code to the phone via AiSensy WhatsApp
(``AISENSY_OTP_CAMPAIGN_NAME``, falling back to the order campaign) and
returns ``{otp_required: true}`` with NO token; the client resubmits
with ``otp_code`` to receive the token. Challenges are stored hashed
(HMAC with the session secret), expire in 10 minutes and die after 5
wrong attempts. The flag defaults OFF because it depends on an
approved AiSensy OTP template actually delivering — enable it only
after a successful test send to your own number. With it off, login
accepts any phone (possession-of-number model), bounded by:

  * a hard per-IP budget on login attempts, so one host cannot mint tokens for
    thousands of numbers;
  * a per-phone budget, so a single number cannot be re-issued endlessly;
  * a bounded distinct-phone budget per IP per day (DB-backed, shared
    across workers), which is what actually caps enumeration volume.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import random
import secrets
from datetime import datetime, timedelta, timezone

import httpx
from fastapi import APIRouter, Cookie, Header, HTTPException, Request
from fastapi.responses import JSONResponse

from .. import db, ratelimit
from ..auth import (
    CUSTOMER,
    CUSTOMER_TTL_SECONDS,
    clear_token_cookie,
    extract_token,
    issue_token,
    set_token_cookie,
    verify_token,
)
from ..clients import get_http_client
from ..config import env, session_secret
from ..ratelimit import client_key
from ..services.common import normalize_phone  # noqa: F401  (re-exported for existing imports)

log = logging.getLogger("auth")

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Indian mobile numbers: 10 digits starting 6-9, optionally with +91/0 prefix.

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
    # Opportunistic sweep: rows older than the 24h budget window are dead.
    if random.random() < 0.02:
        try:
            await db.execute(
                "DELETE FROM login_phones WHERE seen_at < now() - interval '2 days'"
            )
        except Exception:  # noqa: BLE001 - cleanup must never break login
            pass
    return None


def _otp_enabled() -> bool:
    return (env("OTP_LOGIN_ENABLED") or "").strip().lower() in {"1", "true", "yes", "on"}


def _otp_hash(phone: str, code: str) -> str:
    return hmac.new(
        session_secret().encode("utf-8"), f"{phone}:{code}".encode("utf-8"), hashlib.sha256
    ).hexdigest()


async def _deliver_otp(phone: str, code: str) -> bool:
    """Send the login code via AiSensy WhatsApp. Module-level so tests can
    substitute delivery; returns False when unconfigured or rejected."""
    api_key = env("AISENSY_API_KEY")
    campaign = env("AISENSY_OTP_CAMPAIGN_NAME") or env("AISENSY_CAMPAIGN_NAME")
    if not api_key or not campaign:
        return False
    try:
        res = await get_http_client().post(
            "https://backend.aisensy.com/campaign/t1/api/v2",
            timeout=httpx.Timeout(10.0, connect=5.0),
            json={
                "apiKey": api_key,
                "campaignName": campaign,
                "destination": "91" + phone,
                "userName": "Customer",
                "templateParams": [code],
                "source": env("AISENSY_SOURCE") or "website-login-otp",
                "attributes": {},
            },
        )
        if not res.is_success or res.status_code >= 400:
            log.warning("OTP send rejected by AiSensy")
            return False
        try:
            data = res.json()
        except Exception:  # noqa: BLE001
            data = {}
        return not (isinstance(data, dict) and data.get("success") is False)
    except Exception:  # noqa: BLE001
        log.exception("OTP delivery failed")
        return False


@router.post("/login")
async def customer_login(payload: dict, request: Request):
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

    # Optional OTP gate (OTP_LOGIN_ENABLED=1). Step 1 (no code sent):
    # issue a challenge and deliver it; step 2 (code supplied): verify
    # against the stored HMAC before any token is minted.
    if _otp_enabled():
        code_input = payload.get("otp_code")
        if not (isinstance(code_input, str) and code_input.strip()):
            code = f"{secrets.randbelow(900000) + 100000:06d}"
            await db.execute(
                """
                INSERT INTO otp_challenges (phone, code_hash, expires_at, attempts)
                VALUES ($1, $2, now() + interval '10 minutes', 0)
                ON CONFLICT (phone) DO UPDATE
                   SET code_hash = EXCLUDED.code_hash,
                       expires_at = EXCLUDED.expires_at,
                       attempts = 0
                """,
                phone,
                _otp_hash(phone, code),
            )
            if not await _deliver_otp(phone, code):
                await db.execute("DELETE FROM otp_challenges WHERE phone = $1", phone)
                raise RuntimeError(
                    "Could not send OTP right now. Please try again in a few minutes."
                )
            return JSONResponse({"otp_required": True, "phone": phone})
        row = await db.fetchrow(
            "SELECT code_hash, expires_at, attempts FROM otp_challenges WHERE phone = $1",
            phone,
        )
        if row is None or row["expires_at"] is None or row["expires_at"] < datetime.now(timezone.utc):
            raise RuntimeError("OTP expired. Please request a new one.")
        if int(row["attempts"]) >= 5:
            await db.execute("DELETE FROM otp_challenges WHERE phone = $1", phone)
            raise RuntimeError("Too many incorrect attempts. Please request a new OTP.")
        if not hmac.compare_digest(_otp_hash(phone, code_input.strip()), str(row["code_hash"])):
            await db.execute(
                "UPDATE otp_challenges SET attempts = attempts + 1 WHERE phone = $1",
                phone,
            )
            raise RuntimeError("Incorrect OTP. Please try again.")
        await db.execute("DELETE FROM otp_challenges WHERE phone = $1", phone)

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


@router.get("/me")
async def whoami(
    authorization: str | None = Header(default=None),
    mm_token: str | None = Cookie(default=None),
) -> dict:
    """Who the presented token (header or cookie) belongs to.

    Lets the web shell/admin guard derive role from the SERVER-validated
    token instead of trusting editable localStorage flags.
    """
    payload = verify_token(extract_token(authorization, mm_token))
    if payload is None:
        raise HTTPException(status_code=401, detail="Not logged in.")
    kind = payload.get("k")
    return {
        "kind": kind,
        "phone": str(payload.get("s") or "") if kind == CUSTOMER else None,
    }


@router.post("/logout")
async def customer_logout() -> JSONResponse:
    resp = JSONResponse({"ok": True})
    clear_token_cookie(resp)
    return resp
