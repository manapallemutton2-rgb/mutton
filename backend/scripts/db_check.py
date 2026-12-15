"""Read-only connectivity check for the PostgreSQL data layer.

Run from the backend directory:

    cd backend
    .venv/Scripts/python scripts/db_check.py

Prints row counts and a couple of sample rows. Any traceback means the
connection string or the schema is wrong.
"""

import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import db


async def main() -> None:
    await db.open_pool()

    one = await db.fetchval("SELECT 1")
    print("connection:", "ok" if one == 1 else f"unexpected: {one!r}")

    for table in (
        "settings",
        "products",
        "categories",
        "subcategories",
        "communities",
        "blocks",
        "orders",
        "order_items",
        "pending_orders",
        "site_visitors",
    ):
        count = await db.fetchval(f"SELECT COUNT(*) FROM {table}")
        print(f"{table}: {count} rows")

    orders_open = await db.fetchval("SELECT value FROM settings WHERE key = 'orders_open'")
    print("orders_open:", orders_open)

    products = await db.fetch(
        "SELECT id, name, unit, price, stock, category FROM products ORDER BY name LIMIT 3"
    )
    print("sample products:", products)

    categories = await db.fetch(
        "SELECT id, name, slug, priority FROM categories ORDER BY name LIMIT 5"
    )
    print("sample categories:", categories)

    latest = await db.fetchrow(
        "SELECT order_number, phone, total, payment_status FROM orders "
        "ORDER BY created_at DESC LIMIT 1"
    )
    print("latest order:", latest)

    # Expected failure — proves error handling works without a real bug.
    try:
        await db.fetchval("SELECT COUNT(*) FROM definitely_not_a_table")
        print("missing table: UNEXPECTEDLY SUCCEEDED")
    except Exception as err:  # noqa: BLE001
        print("missing table (expected error):", type(err).__name__)

    await db.close_pool()


if __name__ == "__main__":
    asyncio.run(main())
