"""AiSensy WhatsApp order confirmation (port of `legacy/src/lib/send-whatsapp.server.ts`).

The message text below is reproduced byte-for-byte from the legacy source so
customers receive exactly the same message as before.

Security notes — this endpoint is public and costs real money:

  * **Everything is rebuilt from the database.** The request body used to
    supply the message text, the recipient number, the customer name, the
    items and the total, so anybody who knew one order number could push
    arbitrary content to arbitrary numbers through the shop's AiSensy
    campaign. Now only ``order_number`` is read from the caller; the
    destination is the phone number on the order itself.
  * The order must actually exist.
  * Sends are throttled per client address *and* per order number, so one
    order cannot be replayed into an outbound flood.
  * Upstream error bodies are logged, never echoed back to the caller.
"""

from __future__ import annotations

import logging
import re
from typing import Any
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Cookie, Header, HTTPException, Request

from .. import db, ratelimit
from ..auth import ADMIN, CUSTOMER, extract_token, verify_token
from ..clients import get_http_client
from ..config import env
from ..ratelimit import client_key
from ..services.pricing import js_round

log = logging.getLogger("whatsapp")

router = APIRouter(prefix="/api/whatsapp", tags=["whatsapp"])

# â‚¢ — the exact (mojibake) bullet used by the legacy implementation.
BULLET = "\u00e2\u20ac\u00a2 "

# Order numbers look like `MM-000123`; anything else is not worth a DB probe.
ORDER_NUMBER_RE = re.compile(r"^[A-Za-z0-9_-]{1,40}$")

SEND_IP_LIMIT, SEND_IP_WINDOW = 6, 300.0
SEND_ORDER_LIMIT, SEND_ORDER_WINDOW = 3, 3600.0


def normalize_to_91(phone: str) -> str:
    digits = "".join(ch for ch in phone if ch.isdigit())
    if len(digits) == 12 and digits.startswith("91"):
        return digits
    if len(digits) == 11 and digits.startswith("0"):
        return "91" + digits[1:]
    if len(digits) == 10:
        return "91" + digits
    return digits


def _round(n: float) -> int:
    return js_round(n)


def _amount(value: Any) -> float:
    """Postgres `numeric` arrives as `Decimal`; the legacy maths was float."""
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def build_message(order: dict[str, Any], items: list[dict[str, Any]]) -> str:
    lines = [
        f"{BULLET}{i.get('product_name')} ({i.get('unit')} x{i.get('quantity')}) - "
        f"Rs.{_round(_amount(i.get('price')) * _amount(i.get('quantity')))}"
        for i in items
    ]

    subtotal = _round(
        sum(_amount(i.get("price")) * _amount(i.get("quantity")) for i in items)
    )
    parts = [
        f"Hello {order.get('customer_name') or 'Customer'}!",
        "Thank you for ordering from MANAPALLE PRODUCTS!",
        "",
        f"Order ID: {order.get('order_number')}",
        f"{order.get('flat_no')}, {order.get('community_name')} / {order.get('block_name')}",
    ]
    if order.get("packing_note"):
        parts.append(f"Note: {order.get('packing_note')}")
    parts += [
        "",
        "Your order:",
        *lines,
        "",
        f"Subtotal: Rs.{subtotal}",
        f"Platform fee (2%): Rs.{_round(subtotal * 0.02)}",
        f"Total: Rs.{_round(_amount(order.get('total')))} (Free delivery)",
    ]
    if order.get("delivery_slot"):
        parts.append(f"Delivery: {order['delivery_slot']}")
    parts += [
        "",
        "We will deliver soon. Need help? Call 9030 90 1233.",
        "Thank you! Visit again!",
    ]
    return "\n".join(parts)


async def _load_order(order_number: str) -> tuple[dict[str, Any], list[dict[str, Any]]] | None:
    order = await db.fetchrow(
        """
        SELECT order_number, phone, customer_name, flat_no, packing_note,
               community_name, block_name, total, delivery_slot
          FROM orders
         WHERE order_number = $1
        """,
        order_number,
    )
    if order is None:
        return None
    items = await db.fetch(
        """
        SELECT product_name, unit, price, quantity
          FROM order_items
         WHERE order_id = (SELECT id FROM orders WHERE order_number = $1)
         ORDER BY created_at ASC
        """,
        order_number,
    )
    return dict(order), [dict(i) for i in items]


