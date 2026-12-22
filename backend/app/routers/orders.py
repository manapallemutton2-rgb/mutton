"""Order placement without online payment (cash on delivery).

Port of `legacy/src/lib/place-order.server.ts`, rewritten over PostgreSQL.

Fixes over the Supabase version:
  * quantity must be a positive, *finite* number (a negative quantity used to
    *increase* stock through the deduct RPC; `NaN`/`Infinity` slipped through
    `quantity <= 0` because both comparisons are false, and neither can be
    encoded as a Postgres `numeric`)
  * `true`/`false` are rejected — `bool` is a subclass of `int`, so a boolean
    quantity used to pass `isinstance(quantity, int)`
  * the total and every line price are recomputed server-side from the products
    table — the client's numbers are never trusted
  * the `orders_open` switch is enforced here too, not only on the payment path
  * a failed stock deduction removes the order_items as well as the order row
  * UUIDs are validated before they reach a `$n::uuid` cast (a garbage string
    raises `InvalidUUID` and turned a 400 into a 500)
"""

from __future__ import annotations

import hmac
import math
import re
from datetime import datetime, timezone
from typing import Any

import asyncpg
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Request

from .. import db, ratelimit
from ..auth import require_customer
from ..ratelimit import client_key
from ..services.common import UNIT_TO_KG, clean_phone, convert_quantity, fetch_units
from ..services.delivery import slot_label_for_now
from ..services.pricing import calculate_price_breakdown, js_round
from ..services.wallet import TXN_ORDER_PAYMENT, apply_txn, get_balance, lock_balance, to_money, wallet_enabled
from .auth import normalize_phone
from .wallet import wallet_otp_hash

router = APIRouter(prefix="/api/orders", tags=["orders"])

# A cart is a few dozen lines at most; anything larger is not a shopper.
MAX_ITEMS = 100
# Generous for a real customer re-submitting a failed checkout, tight enough
# that one host cannot hammer the stock-deduction path.
PLACE_LIMIT, PLACE_WINDOW = 12, 60.0

# A cart line must be a real product id, not a lookup-key oracle.
_UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)


async def _orders_open() -> bool:
    value = await db.fetchval("SELECT value FROM settings WHERE key = 'orders_open'")
    return value != "false"


async def _cod_min_total() -> float:
    """Minimum order total for Cash on Delivery (setting, default 1000)."""
    raw = await db.fetchval("SELECT value FROM settings WHERE key = 'cod_min_total'")
    try:
        value = float(raw) if raw else 1000.0
    except (TypeError, ValueError):
        return 1000.0
    return value if value > 0 else 1000.0


def _as_text(value: Any, field: str, max_length: int = 500) -> str:
    """Coerce a form field to a bounded string, or reject it."""
    if not isinstance(value, str) or not value.strip():
        raise RuntimeError("Invalid order data")
    text = value.strip()
    if len(text) > max_length:
        raise RuntimeError(f"{field} is too long")
    return text


def _optional_text(value: Any, max_length: int = 500) -> str:
    """Optional free-text field: absent/empty is fine, non-strings are not."""
    if value is None or value == "":
        return ""
    if not isinstance(value, str):
        raise RuntimeError("Invalid order data")
    return value.strip()[:max_length]


_clean_phone = clean_phone  # canonical helper (services/common.py)


def _clean_email(value: Any) -> str | None:
    """Optional contact email: absent is fine, malformed is rejected."""
    text = _optional_text(value, 254)
    if not text:
        return None
    if "@" not in text or "." not in text.rsplit("@", 1)[-1]:
        raise RuntimeError("Invalid email address")
    return text


def _validate_order(order: dict[str, Any]) -> None:
    for field in ("phone", "customer_name", "flat_no", "community_name", "block_name"):
        _as_text(order.get(field), field)
    _clean_email(order.get("email"))  # shape check only; stored at insert
    # Re-checked here because `_price_items` stores the value the caller sent;
    # the shape matters more than the content (the UI picks these from lists).
    _uuid_or_none(order.get("community_id"))
    _uuid_or_none(order.get("block_id"))


