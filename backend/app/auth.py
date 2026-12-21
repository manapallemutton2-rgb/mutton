"""Signed bearer tokens for admin and customer sessions.

The old app had no server-side session at all: `/api/admin/login` returned
``{valid: true}`` and the browser wrote ``"admin"`` into localStorage, which
everybody could forge. This module issues an HMAC-signed token instead, and the
admin routers refuse any request that does not carry a valid one.

Token format: ``base64url(json payload) . base64url(hmac_sha256(payload))``
— no external dependency, no database round-trip, and it still works with
several uvicorn workers because verification is stateless.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Any

from fastapi import Cookie, Header, HTTPException, Request, Response

from .config import admin_fingerprint, session_secret

ADMIN = "admin"
CUSTOMER = "customer"

# Admin sessions last a working day; customers a week (they re-login rarely).
ADMIN_TTL_SECONDS = 12 * 60 * 60
CUSTOMER_TTL_SECONDS = 7 * 24 * 60 * 60


def _b64encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def _sign(payload: bytes) -> str:
    key = session_secret().encode("utf-8")
    return _b64encode(hmac.new(key, payload, hashlib.sha256).digest())


def issue_token(kind: str, subject: str, ttl_seconds: int, **extra: Any) -> str:
    """Create a signed token for ``kind`` (``admin``/``customer``)."""
    body = {
        "k": kind,
        "s": subject,
        # Floor the expiry at `now + 1` so a zero/negative TTL can never mint a
        # token that is already dead (or, with a clock skew, already valid).
        "exp": int(time.time()) + max(1, ttl_seconds),
        **extra,
    }
    if kind == ADMIN:
        # Ties this token to the admin password in force right now, so changing
        # the password revokes every outstanding session immediately.
        body["pw"] = admin_fingerprint()
    payload = _b64encode(json.dumps(body, separators=(",", ":")).encode("utf-8"))
    return f"{payload}.{_sign(payload.encode('ascii'))}"


def verify_token(token: str | None) -> dict[str, Any] | None:
    """Decode and validate a token. Returns the payload, or ``None``.

    Every failure path returns ``None`` rather than raising: a malformed
    ``Authorization`` header is an authentication failure (401), never a server
    error. Non-ASCII input in particular used to escape as ``UnicodeEncodeError``
    from the base64 encoder and ``TypeError`` from ``compare_digest``, both of
    which turned a 401 into a 500.
    """
    if not token or "." not in token:
        return None
    payload_b64, signature = token.rsplit(".", 1)
    try:
        payload_bytes = payload_b64.encode("ascii")
    except UnicodeEncodeError:
        return None
    try:
        expected = _sign(payload_bytes)
        if not hmac.compare_digest(expected, signature):
            return None
        body = json.loads(_b64decode(payload_b64))
    except (ValueError, TypeError, json.JSONDecodeError):
        return None
    if not isinstance(body, dict):
        return None
    if not isinstance(body.get("exp"), int) or isinstance(body.get("exp"), bool):
        return None
    if body["exp"] < time.time():
        return None
    return body


def _bearer(authorization: str | None) -> str | None:
    if not authorization:
        return None
    scheme, _, value = authorization.partition(" ")
    if scheme.lower() != "bearer" or not value:
        return None
    return value


def extract_token(
    authorization: str | None, cookie_token: str | None = None
) -> str | None:
    """Bearer header first (API clients/tests), then the httpOnly cookie
    the browser logins set — so the web app never needs the token in JS
    storage at all."""
    return _bearer(authorization) or (cookie_token or None)


def set_token_cookie(resp: Response, request: Request, token: str, ttl: int) -> None:
    secure = request.url.scheme == "https" or (
        (request.headers.get("x-forwarded-proto") or "").lower() == "https"
    )
    resp.set_cookie(
        "mm_token",
        token,
        max_age=ttl,
        path="/",
        httponly=True,
        secure=secure,
        samesite="lax",
    )


def clear_token_cookie(resp: Response) -> None:
    resp.delete_cookie("mm_token", path="/")


def require_admin(
    authorization: str | None = Header(default=None),
    mm_token: str | None = Cookie(default=None),
) -> dict[str, Any]:
    """FastAPI dependency: reject the request unless a valid admin token is
    presented. Every mutating admin route declares this.

    Also rejects tokens minted under a *different* admin password: without it a
    password change would leave every already-issued session alive for the rest
    of its 12-hour lifetime, which is exactly the wrong outcome when the
    password is being rotated because it leaked.
    """
    payload = verify_token(extract_token(authorization, mm_token))
    if payload is None or payload.get("k") != ADMIN:
        raise HTTPException(
            status_code=401,
            detail="Admin session required. Please log in again.",
        )
    issued_for = payload.get("pw")
    if not isinstance(issued_for, str) or not hmac.compare_digest(
        issued_for, admin_fingerprint()
    ):
        raise HTTPException(
            status_code=401,
            detail="Admin session required. Please log in again.",
        )
    return payload


def require_customer(
    authorization: str | None = Header(default=None),
    mm_token: str | None = Cookie(default=None),
) -> dict[str, Any]:
    """FastAPI dependency: require a valid customer token (used for order
    history so one phone number cannot read another customer's orders)."""
    payload = verify_token(extract_token(authorization, mm_token))
    if payload is None or payload.get("k") != CUSTOMER:
        raise HTTPException(
            status_code=401,
            detail="Please log in to view your orders.",
        )
    return payload
