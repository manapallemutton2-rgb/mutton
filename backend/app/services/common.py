"""Shared helpers: unit conversion, stock deduction, payment polling."""

from __future__ import annotations

import asyncio
import re
from typing import Any

from .. import db

PHONE_RE = re.compile(r"^(?:\+?91|0)?([6-9]\d{9})$")


def normalize_phone(raw: object) -> str | None:
    """Canonical 10-digit Indian mobile, or None when unrecognised."""
    if not isinstance(raw, str):
        return None
    match = PHONE_RE.match(raw.strip().replace(" ", "").replace("-", ""))
    return match.group(1) if match else None


def clean_phone(value: Any) -> str | None:
    """Store mobiles in one canonical form; keep raw text (capped) when
    the shape is unrecognised rather than rejecting an order that used
    to be accepted."""
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()[:20]
    return normalize_phone(text) or text


UNIT_TO_KG: dict[str, float] = {
    "500g": 0.5,
    "750g": 0.75,
    "1kg": 1.0,
    "kg": 1.0,
}


def is_piece_unit(unit: str | None) -> bool:
    return unit in ("piece", "dozen", "tray")


def convert_quantity(product_unit: str | None, item_unit: str | None, quantity: float) -> float:
    """Convert a cart line's quantity into the unit the stock column is kept in.

    Piece-sold products (piece/dozen/tray) keep the raw quantity; weight-sold
    products convert 500g/750g/1kg line units into kg.
    """
    if is_piece_unit(product_unit):
        return quantity
    return quantity * UNIT_TO_KG.get(item_unit or "", 1.0)


async def fetch_units(product_ids: list[str]) -> dict[str, str | None]:
    """One query for every product unit instead of one per cart line."""
    if not product_ids:
        return {}
    rows = await db.fetch(
        "SELECT id, unit FROM products WHERE id = ANY($1::uuid[])",
        product_ids,
    )
    return {row["id"]: row["unit"] for row in rows}


async def deduct_order_stock(order_id: str) -> None:
    """Deduct stock for every item of an order (reads `order_items`).

    Restores anything already deducted if one of the items fails. Raises on
    failure — callers decide what to do with the (already paid) order.
    """
    rows = await db.fetch(
        "SELECT product_id, product_name, unit, quantity FROM order_items "
        "WHERE order_id = $1",
        order_id,
    )
    if not rows:
        return

    units = await fetch_units(
        [str(r["product_id"]) for r in rows if r.get("product_id")]
    )

    deducted: list[dict[str, Any]] = []

    async def restore_all() -> None:
        for d in deducted:
            await db.execute(
                "SELECT restore_product_stock($1::uuid, $2::numeric)",
                d["product_id"],
                d["quantity"],
            )

    for item in rows:
        product_id = item.get("product_id")
        if not product_id:
            continue

        product_unit = units.get(str(product_id)) or "kg"
        converted = convert_quantity(
            product_unit, item.get("unit"), float(item.get("quantity") or 0)
        )

        result = await _deduct_one(product_id, converted)

        if not result or not result.get("success"):
            await restore_all()
            product_name = (result or {}).get("product_name") or item.get("product_name")
            available = (result or {}).get("available") or 0
            raise RuntimeError(
                f'Insufficient stock for "{product_name}". Only {available} available.'
            )

        deducted.append({"product_id": product_id, "quantity": converted})


async def _deduct_one(product_id: str, quantity: float) -> dict[str, Any] | None:
    """Call the `deduct_product_stock` RPC and unwrap its single row."""
    row = await db.fetchrow(
        "SELECT * FROM deduct_product_stock($1::uuid, $2::numeric)",
        product_id,
        quantity,
    )
    return row


async def wait_for_paid_order(
    razorpay_order_id: str,
    tries: int = 5,
    delay_ms: int = 400,
) -> dict[str, str] | None:
    """Wait briefly for the paid order to appear when the other path won the claim."""
    for i in range(tries):
        data = await db.fetchrow(
            "SELECT id, order_number, payment_status FROM orders "
            "WHERE razorpay_order_id = $1",
            razorpay_order_id,
        )
        if data and data.get("payment_status") == "paid":
            return {
                "id": data["id"],
                "order_number": data["order_number"],
            }
        if i < tries - 1:
            await asyncio.sleep(delay_ms / 1000)
    return None
