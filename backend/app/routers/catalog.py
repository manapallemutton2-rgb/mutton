"""Public read endpoints.

These replace the queries the browser used to run directly against Supabase
with the publishable key. Reads are cheap and cacheable; nothing here exposes
another customer's data.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request

from .. import db, ratelimit
from ..auth import require_customer
from ..ratelimit import client_key

router = APIRouter(prefix="/api", tags=["catalog"])

PRODUCT_COLUMNS = (
    "id, name, unit, price, image_url, images, active, stock, category, "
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
        "cod_min_total",
        "upi_id",
        "popup_sheep",
        "popup_users",
        "popup_message",
        "wallet_enabled",
        "delivery_cutoff",
        "delivery_morning_start",
        "delivery_morning_end",
        "delivery_evening_start",
        "delivery_evening_end",
    }
)

async def _throttle_catalog(request: Request) -> None:
    """Shared budget for the anonymous catalogue reads: cheap to serve one
    at a time, but unthrottled hammering would saturate the pool."""
    await ratelimit.enforce(
        "catalog-read",
        client_key(request),
        240,
        60.0,
        "Too many requests. Please wait a moment and try again.",
    )


@router.get("/settings")
async def get_settings(request: Request) -> dict:
    await _throttle_catalog(request)
    rows = await db.fetch("SELECT key, value FROM settings")
    return {row["key"]: row["value"] for row in rows if row["key"] in PUBLIC_SETTINGS}


@router.get("/products")
async def get_products(request: Request) -> list[dict]:
    # Public catalogue: only active products. The admin panel asks /api/admin/*
    # for the full list including unpublished rows.
    await _throttle_catalog(request)
    return await db.fetch(
        f"SELECT {PRODUCT_COLUMNS} FROM products WHERE active = TRUE "
        "ORDER BY priority ASC NULLS LAST, name ASC LIMIT 2000"
    )


@router.get("/categories")
async def get_categories(request: Request) -> list[dict]:
    await _throttle_catalog(request)
    return await db.fetch(
        "SELECT id, name, slug, image_url, priority FROM categories "
        "ORDER BY priority ASC NULLS LAST, name ASC LIMIT 200"
    )


@router.get("/subcategories")
async def get_subcategories(request: Request) -> list[dict]:
    await _throttle_catalog(request)
    return await db.fetch(
        "SELECT id, category_slug, name, slug, priority FROM subcategories "
        "ORDER BY priority ASC NULLS LAST, name ASC LIMIT 500"
    )


@router.get("/communities")
async def get_communities(request: Request) -> list[dict]:
    await _throttle_catalog(request)
    return await db.fetch("SELECT id, name FROM communities ORDER BY name ASC LIMIT 500")


@router.get("/blocks")
async def get_blocks(request: Request) -> list[dict]:
    await _throttle_catalog(request)
    return await db.fetch(
        "SELECT id, community_id, name FROM blocks ORDER BY name ASC LIMIT 2000"
    )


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

    await ratelimit.enforce(
        "orders-history-ip",
        client_key(request),
        20,
        60.0,
        "Too many requests. Please wait a moment.",
    )
    await ratelimit.enforce(
        "orders-history-token",
        token_phone,
        20,
        60.0,
        "Too many requests. Please wait a moment.",
    )

    # Last-10-digits match (functional index in 012): legacy rows may
    # store +91/spaced formats while the token phone is normalised.
    orders = await db.fetch(
        """
        SELECT id, order_number, customer_name, community_name, block_name,
               flat_no, total, status, payment_status, created_at
          FROM orders
         WHERE RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) = $1
         ORDER BY created_at DESC
         LIMIT 100
        """,
        phone[-10:],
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
