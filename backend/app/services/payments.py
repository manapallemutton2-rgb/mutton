"""Razorpay order creation, payment verification and webhook handling.

Direct port of `legacy/src/lib/razorpay.server.ts` and
`legacy/src/lib/razorpay-webhook.server.ts`, now on PostgreSQL.

Changes vs the Supabase version:
  * the "migration 014 missing" fallback is gone — `pending_orders` is part of
    the schema, so there is one code path instead of two
  * claiming the staging row and inserting the paid order now happen inside a
    single transaction (previously two separate PostgREST calls: a crash in
    between captured the money and left the webhook returning 500 forever)
  * the "no staging row" fallback no longer trusts client-supplied prices —
    it rejects instead, because a payment without a staging row cannot be
    price-checked against the server
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import re
import time
import uuid as uuidlib
from typing import Any

import asyncpg
import httpx
from decimal import Decimal

from .. import db
from ..clients import get_http_client
from ..config import razorpay_credentials
from ..services.common import clean_phone, convert_quantity, deduct_order_stock, wait_for_paid_order
from ..services.delivery import slot_label_for_now
from ..services.pricing import calculate_price_breakdown, js_round
from ..services.wallet import credit_topup

log = logging.getLogger("payments")

CHECKOUT_CONFIG_ID = "config_U8Sx5GgMunQ348"
RAZORPAY_API = "https://api.razorpay.com/v1"

# Bound the work one checkout request can cause: `create-order` makes an
# outbound Razorpay call and writes a staging row, and a huge cart multiplies
# both. Nothing a real shopper needs comes close to these.
MAX_CART_ITEMS = 100
MAX_QUANTITY_PER_LINE = 10_000

_UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)

STAGING_COLUMNS = (
    "id, razorpay_order_id, phone, customer_name, flat_no, alt_phone, email, "
    "packing_note, community_id, block_id, community_name, block_name, total, "
    "items, payment_status"
)


_clean_phone = clean_phone  # canonical helper (services/common.py)


def _clean_email(value: Any) -> str | None:
    """Optional contact email: absent is fine, malformed is rejected."""
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()[:254]
    if "@" not in text or "." not in text.rsplit("@", 1)[-1]:
        raise RuntimeError("Invalid email address")
    return text


def _basic_auth(key_id: str, key_secret: str) -> str:
    return base64.b64encode(f"{key_id}:{key_secret}".encode()).decode()


def _hex_to_bytes(value: str) -> bytes | None:
    try:
        if len(value) % 2 != 0:
            return None
        return bytes.fromhex(value)
    except ValueError:
        return None


def verify_signature(order_id: str, payment_id: str, signature: str, key_secret: str) -> bool:
    expected = hmac.new(
        key_secret.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256
    ).hexdigest()
    sig = _hex_to_bytes(signature)
    exp = _hex_to_bytes(expected)
    if sig is None or exp is None or len(sig) != len(exp):
        return False
    return hmac.compare_digest(sig, exp)


def uuid_or_none(value: Any) -> str | None:
    """Return the value when it is a well-formed UUID, else ``None``.

    A malformed id used to reach a Postgres ``::uuid`` cast and 500; now it
    simply becomes NULL (the columns are nullable).
    """
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        return str(uuidlib.UUID(value.strip()))
    except (ValueError, AttributeError, TypeError):
        return None


# ------------------------------------------------------------------ validation


async def validate_items_and_price(
    items: list[dict[str, Any]],
) -> tuple[float, list[dict[str, Any]]]:
    """Validate cart items against the products table and compute the subtotal
    from CURRENT database prices — client-supplied prices are never trusted."""
    from ..services.common import UNIT_TO_KG, is_piece_unit

    if len(items) > MAX_CART_ITEMS:
        raise RuntimeError("Cart is too large")

    subtotal = 0.0
    normalized: list[dict[str, Any]] = []

    # One round-trip for the whole cart instead of one query per item — this
    # path runs on every checkout, so it matters once traffic picks up.
    product_ids: list[str] = []
    for item in items:
        pid = item.get("product_id") if isinstance(item, dict) else None
        # A malformed id would otherwise reach `ANY($1::uuid[])` and raise
        # InvalidUUID (500 on a bad client field).
        if isinstance(pid, str) and pid and _UUID_RE.match(pid) and pid not in product_ids:
            product_ids.append(pid)

    products_by_id: dict[str, dict[str, Any]] = {}
    if product_ids:
        rows = await db.fetch(
            "SELECT id, name, unit, stock, price FROM products "
            "WHERE id = ANY($1::uuid[]) AND active = TRUE",
            product_ids,
        )
        products_by_id = {str(row["id"]): row for row in rows}

    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("product_id"), str) or not item["product_id"]:
            raise RuntimeError("Invalid cart item")
        quantity = item.get("quantity")
        if isinstance(quantity, bool) or not isinstance(quantity, (int, float)):
            raise RuntimeError(f'Invalid quantity for "{item.get("product_name")}"')
        quantity = float(quantity)
        if quantity != quantity or quantity in (float("inf"), float("-inf")) or quantity <= 0:
            raise RuntimeError(f'Invalid quantity for "{item.get("product_name")}"')
        if -Decimal(str(quantity)).as_tuple().exponent > 2:
            raise RuntimeError(f'Invalid quantity for "{item.get("product_name")}"')
        if quantity > MAX_QUANTITY_PER_LINE:
            raise RuntimeError(f'Quantity is too large for "{item.get("product_name")}"')
        if not isinstance(item.get("unit"), str) or not item["unit"]:
            raise RuntimeError(f'Invalid unit for "{item.get("product_name")}"')
        if len(item["unit"]) > 20:
            raise RuntimeError(f'Invalid unit for "{item.get("product_name")}"')

        product = products_by_id.get(item["product_id"])
        if not product:
            raise RuntimeError(f'Product not found: {item.get("product_name")}')

        multiplier = 1.0
        if product.get("unit") == "kg":
            m = UNIT_TO_KG.get(item["unit"])
            if m is None:
                raise RuntimeError(f'Invalid unit for "{product.get("name")}"')
            multiplier = m
        elif item["unit"] != product.get("unit"):
            raise RuntimeError(f'Invalid unit for "{product.get("name")}"')

        if product.get("unit") == "kg":
            unit_price = js_round(float(product["price"]) * multiplier)
        else:
            unit_price = js_round(float(product["price"]))
        if unit_price != unit_price or unit_price in (float("inf"), float("-inf")) or unit_price < 0:
            raise RuntimeError(f'Product "{product.get("name")}" has an invalid price')
        subtotal += unit_price * quantity

        product_unit = product.get("unit") or "kg"
        converted_qty = (
            quantity
            if is_piece_unit(product_unit)
            else quantity * UNIT_TO_KG.get(item["unit"], 1.0)
        )

        stock = product.get("stock")
        if stock is not None and float(stock) < converted_qty:
            raise RuntimeError(
                f'Insufficient stock for "{product.get("name")}". Only {stock} available.'
            )

        normalized.append(
            {
                "product_id": item["product_id"],
                "product_name": product.get("name"),
                "unit": item["unit"],
                "price": unit_price,
                "quantity": quantity,
            }
        )

    return subtotal, normalized


# ------------------------------------------------------------------ order write


async def _insert_order_items(
    conn: Any, order_id: str, items: list[dict[str, Any]]
) -> None:
    await conn.executemany(
        """
        INSERT INTO order_items (order_id, product_id, product_name, unit, price, quantity)
        VALUES ($1, $2::uuid, $3, $4, $5, $6)
        """,
        [
            (
                order_id,
                _safe_uuid(i.get("product_id")),
                str(i.get("product_name") or ""),
                str(i.get("unit") or ""),
                float(i.get("price") or 0),
                float(i.get("quantity") or 0),
            )
            for i in items
        ],
    )


def _safe_uuid(value: Any) -> str | None:
    return uuid_or_none(value)


def _gateway_credentials() -> tuple[str, str]:
    """Credentials without leaking *which* variable is missing to the caller."""
    try:
        return razorpay_credentials()
    except RuntimeError:
        log.error("Razorpay credentials are not configured")
        raise RuntimeError("Online payment is not available right now.")


async def create_order_from_pending(
    pending: dict[str, Any],
    payment_id: str,
    signature: str | None,
) -> dict[str, str]:
    """Create the real order (+ items, MM number) from a claimed staging row.

    Called exactly once per payment, after the atomic pending→completed claim,
    from either the webhook or the browser callback — never both.
    """
    # pending["items"] arrives as JSON text (no jsonb codec on the pool);
    # from_jsonb decodes it. The isinstance guard stays as a final shape
    # check, but must run AFTER decoding — before, it quietly discarded
    # every paid order's items.
    items = db.from_jsonb(pending.get("items"))
    items = items if isinstance(items, list) else []

    delivery_slot = await slot_label_for_now()

    async with db.transaction() as conn:
        # Atomic claim: only one of {webhook, browser} may create the order.
        # Lives in the same transaction as the inserts, so a crash can never
        # leave a "completed" staging row with no order behind it.
        claimed = await conn.fetchrow(
            """
            UPDATE pending_orders
               SET payment_status = 'completed',
                   razorpay_payment_id = $2
             WHERE id = $1
               AND payment_status IN ('pending', 'failed')
            RETURNING id
            """,
            pending["id"],
            payment_id,
        )
        if claimed is None:
            return {}

        order = await conn.fetchrow(
            """
            INSERT INTO orders (
              phone, customer_name, flat_no, alt_phone, packing_note, email,
              community_id, block_id, community_name, block_name,
              total, status, payment_status, payment_method,
              razorpay_order_id, razorpay_payment_id, razorpay_signature,
              delivery_slot
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7::uuid, $8::uuid, $9, $10, $11,
                    'paid', 'paid', 'razorpay', $12, $13, $14, $15)
            RETURNING id, order_number
            """,
            pending.get("phone"),
            pending.get("customer_name"),
            pending.get("flat_no"),
            pending.get("alt_phone"),
            pending.get("packing_note"),
            pending.get("email"),
            uuid_or_none(pending.get("community_id")),
            uuid_or_none(pending.get("block_id")),
            pending.get("community_name") or "",
            pending.get("block_name") or "",
            float(pending.get("total") or 0),
            pending.get("razorpay_order_id"),
            payment_id,
            signature,
            delivery_slot,
        )
        if order is None:
            raise RuntimeError("Failed to create order")

        if items:
            await _insert_order_items(conn, order["id"], items)
            # Deduct stock INSIDE this transaction: a crash after commit
            # can no longer leave a paid order whose stock was never
            # deducted (the old post-commit deduction was never retried
            # because retries saw the staging row already completed).
            units = {
                str(r["id"]): r["unit"]
                for r in await conn.fetch(
                    "SELECT id, unit FROM products WHERE id = ANY($1::uuid[])",
                    [str(i.get("product_id")) for i in items if i.get("product_id")],
                )
            }
            for i in items:
                pid = i.get("product_id")
                if not pid:
                    continue
                converted = convert_quantity(
                    units.get(str(pid)) or "kg",
                    i.get("unit"),
                    float(i.get("quantity") or 0),
                )
                res = await conn.fetchrow(
                    "SELECT * FROM deduct_product_stock($1::uuid, $2::numeric)",
                    str(pid),
                    converted,
                )
                if not res or not res.get("success"):
                    raise RuntimeError(
                        f'Insufficient stock for "{i.get("product_name")}".'
                    )

    return {"orderId": order["id"], "orderNumber": order["order_number"]}


async def _rp_call(
    method: str, path: str, key_id: str, key_secret: str, body: Any = None
) -> httpx.Response:
    headers = {"Authorization": f"Basic {_basic_auth(key_id, key_secret)}"}
    content = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        content = json.dumps(body).encode()
    try:
        return await get_http_client().request(
            method,
            f"{RAZORPAY_API}{path}",
            headers=headers,
            content=content,
            timeout=30.0,
        )
    except httpx.HTTPError:
        # `exc` can carry the request URL and query string — never surface it.
        log.exception("Razorpay request failed: %s %s", method, path)
        raise RuntimeError("Could not reach the payment gateway. Please try again.")


# ------------------------------------------------------------ create (browser)


async def create_razorpay_order(payload: dict[str, Any]) -> dict[str, Any]:
    amount = payload.get("amount")
    items = payload.get("items")
    order = payload.get("order")

    if isinstance(amount, bool) or not isinstance(amount, (int, float)):
        raise RuntimeError("Invalid amount")
    if amount != amount or amount in (float("inf"), float("-inf")) or amount <= 0:
        raise RuntimeError("Invalid amount")
    if not isinstance(items, list) or len(items) == 0:
        raise RuntimeError("Cart is empty")
    if len(items) > MAX_CART_ITEMS:
        raise RuntimeError("Cart is too large")
    if (
        not isinstance(order, dict)
        or not isinstance(order.get("phone"), str)
        or not order["phone"].strip()
        or not isinstance(order.get("customer_name"), str)
        or not order["customer_name"].strip()
        or not isinstance(order.get("flat_no"), str)
        or not isinstance(order.get("community_id"), str)
        or not isinstance(order.get("block_id"), str)
    ):
        raise RuntimeError("Invalid order data")

    key_id, key_secret = _gateway_credentials()

    # Enforce the orders-open switch server-side too (the UI can be bypassed).
    open_setting = await db.fetchval("SELECT value FROM settings WHERE key = 'orders_open'")
    if open_setting == "false":
        raise RuntimeError("Orders are currently closed")

    subtotal, normalized = await validate_items_and_price(items)
    server_total = calculate_price_breakdown(subtotal)["total"]
    amount_paise = js_round(server_total * 100)
    if amount_paise != amount_paise or amount_paise <= 0:
        raise RuntimeError("Invalid amount")
    receipt = f"rcpt_{int(time.time() * 1000)}"

    # Idempotent replay: same key -> same Razorpay order, no duplicate
    # gateway order or staging row on client retries.
    idem_raw = payload.get("idempotency_key")
    idem_key = (
        idem_raw.strip()[:80] if isinstance(idem_raw, str) and idem_raw.strip() else None
    )
    if idem_key:
        # Only a still-pending staging row may be replayed; a completed
        # one's Razorpay order must never be handed out again.
        existing = await db.fetchrow(
            "SELECT razorpay_order_id, total FROM pending_orders "
            "WHERE idempotency_key = $1 AND payment_status = 'pending'",
            idem_key,
        )
        if existing:
            return {
                "orderId": existing["razorpay_order_id"],
                "amount": js_round(float(existing["total"]) * 100),
                "currency": "INR",
                "keyId": key_id,
            }

    res = await _rp_call(
        "POST",
        "/orders",
        key_id,
        key_secret,
        {
            "amount": amount_paise,
            "currency": "INR",
            "receipt": receipt,
            "checkout_config_id": CHECKOUT_CONFIG_ID,
            "notes": {"source": "manapalle-products"},
        },
    )
    if res.status_code >= 400:
        log.warning("Razorpay order creation failed: %s", res.text[:500])
        raise RuntimeError("Failed to create the payment session. Please try again.")
    rzp_order = res.json()

    # Save the attempt BEFORE taking payment so the payment.captured webhook can
    # complete it even if the browser never calls back. The MM order number is
    # only generated when the real orders row is inserted after the money is
    # confirmed, so failed/abandoned payments never get an MM number.
    try:
        await db.execute(
            """
            INSERT INTO pending_orders (
              phone, customer_name, flat_no, alt_phone, packing_note, email,
              community_id, block_id, community_name, block_name,
              total, items, razorpay_order_id, payment_status, idempotency_key
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, 'pending', $14)
            """,
            _clean_phone(order.get("phone")),
            order.get("customer_name"),
            order.get("flat_no"),
            _clean_phone(order.get("alt_phone")),
            order.get("packing_note"),
            _clean_email(order.get("email")),
            order.get("community_id"),
            order.get("block_id"),
            order.get("community_name"),
            order.get("block_name"),
            server_total,
            db.to_jsonb(normalized),
            rzp_order.get("id"),
            idem_key,
        )
    except asyncpg.UniqueViolationError:
        if idem_key:
            existing = await db.fetchrow(
                "SELECT razorpay_order_id, total FROM pending_orders WHERE idempotency_key = $1",
                idem_key,
            )
            if existing:
                return {
                    "orderId": existing["razorpay_order_id"],
                    "amount": js_round(float(existing["total"]) * 100),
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


# ------------------------------------------------------- verify (browser back)


async def place_paid_order(payload: dict[str, Any]) -> dict[str, Any]:
    order = payload.get("order")
    items = payload.get("items")
    payment = payload.get("payment")

    if not isinstance(order, dict) or not isinstance(items, list) or len(items) == 0:
        raise RuntimeError("Invalid order data")
    if (
        not isinstance(payment, dict)
        or not isinstance(payment.get("razorpay_order_id"), str)
        or not isinstance(payment.get("razorpay_payment_id"), str)
        or not isinstance(payment.get("razorpay_signature"), str)
    ):
        raise RuntimeError("Invalid payment details")

    key_id, key_secret = _gateway_credentials()

    if not verify_signature(
        payment["razorpay_order_id"],
        payment["razorpay_payment_id"],
        payment["razorpay_signature"],
        key_secret,
    ):
        raise RuntimeError("Payment verification failed")

    staging = await db.fetchrow(
        f"SELECT {STAGING_COLUMNS} FROM pending_orders WHERE razorpay_order_id = $1",
        payment["razorpay_order_id"],
    )
    existing_order = await db.fetchrow(
        "SELECT id, order_number, payment_status, total FROM orders "
        "WHERE razorpay_order_id = $1",
        payment["razorpay_order_id"],
    )

    # Idempotent: the webhook (or an earlier retry) may have already completed
    # this order — just report success so the customer still sees the confirmation.
    if existing_order and existing_order.get("payment_status") == "paid":
        return {"success": True, "orderNumber": existing_order.get("order_number")}

    # The webhook claimed the staging row and is inserting the order right now.
    if staging and staging.get("payment_status") == "completed":
        won = await wait_for_paid_order(payment["razorpay_order_id"])
        if won:
            return {"success": True, "orderNumber": won["order_number"]}
        raise RuntimeError("Payment received — the order is being confirmed shortly")

    if not staging and not existing_order:
        # No staging row means this payment was not created by this server, so
        # there is no server-side total to check the amount against. Reject
        # rather than trusting the client's numbers (the old fallback did).
        raise RuntimeError("Payment session not found. Please try checking out again.")

    # Prevent reuse of the same payment on a *different* order.
    reused = await db.fetchrow(
        "SELECT id FROM orders WHERE razorpay_payment_id = $1",
        payment["razorpay_payment_id"],
    )
    if reused and reused.get("id") != (existing_order or {}).get("id"):
        raise RuntimeError("This payment has already been used for an order")

    # Verify the payment against Razorpay's records (amount, order, status).
    pres = await _rp_call(
        "GET", f"/payments/{payment['razorpay_payment_id']}", key_id, key_secret
    )
    if pres.status_code >= 400:
        raise RuntimeError("Could not verify payment with Razorpay")
    rzp_payment = pres.json()
    if rzp_payment.get("id") != payment["razorpay_payment_id"]:
        raise RuntimeError("Payment verification failed")
    if rzp_payment.get("order_id") != payment["razorpay_order_id"]:
        raise RuntimeError("Payment does not belong to this order")

    expected_total = (
        float(staging["total"])
        if staging
        else float(existing_order["total"])
    )
    if rzp_payment.get("currency") != "INR" or rzp_payment.get("amount") != js_round(
        expected_total * 100
    ):
        raise RuntimeError("Payment amount mismatch")

    # If the payment is only "authorized" (account auto-capture off), capture it
    # explicitly so the money actually settles.
    if rzp_payment.get("status") == "authorized":
        cap = await _rp_call(
            "POST",
            f"/payments/{payment['razorpay_payment_id']}/capture",
            key_id,
            key_secret,
            {},
        )
        if cap.status_code < 400:
            cap_json = cap.json()
            if cap_json.get("status"):
                rzp_payment["status"] = cap_json["status"]

    if rzp_payment.get("status") != "captured":
        raise RuntimeError(f"Payment not completed (status: {rzp_payment.get('status')})")

    if staging:
        created = await create_order_from_pending(
            staging,
            payment["razorpay_payment_id"],
            payment["razorpay_signature"],
        )
        if not created:
            # Someone else claimed it between our read and the UPDATE.
            won = await wait_for_paid_order(payment["razorpay_order_id"])
            if won:
                return {"success": True, "orderNumber": won["order_number"]}
            raise RuntimeError("Payment received — the order is being confirmed shortly")
        order_id = created["orderId"]
        order_number = created["orderNumber"]
    else:
        # Legacy placeholder row created before the staging table existed:
        # the order is already in `orders`, just flip it to paid.
        updated = await db.fetchrow(
            """
            UPDATE orders
               SET status = 'paid', payment_status = 'paid',
                   payment_method = 'razorpay',
                   razorpay_payment_id = $2,
                   razorpay_signature = $3
             WHERE id = $1
               AND payment_status IN ('pending', 'failed')
            RETURNING id, order_number
            """,
            existing_order["id"],
            payment["razorpay_payment_id"],
            payment["razorpay_signature"],
        )
        if updated is None:
            current = await db.fetchrow(
                "SELECT id, order_number, payment_status FROM orders "
                "WHERE razorpay_order_id = $1",
                payment["razorpay_order_id"],
            )
            if current and current.get("payment_status") == "paid":
                return {"success": True, "orderNumber": current.get("order_number")}
            raise RuntimeError("Failed to update order")
        order_id = updated["id"]
        order_number = updated.get("order_number")
        # order_items were already inserted before payment — nothing to insert.

    # Staging path already deducted inside the completion transaction.
    # Legacy placeholder orders (items pre-inserted) still deduct here;
    # a stock problem must NOT delete the paid order — log it instead.
    if not staging:
        try:
            await deduct_order_stock(order_id)
        except Exception as stock_err:  # noqa: BLE001
            log.error("Stock deduction failed for paid order %s: %s", order_number, stock_err)

    return {"success": True, "orderNumber": order_number}


# ------------------------------------------------------------------- webhook


async def handle_razorpay_webhook(raw_body: bytes, signature: str) -> tuple[int, str]:
    """Razorpay webhook endpoint (payment.captured / payment.failed).

    Returns `(status_code, body)` — Razorpay retries anything that isn't 2xx.
    """
    from ..config import env

    secret = env("RAZORPAY_WEBHOOK_SECRET")
    if not secret:
        log.error("RAZORPAY_WEBHOOK_SECRET is not set — webhook rejected")
        return 500, "Webhook secret not configured"

    # Razorpay signs the RAW body — verify before parsing.
    expected = hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    sig = _hex_to_bytes(signature or "")
    exp = _hex_to_bytes(expected)
    if sig is None or exp is None or len(sig) != len(exp) or not hmac.compare_digest(sig, exp):
        return 401, "Invalid signature"

    try:
        event = json.loads(raw_body.decode("utf-8"))
    except Exception:
        return 400, "Invalid JSON"

    if event.get("event") not in ("payment.captured", "payment.failed"):
        return 200, "ok"

    p = ((event.get("payload") or {}).get("payment") or {}).get("entity") or {}
    payment_id = p.get("id")
    razorpay_order_id = p.get("order_id")
    amount = p.get("amount")
    if (
        not payment_id
        or not razorpay_order_id
        or isinstance(amount, bool)
        or not isinstance(amount, (int, float))
    ):
        return 200, "ok"

    # Payment failed (bank error, wrong OTP, etc.) — mark the attempt so it stays
    # inert. Never touch an already-paid order.
    if event.get("event") == "payment.failed":
        try:
            await db.execute(
                "UPDATE pending_orders SET payment_status = 'failed' "
                "WHERE razorpay_order_id = $1 AND payment_status = 'pending'",
                razorpay_order_id,
            )
            await db.execute(
                "UPDATE orders SET payment_status = 'failed' "
                "WHERE razorpay_order_id = $1 AND payment_status = 'pending'",
                razorpay_order_id,
            )
            await db.execute(
                "UPDATE wallet_topups SET status = 'failed' "
                "WHERE razorpay_order_id = $1 AND status = 'pending'",
                razorpay_order_id,
            )
        except Exception as err:  # noqa: BLE001
            log.error("Failed to mark payment failed: %s", err)
            return 500, "error"
        return 200, "ok"

    # ---- payment.captured, staging flow ----
    try:
        staging = await db.fetchrow(
            f"SELECT {STAGING_COLUMNS} FROM pending_orders WHERE razorpay_order_id = $1",
            razorpay_order_id,
        )
    except Exception as err:  # noqa: BLE001
        log.error("Failed to load staging row: %s", err)
        return 500, "error"

    if staging:
        expected_total = float(staging.get("total") or 0)
        if p.get("currency") != "INR" or amount != js_round(expected_total * 100):
            log.warning(
                "amount mismatch — NOT creating order paymentId=%s stagingId=%s "
                "expected=%s got=%s",
                payment_id,
                staging.get("id"),
                staging.get("total"),
                amount,
            )
            return 500, "amount mismatch"

        created = await create_order_from_pending(staging, payment_id, None)
        if created:
            # Stock was deducted inside the completion transaction.
            return 200, "ok"

        # The browser callback claimed it and is inserting right now — wait for it.
        won = await wait_for_paid_order(razorpay_order_id)
        if won:
            return 200, "ok"
        log.warning("staging claimed but paid order not found yet: %s", razorpay_order_id)
        return 500, "processing"

    # ---- Wallet top-up captured ----
    try:
        topup = await db.fetchrow(
            "SELECT id, amount, status FROM wallet_topups WHERE razorpay_order_id = $1",
            razorpay_order_id,
        )
    except Exception as err:  # noqa: BLE001
        log.error("Failed to load wallet topup: %s", err)
        return 500, "error"
    if topup:
        if p.get("currency") != "INR" or amount != js_round(float(topup.get("amount") or 0) * 100):
            log.warning("wallet topup amount mismatch payment=%s", payment_id)
            return 500, "amount mismatch"
        if await credit_topup(razorpay_order_id, payment_id):
            return 200, "ok"
        return 500, "processing"

    # ---- Legacy: placeholder orders row created before pending_orders ----
    try:
        order = await db.fetchrow(
            "SELECT id, order_number, total, payment_status FROM orders "
            "WHERE razorpay_order_id = $1",
            razorpay_order_id,
        )
    except Exception as err:  # noqa: BLE001
        log.error("Failed to load order: %s", err)
        return 500, "error"

    if not order:
        log.warning(
            "no order or staging row for payment paymentId=%s orderId=%s",
            payment_id,
            razorpay_order_id,
        )
        return 200, "ok"

    if order.get("payment_status") == "paid":
        return 200, "ok"

    if p.get("currency") != "INR" or amount != js_round(float(order.get("total") or 0) * 100):
        log.warning("amount mismatch — NOT marking paid payment=%s order=%s", p, order)
        return 500, "amount mismatch"

    try:
        updated = await db.fetchrow(
            """
            UPDATE orders
               SET status = 'paid', payment_status = 'paid',
                   payment_method = 'razorpay', razorpay_payment_id = $2
             WHERE id = $1
               AND payment_status IN ('pending', 'failed')
            RETURNING id, order_number
            """,
            order["id"],
            payment_id,
        )
    except Exception as err:  # noqa: BLE001
        log.error("Failed to mark order paid: %s", err)
        return 500, "error"

    if updated is None:
        # Browser callback won the race — nothing left to do.
        return 200, "ok"

    try:
        await deduct_order_stock(order["id"])
    except Exception as stock_err:  # noqa: BLE001
        log.error(
            "stock deduction failed for paid order %s: %s",
            order.get("order_number"),
            stock_err,
        )

    return 200, "ok"