def _validate_items(items: list[Any]) -> list[dict[str, Any]]:
    if len(items) > MAX_ITEMS:
        raise RuntimeError(f"An order can contain at most {MAX_ITEMS} items")

    cleaned: list[dict[str, Any]] = []
    for raw in items:
        if not isinstance(raw, dict):
            raise RuntimeError("Invalid order data")

        quantity = raw.get("quantity")
        # `bool` subclasses `int`, so exclude it explicitly; `NaN`/`±Infinity`
        # fail `isfinite` and would otherwise poison the total.
        if isinstance(quantity, bool) or not isinstance(quantity, (int, float)):
            raise RuntimeError("Quantity must be a positive number")
        if not math.isfinite(quantity) or quantity <= 0:
            raise RuntimeError("Quantity must be a positive number")
        # One customer should never need more than this; also bounds the
        # `converted` arithmetic against overflow.
        if quantity > 10_000:
            raise RuntimeError("Quantity is too large")
        if -Decimal(str(quantity)).as_tuple().exponent > 2:
            raise RuntimeError("Quantity can have at most 2 decimal places")

        cleaned.append(raw)
    return cleaned


async def _price_items(items: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], float]:
    """Recompute every line price from the products table and return the subtotal."""
    product_ids = [
        str(i["product_id"])
        for i in items
        if isinstance(i.get("product_id"), str) and _UUID_RE.match(i["product_id"])
    ]
    products: dict[str, dict[str, Any]] = {}
    if product_ids:
        rows = await db.fetch(
            "SELECT id, name, unit, price, stock FROM products "
            "WHERE id = ANY($1::uuid[]) AND active = TRUE",
            product_ids,
        )
        products = {row["id"]: row for row in rows}

    units = await fetch_units(list(products))

    priced: list[dict[str, Any]] = []
    subtotal = 0.0
    for item in items:
        product_id = str(item.get("product_id") or "")
        product = products.get(product_id)
        if product is None:
            # Deliberately the same message for "not a UUID", "deleted" and
            # "unknown" — probing for which is which tells an attacker nothing.
            raise RuntimeError(f'Product "{item.get("product_name")}" is no longer available.')

        unit = str(item.get("unit") or "")
        product_unit = units.get(product_id) or "kg"
        # The unit the customer picked must match how the product is sold.
        if unit and unit != product_unit and unit not in ("500g", "750g", "1kg", "kg"):
            raise RuntimeError(f'Invalid unit for "{product["name"]}".')
        if len(unit) > 20:
            raise RuntimeError(f'Invalid unit for "{product["name"]}".')

        quantity = float(item["quantity"])
        # Weight packs (500g/750g) must price at the matching fraction of
        # the per-kg price — exactly as the online path does. Without the
        # multiplier a 500g pack was charged the full per-kg price.
        if product_unit == "kg":
            line_price = js_round(float(product["price"]) * UNIT_TO_KG.get(unit, 1.0))
        else:
            line_price = js_round(float(product["price"]))
        subtotal += js_round(line_price * quantity)

        priced.append(
            {
                "product_id": product_id,
                "product_name": product["name"],
                "unit": unit or product_unit,
                "price": line_price,
                "quantity": quantity,
                "converted": convert_quantity(product_unit, unit, quantity),
                "stock": product["stock"],
            }
        )

    return priced, js_round(subtotal)



async def _consume_wallet_otp(phone: str, code: str) -> str | None:
    """Verify + consume the wallet-spend OTP in its own transaction.

    Returns None on success (challenge deleted — one code pays for exactly
    one order), else the user-facing error. Runs OUTSIDE the order
    transaction on purpose: the wrong-attempt increment and the
    expiry/lockout deletes must COMMIT even when verification fails,
    otherwise a rollback would silently undo them and the 5-attempt
    lockout could never engage. Returning (instead of raising) inside the
    `async with` block is what commits those writes.
    """
    async with db.transaction() as conn:
        row = await conn.fetchrow(
            "SELECT code_hash, expires_at, attempts FROM wallet_otp_challenges "
            "WHERE phone = $1 FOR UPDATE",
            phone,
        )
        if row is None:
            return "Please tap 'Send OTP on WhatsApp' first, then enter the code to pay from wallet."
        if row["expires_at"] is None or row["expires_at"] < datetime.now(timezone.utc):
            await conn.execute("DELETE FROM wallet_otp_challenges WHERE phone = $1", phone)
            return "Wallet OTP expired. Please request a new one."
        if int(row["attempts"]) >= 5:
            await conn.execute("DELETE FROM wallet_otp_challenges WHERE phone = $1", phone)
            return "Too many incorrect OTP attempts. Please request a new OTP."
        if not hmac.compare_digest(wallet_otp_hash(phone, code), str(row["code_hash"])):
            await conn.execute(
                "UPDATE wallet_otp_challenges SET attempts = attempts + 1 WHERE phone = $1",
                phone,
            )
            return "Incorrect wallet OTP. Please try again."
        await conn.execute("DELETE FROM wallet_otp_challenges WHERE phone = $1", phone)
        return None


