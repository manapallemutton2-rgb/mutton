"""One-off: pull existing data out of Supabase and load it into local PostgreSQL.

Supabase is gone from the running app, but the shop already has products,
customers and orders in it. This script reads every table over the PostgREST
API and inserts the rows into the local database created by
``backend/sql/001_schema.sql``.

Run it once, with the *old* Supabase credentials in the environment (they are
only needed here — nothing else in the repo reads them any more):

    cd backend
    SUPABASE_URL=https://xxxx.supabase.co \
    SUPABASE_SERVICE_ROLE_KEY=sb_secret_xxx \
    DATABASE_URL=postgresql://manapalle:...@127.0.0.1/manapalle \
    .venv/bin/python scripts/migrate_from_supabase.py

Options:
    --dry-run        fetch and report, write nothing
    --download-images  also fetch product images into MEDIA_DIR so the old
                       Supabase storage URLs keep working

The script is idempotent: every insert uses ON CONFLICT DO NOTHING, so a
half-finished run can simply be repeated.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sys
from pathlib import Path
from typing import Any

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import db  # noqa: E402
from app.config import IMAGE_BUCKET, media_dir  # noqa: E402

# Order matters only for readability — every table is independent.
TABLES = [
    "communities",
    "blocks",
    "categories",
    "subcategories",
    "products",
    "settings",
    "site_visitors",
    "orders",
    "order_items",
    "pending_orders",
]

PAGE_SIZE = 1000

STORAGE_RE = re.compile(
    r"https?://[^/]+/storage/v1/object/public/" + re.escape(IMAGE_BUCKET) + r"/([^/?#]+)"
)


def supabase_env() -> tuple[str, str]:
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not url or not key:
        raise SystemExit(
            "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.\n"
            "They are only needed for this migration script."
        )
    return url, key


def rewrite_image_url(value: Any) -> Any:
    """``https://<project>.supabase.co/storage/v1/object/public/product-images/x.jpg``
    becomes ``/media/product-images/x.jpg`` so the row points at the new host."""
    if isinstance(value, str) and "supabase.co" in value:
        match = STORAGE_RE.search(value)
        if match:
            return f"/media/{IMAGE_BUCKET}/{match.group(1)}"
    return value


def normalise(table: str, row: dict[str, Any]) -> dict[str, Any]:
    return {k: rewrite_image_url(v) for k, v in row.items()}


async def fetch_all(client: httpx.AsyncClient, base: str, headers: dict, table: str) -> list[dict]:
    rows: list[dict] = []
    offset = 0
    # `settings` and `site_visitors` have no created_at column, so ordering is
    # attempted once and then dropped if PostgREST rejects it.
    order = "created_at.asc.nullslast"
    while True:
        params: dict[str, Any] = {"select": "*", "limit": PAGE_SIZE, "offset": offset}
        if order:
            params["order"] = order
        res = await client.get(f"{base}/{table}", headers=headers, params=params)
        if res.status_code >= 400 and order:
            order = ""
            continue
        if res.status_code >= 400:
            print(f"  ! {table}: HTTP {res.status_code} {res.text[:200]}")
            return rows
        batch = res.json()
        rows.extend(batch)
        if len(batch) < PAGE_SIZE:
            return rows
        offset += PAGE_SIZE


async def insert_rows(table: str, rows: list[dict]) -> int:
    if not rows:
        return 0

    columns: list[str] = []
    for row in rows:
        for key in row:
            if key not in columns:
                columns.append(key)

    # `items` on pending_orders is jsonb; cast it explicitly so asyncpg does not
    # have to guess the parameter type.
    col_sql = ", ".join(columns)
    placeholders = ", ".join(
        f"${i + 1}::jsonb" if col == "items" else f"${i + 1}" for i, col in enumerate(columns)
    )
    sql = f"INSERT INTO {table} ({col_sql}) VALUES ({placeholders}) ON CONFLICT DO NOTHING"

    inserted = 0
    for row in rows:
        args = [
            json.dumps(row.get(col), ensure_ascii=False) if col == "items" else row.get(col)
            for col in columns
        ]
        try:
            status = await db.execute(sql, *args)
        except Exception as err:  # noqa: BLE001
            print(f"  ! {table}: {err}")
            continue
        if status.split()[-1] == "1":
            inserted += 1
    return inserted


async def download_images(rows: list[dict], base: str, headers: dict) -> int:
    """Fetch every referenced product image from Supabase storage onto disk."""
    target_dir = media_dir() / IMAGE_BUCKET
    target_dir.mkdir(parents=True, exist_ok=True)

    wanted: set[str] = set()
    for row in rows:
        value = row.get("image_url")
        if isinstance(value, str) and "supabase.co" in value:
            match = STORAGE_RE.search(value)
            if match:
                wanted.add(match.group(1))
    if not wanted:
        return 0

    print(f"downloading {len(wanted)} images ...")
    done = 0
    async with httpx.AsyncClient(timeout=60.0) as client:
        for name in sorted(wanted):
            dest = target_dir / name
            if dest.exists():
                continue
            try:
                res = await client.get(f"{base}/{IMAGE_BUCKET}/{name}", headers=headers)
            except httpx.HTTPError as err:
                print(f"  ! {name}: {err}")
                continue
            if res.status_code >= 400:
                print(f"  ! {name}: HTTP {res.status_code}")
                continue
            dest.write_bytes(res.content)
            done += 1
    return done


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="fetch, report, write nothing")
    parser.add_argument("--download-images", action="store_true")
    args = parser.parse_args()

    base, key = supabase_env()
    headers = {"apikey": key, "Authorization": f"Bearer {key}"}

    await db.open_pool()
    # Confirm the schema exists before pulling a few hundred MB of data.
    probe = await db.fetchval(
        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public'"
    )
    if not probe:
        raise SystemExit("Local database has no tables — run backend/sql/001_schema.sql first.")

    totals: dict[str, tuple[int, int]] = {}
    all_products: list[dict] = []

    async with httpx.AsyncClient(timeout=60.0) as client:
        for table in TABLES:
            print(f"fetching {table} ...")
            rows = await fetch_all(client, base, headers, table)
            rows = [normalise(table, row) for row in rows]
            if table == "products":
                all_products = rows
            if args.dry_run:
                totals[table] = (len(rows), 0)
                continue
            inserted = await insert_rows(table, rows)
            totals[table] = (len(rows), inserted)

    if args.download_images and all_products and not args.dry_run:
        count = await download_images(all_products, f"{base}/{IMAGE_BUCKET}", headers)
        print(f"downloaded {count} images")

    if not args.dry_run:
        # Inserted orders do not advance the sequence (the trigger only fires on
        # rows we do not supply an order_number for), so move it past the highest
        # existing MM number or the next order would collide.
        await db.execute(
            """
            SELECT setval(
              'order_number_seq',
              GREATEST(
                COALESCE(
                  (SELECT MAX(NULLIF(regexp_replace(order_number, '^MM', ''), '')::bigint)
                     FROM orders), 0),
                1
              )
            )
            """
        )
        print("order_number_seq resynchronised")

    print()
    print(f"{'table':<18} {'fetched':>8} {'inserted':>9}")
    print("-" * 38)
    for table, (fetched, inserted) in totals.items():
        print(f"{table:<18} {fetched:>8} {inserted:>9}")

    await db.close_pool()
    print("\ndone" + (" (dry run — nothing written)" if args.dry_run else ""))


if __name__ == "__main__":
    asyncio.run(main())
