"""Razorpay HTTP endpoints (create order / verify payment / webhook).

Both browser-facing routes are throttled: `create-order` makes an outbound
Razorpay call and writes a staging row, so it is the second most expensive
unauthenticated route we expose (after `orders/place`).
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import PlainTextResponse

from .. import ratelimit
from ..auth import require_customer
from ..ratelimit import client_key
from .auth import normalize_phone
from ..services.payments import (
    create_razorpay_order,
    handle_razorpay_webhook,
    place_paid_order,
)

log = logging.getLogger("payments")

router = APIRouter(prefix="/api", tags=["payments"])

# A real shopper retries a failed checkout a handful of times a minute.
CREATE_LIMIT, CREATE_WINDOW = 6, 60.0
VERIFY_LIMIT, VERIFY_WINDOW = 20, 60.0
# Razorpay retries aggressively on non-2xx, so this ceiling is deliberately
# far above real webhook volume — it only needs to stop a flood.
WEBHOOK_LIMIT, WEBHOOK_WINDOW = 300, 60.0


def _check_phone(customer: dict, payload: dict) -> None:
    """The checkout must belong to the logged-in number (token-bound)."""
    token_phone = str(customer.get("s") or "")[-10:]
    order = payload.get("order") if isinstance(payload, dict) else None
    raw = order.get("phone") if isinstance(order, dict) else None
    order_phone = (normalize_phone(raw) or "")[-10:] if raw else ""
    if not token_phone or not order_phone or order_phone != token_phone:
        raise HTTPException(
            status_code=403, detail="This order does not belong to your number."
        )


@router.post("/payments/create-order")
async def create_order(
    request: Request,
    payload: dict,
    customer: dict = Depends(require_customer),
) -> dict:
    _check_phone(customer, payload)
    await ratelimit.enforce(
        "rzp-create",
        client_key(request),
        CREATE_LIMIT,
        CREATE_WINDOW,
        "Too many checkout attempts. Please wait a moment and try again.",
    )
    return await create_razorpay_order(payload)


@router.post("/payments/verify")
async def verify_payment(
    request: Request,
    payload: dict,
    customer: dict = Depends(require_customer),
) -> dict:
    _check_phone(customer, payload)
    await ratelimit.enforce(
        "rzp-verify",
        client_key(request),
        VERIFY_LIMIT,
        VERIFY_WINDOW,
        "Too many verification attempts. Please wait a moment and try again.",
    )
    return await place_paid_order(payload)


@router.post("/razorpay-webhook", response_class=PlainTextResponse)
async def razorpay_webhook(request: Request):
    """Handled before anything else so it always gets a plain status-code
    response (Razorpay retries anything that isn't 2xx)."""
    await ratelimit.enforce(
        "rzp-webhook",
        client_key(request),
        WEBHOOK_LIMIT,
        WEBHOOK_WINDOW,
        "Too many requests.",
    )
    raw_body = await request.body()
    signature = request.headers.get("x-razorpay-signature") or ""
    try:
        status, text = await handle_razorpay_webhook(raw_body, signature)
    except Exception:  # noqa: BLE001
        log.exception("Razorpay webhook failed")
        return PlainTextResponse("Webhook error", status_code=500)
    return PlainTextResponse(text, status_code=status)