async def _check_stock(priced: list[dict[str, Any]]) -> None:
    """Fail fast before anything is written when stock is already short."""
    for line in priced:
        stock = line["stock"]
        if stock is None:
            continue  # NULL = unlimited
        if float(stock) < float(line["converted"]):
            raise RuntimeError(
                f'Insufficient stock for "{line["product_name"]}". '
                f"Only {stock} available."
            )


@router.post("/place")
async def place_order(
    request: Request,
    payload: dict,
    customer: dict = Depends(require_customer),
) -> dict:
    # Throttle before the work: this endpoint runs stock deductions and writes
    # two tables, so it is the most expensive unauthenticated route we have.
    await ratelimit.enforce(
        "orders-place",
        client_key(request),
        PLACE_LIMIT,
        PLACE_WINDOW,
        "Too many orders from this device. Please wait a moment and try again.",
    )

    order = payload.get("order")
    items = payload.get("items")
    if not isinstance(order, dict) or not isinstance(items, list) or len(items) == 0:
        raise RuntimeError("Invalid order data")

    if not await _orders_open():
        raise RuntimeError("Orders are currently closed.")

    _validate_order(order)

    # Token binding: the order must belong to the logged-in number, so a
    # stolen/guessed number cannot be used to place fake COD orders.
    token_phone = str(customer.get("s") or "")[-10:]
    order_phone = (normalize_phone(order.get("phone")) or "")[-10:]
    if not token_phone or order_phone != token_phone:
        raise HTTPException(
            status_code=403, detail="This order does not belong to your number."
        )

    # Idempotent replay: same key -> same order, never a duplicate.
    idem_raw = payload.get("idempotency_key")
    idem_key = (
        idem_raw.strip()[:80] if isinstance(idem_raw, str) and idem_raw.strip() else None
    )
    if idem_key:
        existing_number = await db.fetchval(
            "SELECT order_number FROM orders WHERE idempotency_key = $1", idem_key
        )
        if existing_number:
            return {"success": True, "orderNumber": existing_number}

    cleaned = _validate_items(items)
    priced, subtotal = await _price_items(cleaned)
    await _check_stock(priced)

    breakdown = calculate_price_breakdown(subtotal)

    # Payment method: COD (default/back-compat) or full wallet payment.
    # Wallet orders must be paid in full from the wallet balance and are
    # gated by a WhatsApp OTP (verified + consumed just below, before the
    # order transaction debits anything).
    payment_method_raw = payload.get("payment_method")
    if payment_method_raw not in (None, "cod", "wallet"):
        raise RuntimeError("Invalid payment method")
    is_wallet = payment_method_raw == "wallet"
    wallet_phone = normalize_phone(order.get("phone")) or token_phone
    wallet_otp_code = payload.get("wallet_otp_code")
    if is_wallet and not (isinstance(wallet_otp_code, str) and wallet_otp_code.strip()):
        raise RuntimeError("Please enter the OTP sent to your WhatsApp to pay from wallet.")

    # COD is only offered on larger orders (setting cod_min_total,
    # default 1000). Enforced here, not just in the UI, so a direct API
    # call cannot bypass it. The comparison uses the SERVER total.
    cod_min = await _cod_min_total()
    if not is_wallet and float(breakdown["total"]) < cod_min:
        raise RuntimeError(
            f"Cash on Delivery is available only for orders above ₹{int(cod_min):,}."
        )

    wallet_total = to_money(breakdown["total"])
    delivery_slot = await slot_label_for_now()
    if is_wallet:
        if not await wallet_enabled():
            raise RuntimeError("Wallet payment is currently unavailable. Please pay online or choose Cash on Delivery.")
        # Friendly pre-checks BEFORE consuming the OTP, so a balance
        # problem does not burn the customer's code. The authoritative
        # balance check under lock still runs inside the order txn below.
        if await get_balance(wallet_phone) < wallet_total:
            raise RuntimeError(
                "Insufficient wallet balance. Please top up your wallet and try again."
            )
        otp_error = await _consume_wallet_otp(wallet_phone, str(wallet_otp_code).strip())
        if otp_error:
            raise RuntimeError(otp_error)

    # Create + items + stock deduction in ONE transaction: a crash or a
    # failed deduction rolls everything back (the previous manual
    # compensating deletes/restores were defeated by a crash mid-flow).
    # `payment_method` is written explicitly rather than left NULL: the
    # admin splits the day into online vs cash, and NULL was what the old
    # app left behind for every cash order.
    try:
        async with db.transaction() as conn:
            if is_wallet:
                balance = await lock_balance(conn, wallet_phone)
                if balance < wallet_total:
                    raise RuntimeError(
                        f"Insufficient wallet balance (₹{balance}). "
                        "Please top up your wallet and try again."
                    )
            row = await conn.fetchrow(
                """
                INSERT INTO orders (
                  phone, customer_name, flat_no, alt_phone, packing_note, email,
                  community_id, block_id, community_name, block_name,
                  total, status, payment_status, payment_method, fulfillment_status,
                  idempotency_key, wallet_paid, delivery_slot
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7::uuid, $8::uuid, $9, $10, $11,
                        'pending', $12, $13, 'placed', $14, $15, $16)
                RETURNING id, order_number
                """,
                _clean_phone(order.get("phone")),
                _as_text(order.get("customer_name"), "Name", 120),
                _as_text(order.get("flat_no"), "Flat number", 40),
                _clean_phone(order.get("alt_phone")),
                _optional_text(order.get("packing_note"), 500),
                _clean_email(order.get("email")),
                _uuid_or_none(order.get("community_id")),
                _uuid_or_none(order.get("block_id")),
                _as_text(order.get("community_name"), "Community", 120),
                _as_text(order.get("block_name"), "Block", 120),
                breakdown["total"],
                "paid" if is_wallet else "unpaid",
                "wallet" if is_wallet else "cod",
                idem_key,
                wallet_total if is_wallet else 0,
                delivery_slot,
            )
            if row is None:
                raise RuntimeError("Failed to create order")

            order_id = row["id"]
            await conn.executemany(
                """
                INSERT INTO order_items (order_id, product_id, product_name, unit, price, quantity)
                VALUES ($1, $2::uuid, $3, $4, $5, $6)
                """,
                [
                    (
                        order_id,
                        line["product_id"],
                        line["product_name"],
                        line["unit"],
                        line["price"],
                        line["quantity"],
                    )
                    for line in priced
                ],
            )

            for line in priced:
                result = await conn.fetchrow(
                    "SELECT * FROM deduct_product_stock($1::uuid, $2::numeric)",
                    line["product_id"],
                    line["converted"],
                )
                if not result or not result.get("success"):
                    product_name = (result or {}).get("product_name") or line["product_name"]
                    available = (result or {}).get("available") or 0
                    raise RuntimeError(
                        f'Insufficient stock for "{product_name}". Only {available} available.'
                    )

            if is_wallet:
                await apply_txn(
                    conn,
                    wallet_phone,
                    -wallet_total,
                    TXN_ORDER_PAYMENT,
                    order_number=row["order_number"],
                    note="Wallet order payment",
                )
    except asyncpg.UniqueViolationError:
        # Idempotency race: a concurrent retry with the same key won.
        if idem_key:
            existing_number = await db.fetchval(
                "SELECT order_number FROM orders WHERE idempotency_key = $1", idem_key
            )
            if existing_number:
                return {"success": True, "orderNumber": existing_number}
        raise

    return {"success": True, "orderNumber": row["order_number"]}


def _uuid_or_none(value: Any) -> str | None:
    """Return ``value`` when it is a well-formed UUID, ``None`` when absent.

    Anything else raises. asyncpg raises ``InvalidUUID`` on a malformed string
    passed to a ``$n::uuid`` parameter, which surfaced as a 500 — and a 500 on
    a bad client field is both wrong and noisy.
    """
    if value is None or value == "":
        return None
    if not isinstance(value, str) or not _UUID_RE.match(value.strip()):
        raise RuntimeError("Invalid order data")
    return value.strip()
