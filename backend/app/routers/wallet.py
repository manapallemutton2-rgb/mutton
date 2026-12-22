"""Customer wallet endpoints + wallet-spend WhatsApp OTP + admin credit.

OTP flow (checkout wallet payment only): the customer asks us to send a
code (`POST /otp/send`, delivered via the AiSensy `wallet_verification`
template — single template variable: the code), then submits the code with
the order (`payment_method="wallet"`, `wallet_otp_code=...` on
`/api/orders/place`), where routers/orders.py verifies and consumes it
inside the order transaction before debiting. Codes live only as HMAC
hashes, expire in 10 minutes and lock after 5 wrong attempts — the same
rules as the login OTP, in a separate table so a login code can never
authorise spending.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
import time

import asyncpg
import httpx
from fastapi import APIRouter, Depends, Request

from .. import db, ratelimit
from ..auth import require_admin, require_customer
from ..clients import get_http_client
from ..config import env, razorpay_credentials, session_secret
from ..ratelimit import client_key
from ..services.common import normalize_phone
from ..services.pricing import js_round
from ..services.wallet import (
    MAX_AMOUNT,
    MIN_TOPUP,
    TXN_CREDIT,
    apply_txn,
    credit_topup,
    get_balance,
    validate_amount,
    wallet_enabled,
)

log = logging.getLogger("wallet")

router = APIRouter(prefix="/api/wallet", tags=["wallet"])
admin_router = APIRouter(
    prefix="/api/admin/wallet", tags=["wallet-admin"], dependencies=[Depends(require_admin)]
)

TOPUP_CREATE_LIMIT, TOPUP_CREATE_WINDOW = 6, 60.0
TOPUP_VERIFY_LIMIT, TOPUP_VERIFY_WINDOW = 20, 60.0
OTP_SEND_PHONE_LIMIT, OTP_SEND_PHONE_WINDOW = 3, 600.0
OTP_SEND_IP_LIMIT, OTP_SEND_IP_WINDOW = 10, 600.0


async def _require_wallet_on() -> None:
    """Gate customer wallet actions behind the admin on/off switch.
    Balance/transaction reads and admin credit stay available while off;
    refunds and webhook credits are never gated."""
    if not await wallet_enabled():
        raise RuntimeError("Wallet is currently unavailable. Please try again later.")


def _customer_phone(customer: dict) -> str:
    """The 10-digit phone bound to the caller's session token. Wallet
    operations never take a phone from the request body."""
    phone = normalize_phone(str(customer.get("s") or "")[-10:])
    if not phone:
        from fastapi import HTTPException

        raise HTTPException(status_code=401, detail="Please log in first.")
    return phone


def _credentials() -> tuple[str, str]:
    try:
        return razorpay_credentials()
    except RuntimeError:
        log.error("Razorpay credentials are not configured")
        raise RuntimeError("Online payment is not available right now.")


# --------------------------------------------------------------- balance


@router.get("/balance")
async def wallet_balance(customer: dict = Depends(require_customer)) -> dict:
    phone = _customer_phone(customer)
    return {"phone": phone, "balance": float(await get_balance(phone))}


@router.get("/transactions")
async def wallet_transactions(customer: dict = Depends(require_customer)) -> dict:
    phone = _customer_phone(customer)
    rows = await db.fetch(
        """
        SELECT id, amount, type, order_number, razorpay_payment_id, note,
               balance_after, created_at
          FROM wallet_transactions
         WHERE phone = $1
         ORDER BY created_at DESC
         LIMIT 50
        """,
        phone,
    )
    return {"transactions": rows}


# --------------------------------------------------------------- top-up


@router.post("/topup/create-order")
async def topup_create_order(
    request: Request, payload: dict, customer: dict = Depends(require_customer)
) -> dict:
    await _require_wallet_on()
    phone = _customer_phone(customer)
    await ratelimit.enforce(
        "wallet-topup-create",
        phone,
        TOPUP_CREATE_LIMIT,
        TOPUP_CREATE_WINDOW,
        "Too many wallet top-up attempts. Please wait a moment and try again.",
    )
    amount = validate_amount(payload.get("amount"))
    if amount < MIN_TOPUP:
        raise RuntimeError(f"Minimum wallet top-up is ₹{int(MIN_TOPUP)}")
    if amount > MAX_AMOUNT:
        raise RuntimeError(f"Maximum wallet top-up is ₹{int(MAX_AMOUNT)}")

    key_id, key_secret = _credentials()

    idem_raw = payload.get("idempotency_key")
    idem_key = (
        idem_raw.strip()[:80] if isinstance(idem_raw, str) and idem_raw.strip() else None
    )
    if idem_key:
        existing = await db.fetchrow(
            "SELECT razorpay_order_id, amount FROM wallet_topups "
            "WHERE idempotency_key = $1 AND phone = $2 AND status = 'pending'",
            idem_key,
            phone,
        )
        if existing:
            return {
                "orderId": existing["razorpay_order_id"],
                "amount": js_round(float(existing["amount"]) * 100),
                "currency": "INR",
                "keyId": key_id,
            }

    from ..services.payments import CHECKOUT_CONFIG_ID, _rp_call

    res = await _rp_call(
        "POST",
        "/orders",
        key_id,
        key_secret,
        {
            "amount": js_round(float(amount) * 100),
            "currency": "INR",
            "receipt": f"wtopup_{int(time.time() * 1000)}",
            "checkout_config_id": CHECKOUT_CONFIG_ID,
            "notes": {"source": "manapalle-wallet-topup", "phone": phone},
        },
    )
    if res.status_code >= 400:
        log.warning("Razorpay wallet top-up order creation failed: %s", res.text[:500])
        raise RuntimeError("Could not start the wallet top-up. Please try again.")
    rzp_order = res.json()

    try:
        await db.execute(
            """
            INSERT INTO wallet_topups (phone, amount, razorpay_order_id, idempotency_key)
            VALUES ($1, $2, $3, $4)
            """,
            phone,
            amount,
            rzp_order.get("id"),
            idem_key,
        )
    except asyncpg.UniqueViolationError:
        if idem_key:
            existing = await db.fetchrow(
                "SELECT razorpay_order_id, amount FROM wallet_topups "
                "WHERE idempotency_key = $1 AND phone = $2",
                idem_key,
                phone,
            )
            if existing:
                return {
                    "orderId": existing["razorpay_order_id"],
                    "amount": js_round(float(existing["amount"]) * 100),
                    "currency": "INR",
                    "keyId": key_id,
                }
        raise

    return {
        "orderId": rzp_order.get("id"),
        "amount": rzp_order.get("amount"),
        "currency": rzp_order.get("currency"),
        "keyId": key_id,
    }


@router.post("/topup/verify")
async def topup_verify(
    request: Request, payload: dict, customer: dict = Depends(require_customer)
) -> dict:
    # Deliberately NOT gated by the on/off switch: the money was already
    # captured by Razorpay, so accepting the credit must never be refused
    # (the webhook credits it independently either way).
    phone = _customer_phone(customer)
    await ratelimit.enforce(
        "wallet-topup-verify",
        phone,
        TOPUP_VERIFY_LIMIT,
        TOPUP_VERIFY_WINDOW,
        "Too many verification attempts. Please wait a moment and try again.",
    )
    razorpay_order_id = payload.get("razorpay_order_id")
    razorpay_payment_id = payload.get("razorpay_payment_id")
    signature = payload.get("razorpay_signature")
    if not all(
        isinstance(v, str) and v.strip()
        for v in (razorpay_order_id, razorpay_payment_id, signature)
    ):
        raise RuntimeError("Invalid payment details")

    key_id, key_secret = _credentials()
    from ..services.payments import verify_signature

    if not verify_signature(razorpay_order_id, razorpay_payment_id, signature, key_secret):
        raise RuntimeError("Payment verification failed")

    topup = await db.fetchrow(
        "SELECT phone, amount, status FROM wallet_topups WHERE razorpay_order_id = $1",
        razorpay_order_id,
    )
    if topup is None or str(topup["phone"]) != phone:
        raise RuntimeError("Wallet top-up not found for this number.")
    if topup["status"] == "credited":
        return {"success": True, "balance": float(await get_balance(phone))}

    # Cross-check amount/order against Razorpay's own record (the webhook
    # does the same); never credit from client numbers alone.
    from ..services.payments import _rp_call

    pres = await _rp_call("GET", f"/payments/{razorpay_payment_id}", key_id, key_secret)
    if pres.status_code >= 400:
        raise RuntimeError("Could not verify payment with Razorpay")
    rzp_payment = pres.json()
    if (
        rzp_payment.get("id") != razorpay_payment_id
        or rzp_payment.get("order_id") != razorpay_order_id
        or rzp_payment.get("currency") != "INR"
        or rzp_payment.get("amount") != js_round(float(topup["amount"]) * 100)
    ):
        raise RuntimeError("Payment verification failed")

    if not await credit_topup(razorpay_order_id, razorpay_payment_id):
        raise RuntimeError("Wallet top-up could not be completed. Please try again.")
    return {"success": True, "balance": float(await get_balance(phone))}


# --------------------------------------------------------------- OTP


def wallet_otp_hash(phone: str, code: str) -> str:
    """Domain-separated from the login OTP hash so the two challenge
    tables can never be confused."""
    return hmac.new(
        session_secret().encode("utf-8"),
        f"wallet:{phone}:{code}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


async def _deliver_wallet_otp(phone: str, code: str) -> bool:
    """Send the code via AiSensy `wallet_verification` (one variable)."""
    api_key = env("AISENSY_API_KEY")
    campaign = env("AISENSY_WALLET_OTP_CAMPAIGN_NAME") or "wallet_verification"
    if not api_key:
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
                "source": env("AISENSY_SOURCE") or "website-wallet-otp",
                "attributes": {},
            },
        )
        if not res.is_success or res.status_code >= 400:
            log.warning("Wallet OTP send rejected by AiSensy")
            return False
        try:
            data = res.json()
        except Exception:  # noqa: BLE001
            data = {}
        return not (isinstance(data, dict) and data.get("success") is False)
    except Exception:  # noqa: BLE001
        log.exception("Wallet OTP delivery failed")
        return False


@router.post("/otp/send")
async def wallet_otp_send(
    request: Request, customer: dict = Depends(require_customer)
) -> dict:
    await _require_wallet_on()
    phone = _customer_phone(customer)
    await ratelimit.enforce(
        "wallet-otp-phone",
        phone,
        OTP_SEND_PHONE_LIMIT,
        OTP_SEND_PHONE_WINDOW,
        "Too many OTP requests for this number. Please wait a few minutes and try again.",
    )
    await ratelimit.enforce(
        "wallet-otp-ip",
        client_key(request),
        OTP_SEND_IP_LIMIT,
        OTP_SEND_IP_WINDOW,
        "Too many OTP requests from this device. Please wait a few minutes.",
    )
    code = f"{secrets.randbelow(900000) + 100000:06d}"
    await db.execute(
        """
        INSERT INTO wallet_otp_challenges (phone, code_hash, expires_at, attempts)
        VALUES ($1, $2, now() + interval '10 minutes', 0)
        ON CONFLICT (phone) DO UPDATE
           SET code_hash = EXCLUDED.code_hash,
               expires_at = EXCLUDED.expires_at,
               attempts = 0
        """,
        phone,
        wallet_otp_hash(phone, code),
    )
    if not await _deliver_wallet_otp(phone, code):
        await db.execute("DELETE FROM wallet_otp_challenges WHERE phone = $1", phone)
        raise RuntimeError(
            "Could not send the OTP on WhatsApp right now. Please try again in a few minutes."
        )
    return {"sent": True, "phone": phone}


# --------------------------------------------------------------- admin


@admin_router.post("/credit")
async def admin_wallet_credit(payload: dict) -> dict:
    raw_phone = payload.get("phone")
    phone = (
        normalize_phone(raw_phone[-10:]) if isinstance(raw_phone, str) else None
    )
    if not phone:
        raise RuntimeError("Enter a valid 10-digit mobile number")
    amount = validate_amount(payload.get("amount"))
    note_raw = payload.get("note")
    note = note_raw.strip()[:200] if isinstance(note_raw, str) and note_raw.strip() else "Admin credit"
    async with db.transaction() as conn:
        balance = await apply_txn(conn, phone, amount, TXN_CREDIT, note=note)
    return {"success": True, "phone": phone, "balance": float(balance)}


@admin_router.get("/balance")
async def admin_wallet_balance(phone: str) -> dict:
    normalized = normalize_phone(phone[-10:])
    if not normalized:
        raise RuntimeError("Enter a valid 10-digit mobile number")
    return {"phone": normalized, "balance": float(await get_balance(normalized))}
