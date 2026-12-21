"""API smoke test that needs no database.

Patches the data layer with stubs and drives the real FastAPI app over HTTP, so
it can run on a laptop, in CI, or before Postgres is even installed. It checks
the things that are easy to break silently:

  * admin login issues a token, and every /api/admin/* mutation rejects
    requests that do not carry one
  * a tampered or expired token is rejected
  * customer login issues a token bound to a phone number, and order history
    refuses to show another number's orders
  * public reads answer without any credentials
  * business-rule failures come back as 400 with the message the UI displays

Run from the backend directory:

    cd backend
    .venv/Scripts/python scripts/smoke_api.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402

from app import db  # noqa: E402

# ---------------------------------------------------------------- stubs
# The lifespan opens a pool and runs `SELECT 1`; nothing else in these tests
# touches real storage, so a couple of stand-ins are enough.

async def _open_pool() -> None:
    return None


async def _close_pool() -> None:
    return None


async def _fetchval(sql: str, *args):
    if "SELECT 1" in sql:
        return 1
    if "orders_open" in sql:
        return "true"
    if "COUNT(*)" in sql:
        return 0
    if "SELECT 1 FROM orders" in sql:
        return None  # order number unknown to the WhatsApp check
    return None


async def _fetch(sql: str, *args):
    if "FROM settings" in sql:
        return [{"key": "orders_open", "value": "true"}]
    return []


async def _fetchrow(sql: str, *args):
    return None


async def _execute(sql: str, *args):
    return "DELETE 0"


db.open_pool = _open_pool          # type: ignore[assignment]
db.close_pool = _close_pool        # type: ignore[assignment]
db.fetchval = _fetchval            # type: ignore[assignment]
db.fetch = _fetch                  # type: ignore[assignment]
db.fetchrow = _fetchrow            # type: ignore[assignment]
db.execute = _execute              # type: ignore[assignment]

from app.main import app  # noqa: E402

ADMIN_ID = "smoke-admin"
# >= 16 chars and not a placeholder: `validate_secrets()` refuses to boot the
# app otherwise, and these tests go through the real lifespan.
ADMIN_PASSWORD = "smoke-password-0123"
SESSION_SECRET = "smoke-session-secret-that-is-definitely-long-enough-0123456789"

import app.config as config  # noqa: E402
import app.routers.admin_auth as admin_auth_mod  # noqa: E402

_fake_env = lambda name, default=None: {  # noqa: E731
    "ADMIN_ID": ADMIN_ID,
    "ADMIN_PASSWORD": ADMIN_PASSWORD,
    "SESSION_SECRET": SESSION_SECRET,
}.get(name, default)

# `config.env` is looked up globally by session_secret()/require(); admin_auth
# imported `env` into its own namespace, so that one needs patching too.
config.env = _fake_env  # type: ignore[assignment]
admin_auth_mod.env = _fake_env  # type: ignore[assignment]

# ---------------------------------------------------------------- runner

results: list[tuple[bool, str, str]] = []


def check(label: str, ok: bool, detail: str = "") -> None:
    results.append((ok, label, detail))


def main() -> int:
    with TestClient(app) as client:
        # ---------------------------------------------------- admin login
        res = client.post("/api/admin/login", json={"adminId": "nope", "password": "nope"})
        body = res.json()
        check(
            "admin login rejects bad credentials",
            res.status_code == 200 and body.get("valid") is False,
            f"{res.status_code} {body}",
        )

        res = client.post(
            "/api/admin/login", json={"adminId": ADMIN_ID, "password": ADMIN_PASSWORD}
        )
        body = res.json()
        token = body.get("token")
        check(
            "admin login returns a signed token",
            body.get("valid") is True and isinstance(token, str) and "." in token,
            f"{res.status_code} keys={sorted(body)}",
        )

        # ------------------------------------------------- admin guard
        # Login set an httpOnly cookie on this client; drop it so the
        # "no token" checks below really send no credentials.
        try:
            import httpx as _httpx

            client.cookies = _httpx.Cookies()
        except Exception:
            pass
        res = client.post("/api/admin/orders/delete-all", json={})
        check(
            "admin mutation without a token -> 401",
            res.status_code == 401,
            f"{res.status_code} {res.text[:80]}",
        )

        res = client.post(
            "/api/admin/orders/delete-all",
            json={},
            headers={"Authorization": "Bearer not.a.real.token"},
        )
        check(
            "admin mutation with a forged token -> 401",
            res.status_code == 401,
            f"{res.status_code}",
        )

        payload, signature = token.rsplit(".", 1)
        tampered = f"{payload}x.{signature}"
        res = client.post(
            "/api/admin/orders/delete-all",
            json={},
            headers={"Authorization": f"Bearer {tampered}"},
        )
        check(
            "admin mutation with a tampered token -> 401",
            res.status_code == 401,
            f"{res.status_code}",
        )

        # A *customer* token must not open admin routes.
        cust = client.post("/api/auth/login", json={"name": "A", "phone": "9876543210"}).json()
        res = client.post(
            "/api/admin/orders/delete-all",
            json={},
            headers={"Authorization": f"Bearer {cust.get('token')}"},
        )
        check(
            "customer token cannot call admin routes",
            res.status_code == 401,
            f"{res.status_code}",
        )

        res = client.post(
            "/api/admin/settings/update",
            json={"key": "orders_open", "value": "false"},
            headers={"Authorization": f"Bearer {token}"},
        )
        check(
            "admin mutation with a valid token succeeds",
            res.status_code == 200 and res.json().get("success") is True,
            f"{res.status_code} {res.text[:80]}",
        )

        # ----------------------------------------------- customer login
        res = client.post("/api/auth/login", json={"name": "", "phone": "123"})
        check(
            "customer login rejects an invalid phone",
            res.status_code == 400,
            f"{res.status_code} {res.text[:80]}",
        )

        res = client.post("/api/auth/login", json={"name": "Ravi", "phone": "+91 98765 43210"})
        body = res.json()
        customer_token = body.get("token")
        check(
            "customer login normalises the phone and returns a token",
            body.get("phone") == "9876543210" and isinstance(customer_token, str),
            f"{res.status_code} {body}",
        )

        try:
            import httpx as _httpx

            client.cookies = _httpx.Cookies()
        except Exception:
            pass
        res = client.get("/api/orders/history?phone=9876543210")
        check(
            "order history without a token -> 401",
            res.status_code == 401,
            f"{res.status_code}",
        )

        res = client.get(
            "/api/orders/history?phone=1111111111",
            headers={"Authorization": f"Bearer {customer_token}"},
        )
        check(
            "order history for someone else's phone -> 403",
            res.status_code == 403,
            f"{res.status_code} {res.text[:80]}",
        )

        res = client.get(
            "/api/orders/history?phone=9876543210",
            headers={"Authorization": f"Bearer {customer_token}"},
        )
        check(
            "order history for the token's own phone -> 200",
            res.status_code == 200 and res.json() == {"orders": []},
            f"{res.status_code} {res.text[:80]}",
        )

        # ------------------------------------------------- public reads
        for path in ("/api/health", "/api/settings", "/api/products", "/api/categories"):
            res = client.get(path)
            check(f"public GET {path} needs no credentials", res.status_code == 200,
                  f"{res.status_code} {res.text[:60]}")

        # ----------------------------------------------- error hygiene
        res = client.post(
            "/api/orders/place",
            json={},
            headers={"Authorization": f"Bearer {customer_token}"},
        )
        check(
            "bad order payload -> 400 with a message",
            res.status_code == 400 and "detail" in res.json(),
            f"{res.status_code} {res.text[:80]}",
        )

        res = client.get("/api/definitely-not-a-route")
        check("unknown route -> 404", res.status_code == 404, f"{res.status_code}")

        # ------------------------------------------------ hardening checks
        auth = {"Authorization": f"Bearer {token}"}

        # delete-all is total and irreversible: the API must demand the phrase,
        # not trust whatever confirm dialog the caller's UI showed.
        res = client.post("/api/admin/orders/delete-all", json={}, headers=auth)
        check(
            "delete-all without the confirmation phrase -> 400",
            res.status_code == 400,
            f"{res.status_code} {res.text[:80]}",
        )

        # Rotating the admin password must kill outstanding sessions at once,
        # not leave them valid for the rest of their 12-hour lifetime.
        _real_env = _fake_env

        def _rotated(name, default=None):  # noqa: ANN001
            if name == "ADMIN_PASSWORD":
                return "a-completely-different-password"
            return _real_env(name, default)

        config.env = _rotated  # type: ignore[assignment]
        try:
            res = client.post(
                "/api/admin/settings/update",
                json={"key": "orders_open", "value": "true"},
                headers=auth,
            )
            check(
                "changing the admin password revokes outstanding tokens",
                res.status_code == 401,
                f"{res.status_code} {res.text[:80]}",
            )
        finally:
            config.env = _real_env  # type: ignore[assignment]

        res = client.get("/api/admin/order-items", headers=auth)
        check(
            "admin order-items without order_ids -> empty (no full-table dump)",
            res.status_code == 200 and res.json() == [],
            f"{res.status_code} {res.text[:80]}",
        )

        res = client.get("/api/admin/order-items?order_ids=not-a-uuid", headers=auth)
        check(
            "admin order-items rejects malformed ids -> empty, not 500",
            res.status_code == 200 and res.json() == [],
            f"{res.status_code} {res.text[:80]}",
        )

        res = client.post(
            "/api/admin/products/update",
            json={"id": "not-a-uuid", "updates": {"active": True}},
            headers=auth,
        )
        check(
            "admin product update with a malformed id -> 400, not 500",
            res.status_code == 400,
            f"{res.status_code} {res.text[:80]}",
        )

        res = client.post(
            "/api/admin/products/update",
            json={"id": "11111111-1111-1111-1111-111111111111", "updates": {"active": "yes"}},
            headers=auth,
        )
        check(
            "admin product update rejects a non-boolean active flag",
            res.status_code == 400,
            f"{res.status_code} {res.text[:80]}",
        )

        res = client.post(
            "/api/admin/products/update",
            json={
                "id": "11111111-1111-1111-1111-111111111111",
                "updates": {"image_url": "javascript:alert(1)"},
            },
            headers=auth,
        )
        check(
            "admin product update rejects a javascript: image url",
            res.status_code == 400,
            f"{res.status_code} {res.text[:80]}",
        )

        # The WhatsApp endpoint used to take the whole message and the
        # destination number from the request body — a public spam gateway.
        res = client.post(
            "/api/whatsapp/send",
            json={"order_number": "no-such-order"},
            headers={"Authorization": f"Bearer {customer_token}"},
        )
        check(
            "whatsapp send for an unknown order -> 400",
            res.status_code == 400,
            f"{res.status_code} {res.text[:80]}",
        )

        res = client.post(
            "/api/whatsapp/send",
            json={"order_number": "x'; DROP TABLE orders;--"},
            headers={"Authorization": f"Bearer {customer_token}"},
        )
        check(
            "whatsapp send with a hostile order number -> 400",
            res.status_code == 400,
            f"{res.status_code} {res.text[:80]}",
        )

        # Auth binding (post-audit): order number alone must never be
        # enough for paid sends or order placement.
        try:
            import httpx as _httpx2

            client.cookies = _httpx2.Cookies()
        except Exception:
            pass
        res = client.post("/api/whatsapp/send", json={"order_number": "MM001"})
        check(
            "whatsapp send without a token -> 401",
            res.status_code == 401,
            f"{res.status_code} {res.text[:80]}",
        )
        res = client.post("/api/orders/place", json={"order": {}, "items": []})
        check(
            "COD place without a token -> 401",
            res.status_code == 401,
            f"{res.status_code} {res.text[:80]}",
        )
        res = client.post("/api/payments/create-order", json={"order": {}, "items": []})
        check(
            "razorpay create without a token -> 401",
            res.status_code == 401,
            f"{res.status_code} {res.text[:80]}",
        )
        res = client.get("/api/auth/me")
        check(
            "/auth/me without a token -> 401",
            res.status_code == 401,
            f"{res.status_code} {res.text[:80]}",
        )
        res = client.get(
            "/api/auth/me", headers={"Authorization": f"Bearer {customer_token}"}
        )
        me = res.json() if res.status_code == 200 else {}
        check(
            "/auth/me with customer token identifies the phone",
            res.status_code == 200 and me.get("kind") == "customer" and me.get("phone") == "9876543210",
            f"{res.status_code} {me}",
        )

        # Settings used to be dumped wholesale to anonymous clients.
        res = client.get("/api/settings")
        keys = set(res.json()) if res.status_code == 200 else set()
        check(
            "public settings only exposes the allow-list",
            res.status_code == 200 and keys <= {"orders_open", "maintenance_mode",
                                                 "maintenance_message", "site_visits",
                                                 "popup_posters", "shop_whatsapp_number"},
            f"{res.status_code} {sorted(keys)}",
        )

        # ------------------------------------------------------ rate limits
        # Cheap public POSTs must be bounded. Deliberately last: it spends the
        # visitor budget so nothing after it depends on that counter.
        from app import ratelimit as _ratelimit  # noqa: PLC0415

        _ratelimit.reset_all()
        statuses = [
            client.post("/api/site/visitor", json={"visitorId": f"smoke{i:02d}abcdefgh"})
            .status_code
            for i in range(12)
        ]
        check(
            "site/visitor is throttled",
            429 in statuses,
            f"{statuses}",
        )

        _ratelimit.reset_all()

    passed = sum(1 for ok, _, _ in results if ok)
    for ok, label, detail in results:
        print(f"  {'PASS' if ok else 'FAIL'}  {label}" + ("" if ok else f"   [{detail}]"))
    print(f"\n{passed}/{len(results)} passed")
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