@router.post("/send")
async def send_order_whatsapp(
    request: Request,
    payload: dict,
    authorization: str | None = Header(default=None),
    mm_token: str | None = Cookie(default=None),
) -> dict:
    order_number = payload.get("order_number")
    if not isinstance(order_number, str) or not ORDER_NUMBER_RE.match(order_number.strip()):
        raise RuntimeError("Invalid order")
    order_number = order_number.strip()

    # Auth first: the response carries the full message (name, address,
    # items, total), and sends cost real money — an order number alone
    # (sequential MM###) must never be enough. Customers may only act on
    # their own orders (token phone == order phone); admins any.
    token_payload = verify_token(extract_token(authorization, mm_token))
    if token_payload is None or token_payload.get("k") not in (ADMIN, CUSTOMER):
        raise HTTPException(status_code=401, detail="Please log in first.")

    address = client_key(request)
    await ratelimit.enforce(
        "whatsapp-ip",
        address,
        SEND_IP_LIMIT,
        SEND_IP_WINDOW,
        "Too many requests. Please wait a moment and try again.",
    )
    await ratelimit.enforce(
        "whatsapp-order",
        order_number,
        SEND_ORDER_LIMIT,
        SEND_ORDER_WINDOW,
        "This order's confirmation was already sent. Please wait before resending.",
    )

    loaded = await _load_order(order_number)
    if loaded is None:
        raise RuntimeError("Invalid order")
    order, items = loaded

    if token_payload.get("k") == CUSTOMER:
        token_phone = str(token_payload.get("s") or "")[-10:]
        order_phone = "".join(ch for ch in str(order.get("phone") or "") if ch.isdigit())[-10:]
        if not token_phone or token_phone != order_phone:
            raise HTTPException(
                status_code=403, detail="This order does not belong to your number."
            )

    # The message is derived from the stored order, never from the request body.
    message = build_message(order, items)

    destination = normalize_to_91(str(order.get("phone") or ""))
    shop_number = env("SHOP_WHATSAPP_NUMBER") or "919030901233"
    wa_link = f"https://wa.me/{shop_number}?text={quote(message)}"

    # A number we cannot address would otherwise be sent verbatim to AiSensy.
    if len(destination) != 12 or not destination.startswith("91"):
        return {
            "sent": False,
            "reason": "invalid-number",
            "waLink": wa_link,
            "message": message,
        }

    api_key = env("AISENSY_API_KEY")
    campaign_name = env("AISENSY_CAMPAIGN_NAME")

    if not api_key or not campaign_name:
        return {"sent": False, "reason": "not-configured", "waLink": wa_link, "message": message}

    items_summary = (
        ", ".join(
            f"{i.get('product_name')} {i.get('unit')} x{i.get('quantity')}" for i in items
        )
    )[:250]
    customer_name = str(order.get("customer_name") or "Customer")[:120]
    total_str = f"Rs.{_round(_amount(order.get('total')))}"

    try:
        # AiSensy is a notification side-channel: fail fast (10s) so the order
        # confirmation screen never hangs on it — the wa.me link is returned
        # either way.
        res = await get_http_client().post(
            "https://backend.aisensy.com/campaign/t1/api/v2",
            timeout=httpx.Timeout(10.0, connect=5.0),
            json={
                "apiKey": api_key,
                "campaignName": campaign_name,
                "destination": destination,
                "userName": customer_name,
                "templateParams": [
                    customer_name,
                    order_number,
                    items_summary,
                    total_str,
                ],
                "source": env("AISENSY_SOURCE") or "website-order",
                "attributes": {
                    "order_number": order_number,
                    "total": total_str,
                    "flat_no": str(order.get("flat_no") or ""),
                    "community": str(order.get("community_name") or ""),
                    "block": str(order.get("block_name") or ""),
                },
            },
        )
        try:
            data = res.json()
        except Exception:  # noqa: BLE001
            data = {}
        if not res.is_success or res.status_code >= 400:
            log.warning("AiSensy send failed: %s", data)
            return {
                "sent": False,
                "reason": "api-error",
                "waLink": wa_link,
                "message": message,
            }
        if isinstance(data, dict) and data.get("success") is False:
            log.warning("AiSensy rejected: %s", data)
            return {
                "sent": False,
                "reason": "api-error",
                "waLink": wa_link,
                "message": message,
            }
        return {"sent": True, "reason": "sent", "waLink": wa_link, "message": message}
    except Exception:  # noqa: BLE001
        # The exception text can carry the API key or an upstream body — log it
        # server-side only.
        log.exception("AiSensy send failed for order %s", order_number)
        return {
            "sent": False,
            "reason": "exception",
            "waLink": wa_link,
            "message": message,
        }
