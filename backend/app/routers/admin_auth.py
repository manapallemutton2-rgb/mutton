"""Admin login (port of `legacy/src/lib/admin-auth.server.ts`).

Now issues a signed session token on success — the browser used to just write
``"admin"`` into localStorage, which anybody could forge.
"""

from __future__ import annotations

import hmac
import logging

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from ..auth import ADMIN, ADMIN_TTL_SECONDS, issue_token, set_token_cookie
from ..config import env
from ..ratelimit import client_key, record_failure, reset, retry_after

log = logging.getLogger("admin-auth")

router = APIRouter(prefix="/api/admin", tags=["admin-auth"])


def _safe_compare(a: str, b: str) -> bool:
    # Compare both regardless of length so the response time does not reveal
    # which half of the credentials matched.
    a_bytes = a.encode()
    b_bytes = b.encode()
    padded_a = a_bytes.ljust(max(len(a_bytes), len(b_bytes)), b"\0")
    padded_b = b_bytes.ljust(max(len(a_bytes), len(b_bytes)), b"\0")
    return hmac.compare_digest(padded_a, padded_b)


@router.post("/login")
async def admin_login(payload: dict, request: Request) -> dict:
    admin_id = payload.get("adminId")
    password = payload.get("password")
    if not isinstance(admin_id, str) or not isinstance(password, str):
        raise RuntimeError("Invalid credentials format")
    # Nothing legitimate is this long; keeps the padded constant-time compare
    # below bounded whatever the body-size cap allows through.
    if len(admin_id) > 256 or len(password) > 256:
        return {"valid": False, "error": "Invalid credentials format"}

    # Brute-force guard. Answered as a normal `{valid:false}` payload (not a
    # 4xx) so the existing login screen shows the message verbatim.
    key = client_key(request)
    wait = await retry_after(key)
    if wait is not None:
        return {
            "valid": False,
            "error": f"Too many failed attempts. Try again in {int(wait) + 1} seconds.",
        }

    expected_id = env("ADMIN_ID")
    expected_password = env("ADMIN_PASSWORD")

    if not expected_id or not expected_password:
        log.error("ADMIN_ID and ADMIN_PASSWORD environment variables must be set")
        return {"valid": False, "error": "Server configuration error"}

    id_ok = _safe_compare(admin_id, expected_id)
    pw_ok = _safe_compare(password, expected_password)
    if id_ok and pw_ok:
        await reset(key)
        token = issue_token(ADMIN, expected_id, ADMIN_TTL_SECONDS)
        resp = JSONResponse({"valid": True, "token": token})
        set_token_cookie(resp, request, token, ADMIN_TTL_SECONDS)
        return resp

    await record_failure(key)
    return {"valid": False, "error": "Invalid admin credentials"}
