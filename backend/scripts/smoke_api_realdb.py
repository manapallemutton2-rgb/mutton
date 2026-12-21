"""API smoke test against a REAL (throwaway) PostgreSQL database.

The stubbed smoke_api.py cannot catch driver-level bugs: its fake data
layer never encodes a NUMERIC, so the asyncpg codec outage (every write
to a NUMERIC column raising DataError) passed 29/29 while production
500-ed. This script drives the same app against a real database:

  * schema applies cleanly (001 + 005 + 006)
  * COD order placement writes orders/order_items and deducts stock
    (the exact NUMERIC paths that broke)
  * admin product insert stores a fractional price
  * order-status cancel restores stock; un-cancel re-deducts
  * customer login is recorded; visitor ping stores the phone
  * daily-stats and customers endpoints answer from real rows
  * paid-order completion inserts items from a staging row whose
    items arrive as JSON text (the blank-receipt regression)

SAFETY: refuses to run unless SMOKE_DATABASE_URL points at a database
whose name contains "smoke". Create and destroy it around the run:

    sudo -u postgres createdb manapalle_smoke
    SMOKE_DATABASE_URL=postgresql://manapalle:<pw>@127.0.0.1:5432/manapalle_smoke \
        .venv/bin/python scripts/smoke_api_realdb.py
    sudo -u postgres dropdb manapalle_smoke

Requires `psql` on PATH (applies the .sql files). Run from backend/.
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

SMOKE_URL = os.environ.get("SMOKE_DATABASE_URL", "")
if not SMOKE_URL or "smoke" not in SMOKE_URL.rsplit("/", 1)[-1]:
    print(
        "REFUSING TO RUN: SMOKE_DATABASE_URL must name a *smoke* database.\n"
        "Create one first:  sudo -u postgres createdb manapalle_smoke",
        file=sys.stderr,
    )
    sys.exit(2)

ADMIN_ID = "smoke-admin"
ADMIN_PASSWORD = "smoke-password-0123"

# Point the app at the smoke database BEFORE importing it. config.env is
# patched (as in smoke_api.py) because load_dotenv would otherwise let a
# local backend/.env override DATABASE_URL back to the real database.
import app.config as config  # noqa: E402
import app.routers.admin_auth as admin_auth_mod  # noqa: E402

_orig_env = config.env


def _smoke_env(name: str, default: str | None = None):
    if name == "DATABASE_URL":
        return SMOKE_URL
    if name == "ADMIN_ID":
        return ADMIN_ID
    if name == "ADMIN_PASSWORD":
        return ADMIN_PASSWORD
    if name == "SESSION_SECRET":
        return "smoke-session-secret-that-is-definitely-long-enough-0123456789"
    return _orig_env(name, default)


config.env = _smoke_env  # type: ignore[assignment]
admin_auth_mod.env = _smoke_env  # type: ignore[assignment]

import asyncpg  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

results: list[tuple[bool, str, str]] = []


def check(label: str, ok: bool, detail: str = "") -> None:
    results.append((ok, label, detail))


async def _q(sql: str, *args):
    conn = await asyncpg.connect(SMOKE_URL)
    try:
        return await conn.fetch(sql, *args)
    finally:
        await conn.close()


async def _scalar(sql: str, *args):
    rows = await _q(sql, *args)
    return rows[0][0] if rows else None


def apply_schema() -> None:
    psql = shutil.which("psql")
    if not psql:
        print("psql not found on PATH — this script applies .sql via psql.", file=sys.stderr)
        sys.exit(2)
    for name in ("001_schema.sql", "005_visitor_phone.sql", "006_order_fields.sql"):
        path = BACKEND_DIR / "sql" / name
        proc = subprocess.run(
            [psql, SMOKE_URL, "-v", "ON_ERROR_STOP=1", "-q", "-f", str(path)],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            print(f"schema {name} failed:\n{proc.stderr}", file=sys.stderr)
            sys.exit(2)


def seed() -> dict:
    async def _seed() -> dict:
        conn = await asyncpg.connect(SMOKE_URL)
        try:
            community = await conn.fetchval(
                "INSERT INTO communities (name) VALUES ('Smoke Valley') RETURNING id"
            )
            block = await conn.fetchval(
                "INSERT INTO blocks (community_id, name) VALUES ($1, 'Tower 1') RETURNING id",
                community,
            )
            product = await conn.fetchval(
                """
                INSERT INTO products (name, unit, price, stock, category)
                VALUES ('Smoke Mutton', 'kg', 499.99, 100, 'mutton') RETURNING id
                """
            )
            return {
                "community_id": str(community),
                "block_id": str(block),
                "product_id": str(product),
            }
        finally:
            await conn.close()

    return asyncio.run(_seed())


def main() -> int:
    apply_schema()
    ids = seed()
    product_id = ids["product_id"]

    # raise_server_exceptions=False: a 500 must become a FAIL line with a
    # summary at the end, not a traceback that hides the remaining checks.
    # Paid-order completion regression: pending items arrive as JSON
    # TEXT from asyncpg (no jsonb codec on the pool) and completion must
    # decode them. Runs on its OWN pool/loop before TestClient starts —
    # the app pool is bound to the loop that opened it, so calling app
    # async code from a second asyncio.run() inside the TestClient
    # block fails with cross-loop errors.
    async def _paid_completion_check() -> tuple[bool, str]:
        from app import db as app_db
        from app.services.payments import STAGING_COLUMNS, create_order_from_pending

        await app_db.open_pool()
        try:
            await app_db.execute(
                """
                INSERT INTO pending_orders (
                  phone, customer_name, flat_no, total, items,
                  razorpay_order_id, payment_status
                ) VALUES ('9000000002', 'Smoke Paid', '102', 999.98,
                          $1::jsonb, 'order_smoke_paid', 'pending')
                """,
                json.dumps(
                    [
                        {
                            "product_id": product_id,
                            "product_name": "Smoke Mutton",
                            "unit": "kg",
                            "price": 499.99,
                            "quantity": 2,
                        }
                    ]
                ),
            )
            staging = await app_db.fetchrow(
                f"SELECT {STAGING_COLUMNS} FROM pending_orders "
                "WHERE razorpay_order_id = 'order_smoke_paid'"
            )
            # Stock must be deducted EXACTLY ONCE, inside the completion
            # transaction — callers must NOT deduct again (the old harness
            # did, which double-deducted after the in-transaction move).
            created = await create_order_from_pending(
                dict(staging), "pay_smoke123", None
            )
            lines = (
                await app_db.fetchval(
                    "SELECT COUNT(*) FROM order_items WHERE order_id = $1::uuid",
                    created["orderId"],
                )
                if created
                else 0
            )
            stock = await app_db.fetchval(
                "SELECT stock FROM products WHERE id = $1::uuid", product_id
            )
            ok = bool(created) and lines == 1 and float(stock) == 98.0
            return ok, f"created={created} lines={lines} stock={stock}"
        finally:
            await app_db.close_pool()

    paid_ok, paid_detail = asyncio.run(_paid_completion_check())
    check(
        "paid completion inserts items (jsonb string) + deducts stock",
        paid_ok,
        paid_detail,
    )

    with TestClient(app, raise_server_exceptions=False) as client:
        # ------------------------------------------------------------ logins
        res = client.post(
            "/api/auth/login",
            json={
                "name": "Smoke Buyer",
                "phone": "9812345670",
                "community_name": "Smoke Valley",
            },
        )
        check("buyer login issues token", res.status_code == 200, res.text[:120])
        buyer_token = res.json().get("token", "") if res.status_code == 200 else ""
        buyer_headers = {"Authorization": f"Bearer {buyer_token}"}
        res = client.post(
            "/api/auth/login", json={"name": "Smoke200 Nonbuyer", "phone": "9000000001"}
        )
        check("non-buyer login issues token", res.status_code == 200, res.text[:120])
        nonbuyer_token = res.json().get("token", "") if res.status_code == 200 else ""
        recorded = asyncio.run(
            _q(
                "SELECT name, community_name FROM customer_logins "
                "WHERE phone = '9812345670'"
            )
        )
        check(
            "login recorded in customer_logins (with community)",
            bool(recorded)
            and recorded[0]["name"] == "Smoke Buyer"
            and recorded[0]["community_name"] == "Smoke Valley",
            str(recorded[0]) if recorded else "no row",
        )

        # ---------------------------------------------------------- COD order
        res = client.post(
            "/api/orders/place",
            json={
                "order": {
                    "phone": "+91 98123 45670",
                    "customer_name": "Smoke Buyer",
                    "flat_no": "101",
                    "alt_phone": None,
                    "email": "smoke@example.com",
                    "packing_note": None,
                    "community_id": ids["community_id"],
                    "block_id": ids["block_id"],
                    "community_name": "Smoke Valley",
                    "block_name": "Tower 1",
                    "total": 1,
                },
                "items": [
                    {
                        "product_id": product_id,
                        "product_name": "Smoke Mutton",
                        "unit": "kg",
                        "price": 1,
                        "quantity": 2,
                    }
                ],
            },
            headers=buyer_headers,
        )
        body = res.json() if res.headers.get("content-type", "").startswith("application/json") else {}
        check(
            "COD place-order succeeds (NUMERIC writes)",
            res.status_code == 200 and body.get("success") is True,
            f"{res.status_code} {res.text[:160]}",
        )
        order_number = body.get("orderNumber", "")

        row = asyncio.run(
            _q(
                "SELECT phone, email, fulfillment_status, total FROM orders "
                "WHERE order_number = $1",
                order_number,
            )
        )
        check(
            "order row stored normalised phone + email + placed",
            bool(row)
            and row[0]["phone"] == "9812345670"
            and row[0]["email"] == "smoke@example.com"
            and row[0]["fulfillment_status"] == "placed",
            str(row[0]) if row else "no row",
        )
        stock = asyncio.run(
            _scalar("SELECT stock FROM products WHERE id = $1::uuid", product_id)
        )
        # (paid-completion check above already deducted 2: 100 -> 98)
        check("stock deducted 98 -> 96", stock is not None and float(stock) == 96.0, str(stock))

        order_id = asyncio.run(
            _scalar("SELECT id::text FROM orders WHERE order_number = $1", order_number)
        )

        # ------------------------------------------------------------ admin
        res = client.post(
            "/api/admin/login", json={"adminId": ADMIN_ID, "password": ADMIN_PASSWORD}
        )
        token = res.json().get("token", "")
        headers = {"Authorization": f"Bearer {token}"}
        check("admin login returns token", bool(token), res.text[:120])

        res = client.post(
            "/api/admin/products/insert",
            json={
                "name": "Smoke Product 2",
                "unit": "kg",
                "price": 299.5,
                "stock": "40",
                "image_url": None,
                "category": "fish",
                "subcategory": None,
                "priority": 1,
                "description": None,
            },
            headers=headers,
        )
        price = asyncio.run(
            _scalar("SELECT price FROM products WHERE name = 'Smoke Product 2'")
        )
        check(
            "admin product insert stores NUMERIC price",
            res.status_code == 200 and price is not None and float(price) == 299.5,
            f"{res.status_code} price={price}",
        )

        # COD threshold: with the setting raised above any cart total the
        # server must reject COD placement (UI bypass cannot work).
        client.post(
            "/api/admin/settings/update",
            json={"key": "cod_min_total", "value": "99999"},
            headers=headers,
        )
        res = client.post(
            "/api/orders/place",
            json={
                "order": {
                    "phone": "9812345670",
                    "customer_name": "Smoke Buyer",
                    "flat_no": "101",
                    "alt_phone": None,
                    "email": None,
                    "packing_note": None,
                    "community_id": ids["community_id"],
                    "block_id": ids["block_id"],
                    "community_name": "Smoke Valley",
                    "block_name": "Tower 1",
                    "total": 1,
                },
                "items": [
                    {
                        "product_id": product_id,
                        "product_name": "Smoke Mutton",
                        "unit": "kg",
                        "price": 1,
                        "quantity": 1,
                    }
                ],
            },
            headers=buyer_headers,
        )
        check(
            "COD below threshold rejected by server",
            res.status_code == 400 and "Cash on Delivery" in res.text,
            f"{res.status_code} {res.text[:140]}",
        )
        client.post(
            "/api/admin/settings/update",
            json={"key": "cod_min_total", "value": "1000"},
            headers=headers,
        )

        # ------------------------------------------------- lifecycle + stock
        res = client.post(
            "/api/admin/orders/status",
            json={"id": order_id, "status": "cancelled"},
            headers=headers,
        )
        stock = asyncio.run(
            _scalar("SELECT stock FROM products WHERE id = $1::uuid", product_id)
        )
        check(
            "cancel restores stock 96 -> 98",
            res.status_code == 200 and stock is not None and float(stock) == 98.0,
            f"{res.status_code} stock={stock}",
        )

        res = client.post(
            "/api/admin/orders/status",
            json={"id": order_id, "status": "placed"},
            headers=headers,
        )
        stock = asyncio.run(
            _scalar("SELECT stock FROM products WHERE id = $1::uuid", product_id)
        )
        check(
            "un-cancel re-deducts stock 98 -> 96",
            res.status_code == 200 and stock is not None and float(stock) == 96.0,
            f"{res.status_code} stock={stock}",
        )

        # Regression: COD weight packs must price by weight (4 x 500g of a
        # Rs.499.99/kg product = Rs.1000 + 2% fee = Rs.1020, stock -2kg) —
        # the COD path previously charged the full per-kg price per pack.
        res = client.post(
            "/api/orders/place",
            json={
                "order": {
                    "phone": "9812345670",
                    "customer_name": "Smoke Buyer",
                    "flat_no": "101",
                    "alt_phone": None,
                    "email": None,
                    "packing_note": None,
                    "community_id": ids["community_id"],
                    "block_id": ids["block_id"],
                    "community_name": "Smoke Valley",
                    "block_name": "Tower 1",
                    "total": 1,
                },
                "items": [
                    {
                        "product_id": product_id,
                        "product_name": "Smoke Mutton",
                        "unit": "500g",
                        "price": 1,
                        "quantity": 4,
                    }
                ],
            },
            headers=buyer_headers,
        )
        wg_number = res.json().get("orderNumber", "") if res.status_code == 200 else ""
        wg_total = (
            asyncio.run(_scalar("SELECT total FROM orders WHERE order_number = $1", wg_number))
            if wg_number
            else None
        )
        wg_stock = asyncio.run(
            _scalar("SELECT stock FROM products WHERE id = $1::uuid", product_id)
        )
        check(
            "COD 500g packs priced by weight (total 1020, stock -2kg)",
            res.status_code == 200
            and wg_total is not None
            and float(wg_total) == 1020.0
            and float(wg_stock) == 94.0,
            f"{res.status_code} total={wg_total} stock={wg_stock}",
        )

        # -------------------------------------------------- visitor + reports
        res = client.post(
            "/api/site/visitor",
            json={"visitorId": "smokevisitor1", "phone": "+91 90000 00001"},
        )
        vphone = asyncio.run(
            _scalar("SELECT phone FROM site_visitors WHERE visitor_id = 'smokevisitor1'")
        )
        check(
            "visitor ping stores normalised phone",
            res.status_code == 200 and vphone == "9000000001",
            f"{res.status_code} phone={vphone}",
        )

        today_ist = datetime.now(timezone(timedelta(hours=5, minutes=30))).strftime("%Y-%m-%d")
        res = client.get(f"/api/admin/daily-stats?date={today_ist}", headers=headers)
        stats = res.json() if res.status_code == 200 else {}
        check(
            "daily-stats counts today's order + visitor + logins",
            res.status_code == 200
            and stats.get("orders", 0) >= 1
            and stats.get("new_visitors", 0) >= 1
            and stats.get("new_logins", 0) >= 1,
            f"{res.status_code} {stats}",
        )

        res = client.get("/api/admin/customers", headers=headers)
        cust = res.json() if res.status_code == 200 else {}
        by_phone = {r.get("phone"): r for r in cust.get("rows", [])}
        buyer = by_phone.get("9812345670") or {}
        nonbuyer = by_phone.get("9000000001") or {}
        # NB: `order_count or -1` would turn a real 0 into -1 (0 is falsy)
        # and fail a correct response — compare against None explicitly.
        buyer_count = buyer.get("order_count")
        nonbuyer_count = nonbuyer.get("order_count")
        check(
            "customers lists everyone with order counts",
            res.status_code == 200
            and buyer_count is not None
            and int(buyer_count) >= 1
            and nonbuyer_count is not None
            and int(nonbuyer_count) == 0
            and int(cust.get("total_orders") or 0) >= 1,
            f"{res.status_code} buyer={buyer} nonbuyer={nonbuyer} total_orders={cust.get('total_orders')}",
        )

        # ------------------------------------------- auth binding + idempotency
        try:
            import httpx as _httpx3

            client.cookies = _httpx3.Cookies()
        except Exception:
            pass
        res = client.post("/api/whatsapp/send", json={"order_number": wg_number or "MM001"})
        check(
            "whatsapp send without token -> 401 (real DB)",
            res.status_code == 401,
            f"{res.status_code} {res.text[:120]}",
        )
        res = client.post(
            "/api/whatsapp/send",
            json={"order_number": wg_number},
            headers={"Authorization": f"Bearer {nonbuyer_token}"},
        )
        check(
            "whatsapp send for someone else's order -> 403",
            res.status_code == 403,
            f"{res.status_code} {res.text[:120]}",
        )
        res = client.get("/api/auth/me", headers=buyer_headers)
        me = res.json() if res.status_code == 200 else {}
        check(
            "/auth/me identifies buyer phone",
            res.status_code == 200 and me.get("kind") == "customer" and me.get("phone") == "9812345670",
            f"{res.status_code} {me}",
        )

        # Idempotent COD replay: same key -> same order, stock untouched.
        idem_payload = {
            "order": {
                "phone": "9812345670",
                "customer_name": "Smoke Buyer",
                "flat_no": "101",
                "alt_phone": None,
                "email": None,
                "packing_note": None,
                "community_id": ids["community_id"],
                "block_id": ids["block_id"],
                "community_name": "Smoke Valley",
                "block_name": "Tower 1",
                "total": 1020,
            },
            "items": [
                {
                    "product_id": product_id,
                    "product_name": "Smoke Mutton",
                    "unit": "500g",
                    "price": 1,
                    "quantity": 4,
                }
            ],
            "idempotency_key": "smoke-idem-key-1",
        }
        res1 = client.post("/api/orders/place", json=idem_payload, headers=buyer_headers)
        first_number = res1.json().get("orderNumber", "") if res1.status_code == 200 else ""
        stock_after_first = asyncio.run(
            _scalar("SELECT stock FROM products WHERE id = $1::uuid", product_id)
        )
        res2 = client.post("/api/orders/place", json=idem_payload, headers=buyer_headers)
        second_number = res2.json().get("orderNumber", "") if res2.status_code == 200 else ""
        stock_after_second = asyncio.run(
            _scalar("SELECT stock FROM products WHERE id = $1::uuid", product_id)
        )
        check(
            "COD idempotency replay returns same order, stock deducted once",
            res1.status_code == 200
            and res2.status_code == 200
            and bool(first_number)
            and first_number == second_number
            and stock_after_first is not None
            and stock_after_second is not None
            and float(stock_after_first) == float(stock_after_second),
            f"{res1.status_code}/{res2.status_code} {first_number} {second_number} stock={stock_after_first}->{stock_after_second}",
        )

        rl_count = asyncio.run(_scalar("SELECT COUNT(*) FROM rate_limits"))
        check(
            "rate_limits table records hits (DB-backed throttling)",
            rl_count is not None and int(rl_count) >= 1,
            f"count={rl_count}",
        )

    passed = sum(1 for ok, _, _ in results if ok)
    for ok, label, detail in results:
        print(f"{'PASS' if ok else 'FAIL'}  {label}" + (f"  [{detail}]" if not ok and detail else ""))
    print(f"\n{passed}/{len(results)} passed (real DB: smoke)")
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
