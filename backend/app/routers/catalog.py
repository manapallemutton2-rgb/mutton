"""Public read endpoints.

These replace the queries the browser used to run directly against Supabase
with the publishable key. Reads are cheap and cacheable; nothing here exposes
another customer's data.
"""

from __future__ import annotations

import json
import re

from fastapi import APIRouter, Depends, HTTPException, Request

from .. import db, ratelimit
from ..auth import require_customer
from ..ratelimit import client_key

router = APIRouter(prefix="/api", tags=["catalog"])

PRODUCT_COLUMNS = (
    "id, name, unit, price, image_url, active, stock, category, "
    "subcategory, priority, description, created_at"
)

# Only these settings are safe to publish. `settings/update` accepts arbitrary
# keys, so without an allow-list anything an admin ever stores here (feature
# flags, internal URLs, tokens) would become public with no code change.
PUBLIC_SETTINGS = frozenset(
    {
        "orders_open",
        "maintenance_mode",
        "maintenance_message",
        "site_visits",
        "popup_posters",
        "shop_whatsapp_number",
        "best_seller_ids",
        "week_special_ids",
    }
)

_UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)


@router.get("/settings")
async def get_settings() -> dict:
    rows = await db.fetch("SELECT key, value FROM settings")
    return {row["key"]: row["value"] for row in rows if row["key"] in PUBLIC_SETTINGS}


@router.get("/products")
async def get_products() -> list[dict]:
    # Public catalogue: only active products. The admin panel asks /api/admin/*
    # for the full list including unpublished rows.
    return await db.fetch(
        f"SELECT {PRODUCT_COLUMNS} FROM products WHERE active = TRUE "
        "ORDER BY priority ASC NULLS LAST, name ASC"
    )


async def _picked_products(raw: str | None, cap: int) -> list[dict]:
    """Products named in an admin-picked settings list, in picked order.

    Inactive or deleted picks are skipped silently — an admin can
    deactivate a product without the shop breaking.
    """
    if raw is None:
        return []
    try:
        parsed = json.loads(raw)
    except (ValueError, TypeError):
        return []
    if not isinstance(parsed, list):
        return []
    ids = [i for i in parsed if isinstance(i, str) and _UUID_RE.match(i)][:cap]
    if not ids:
        return []
    rows = await db.fetch(
        f"SELECT {PRODUCT_COLUMNS} FROM products "
        "WHERE active = TRUE AND id = ANY($1::uuid[])",
        ids,
    )
    by_id = {str(r["id"]): r for r in rows}
    return [by_id[i] for i in ids if i in by_id]


@router.get("/products/best-sellers")
async def get_best_sellers(limit: int = 3) -> list[dict]:
    """Best Sellers for the shop section + opening popup.

    Admin-controlled: the `best_seller_ids` setting (Settings tab, up to
    3, in picked order) wins when saved — including an explicit empty
    list, which hides the section. Only when the admin has NEVER saved
    picks does it fall back to the automatic top-by-revenue ranking, so
    a fresh shop is never empty out of the box.
    """
    raw = await db.fetchval(
        "SELECT value FROM settings WHERE key = 'best_seller_ids'"
    )
    if raw is not None:
        return await _picked_products(raw, 3)
    capped = max(1, min(int(limit or 3), 10))
    return await db.fetch(
        """
        SELECT p.id, p.name, p.unit, p.price, p.image_url, p.active, p.stock,
               p.category, p.subcategory, p.priority, p.description, p.created_at,
               COALESCE(SUM(oi.quantity * oi.price), 0) AS revenue,
               COALESCE(SUM(oi.quantity), 0) AS sold_quantity
          FROM products p
          JOIN orders o ON o.fulfillment_status <> 'cancelled'
          JOIN order_items oi ON oi.order_id = o.id AND oi.product_id = p.id
         WHERE p.active = TRUE
         GROUP BY p.id
         ORDER BY revenue DESC, p.name ASC
         LIMIT $1
        """,
        capped,
    )


@router.get("/products/week-specials")
async def get_week_specials() -> list[dict]:
    """Admin-picked Week Specials (Settings tab), in picked order.

    Featured products only — normal prices, no offer pricing. Empty
    until the admin picks some.
    """
    raw = await db.fetchval(
        "SELECT value FROM settings WHERE key = 'week_special_ids'"
    )
    return await _picked_products(raw, 12)


@router.get("/categories")
async def get_categories() -> list[dict]:
    return await db.fetch(
        "SELECT id, name, slug, image_url, priority FROM categories "
        "ORDER BY priority ASC NULLS LAST, name ASC"
    )


@router.get("/subcategories")
async def get_subcategories() -> list[dict]:
    return await db.fetch(
        "SELECT id, category_slug, name, slug, priority FROM subcategories "
        "ORDER BY priority ASC NULLS LAST, name ASC"
    )


@router.get("/communities")
async def get_communities() -> list[dict]:
    return await db.fetch("SELECT id, name FROM communities ORDER BY name ASC")


@router.get("/blocks")
async def get_blocks() -> list[dict]:
    return await db.fetch("SELECT id, community_id, name FROM blocks ORDER BY name ASC")


# ------------------------------------------------------------- order history


@router.get("/orders/history")
async def order_history(
    request: Request,
    phone: str,
    customer: dict = Depends(require_customer),
) -> dict:
    """Orders for the logged-in phone number.

    Requires the customer token issued at /api/auth/login — previously any
    visitor could read any phone number's order history (or every order).

    Login accepts a self-asserted phone number (no OTP yet), so this endpoint
    is throttled on both axes: per IP, and per token, so a stolen token cannot
    be hammered from anywhere.
    """
    token_phone = str(customer.get("s") or "")
    if not phone or phone != token_phone:
        raise HTTPException(status_code=403, detail="This is not your account.")

    ratelimit.enforce(
        "orders-history-ip",
        client_key(request),
        20,
        60.0,
        "Too many requests. Please wait a moment.",
    )
    ratelimit.enforce(
        "orders-history-token",
        token_phone,
        20,
        60.0,
        "Too many requests. Please wait a moment.",
    )

    orders = await db.fetch(
        """
        SELECT id, order_number, customer_name, community_name, block_name,
               flat_no, total, status, payment_status, created_at
          FROM orders
         WHERE phone = $1
         ORDER BY created_at DESC
         LIMIT 100
        """,
        phone,
    )
    if not orders:
        return {"orders": []}

    order_ids = [row["id"] for row in orders]
    items = await db.fetch(
        """
        SELECT order_id, product_name, unit, price, quantity
          FROM order_items
         WHERE order_id = ANY($1::uuid[])
         ORDER BY created_at ASC
        """,
        order_ids,
    )
    by_order: dict[str, list[dict]] = {oid: [] for oid in order_ids}
    for item in items:
        by_order.setdefault(item["order_id"], []).append(
            {
                "product_name": item["product_name"],
                "unit": item["unit"],
                "price": item["price"],
                "quantity": item["quantity"],
            }
        )

    for order in orders:
        order["items"] = by_order.get(order["id"], [])

    return {"orders": orders}
