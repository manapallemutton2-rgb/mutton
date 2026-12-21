"""Environment loading for the FastAPI backend.

Reads the repo-root `.env` first (so one file configures both apps) and then
`backend/.env`, which may override individual keys.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

log = logging.getLogger("config")

BACKEND_DIR = Path(__file__).resolve().parents[2]
ROOT_DIR = BACKEND_DIR.parent

load_dotenv(ROOT_DIR / ".env", override=False)
load_dotenv(BACKEND_DIR / ".env", override=True)


def env(name: str, default: str | None = None) -> str | None:
    value = os.environ.get(name)
    if value is None or value == "":
        return default
    return value


def require(name: str) -> str:
    value = env(name)
    if value is None:
        raise RuntimeError(
            f"Missing environment variable: {name}. Set it in .env at the repo root."
        )
    return value


# --------------------------------------------------------------- database


@lru_cache(maxsize=1)
def database_url() -> str:
    """PostgreSQL connection string, e.g.
    ``postgresql://manapalle:secret@127.0.0.1:5432/manapalle``."""
    url = require("DATABASE_URL")
    # asyncpg wants postgresql:// (psycopg-style postgres:// is not accepted).
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    return url


# --------------------------------------------------------------- secrets


@lru_cache(maxsize=1)
def session_secret() -> str:
    """Key used to sign admin/customer session tokens.

    There is deliberately **no fallback**. It used to fall back to
    ``ADMIN_PASSWORD``, which meant the signing key was a low-entropy secret
    that is also handed to the login endpoint — and because anyone can mint a
    valid customer token, an attacker always holds a genuine
    payload/signature pair to offline brute-force it against. Failing loudly at
    boot is strictly safer than quietly signing with a guessable key.
    """
    value = env("SESSION_SECRET")
    if not value:
        raise RuntimeError(
            "SESSION_SECRET is not set. Generate one with "
            "`python -c \"import secrets; print(secrets.token_urlsafe(48))\"` "
            "and put it in .env — it signs every login token."
        )
    # A signing key must be long: it is the only thing standing between an
    # attacker and forging an admin token, and unlike a password it is never
    # typed by a human, so there is no excuse for a short one.
    _reject_placeholder("SESSION_SECRET", value, min_length=32)
    return value


# Values shipped in .env.example. Using one in production would leave the
# deployment open to anyone who has read the repository.
_PLACEHOLDERS = {
    "change-me",
    "change-me-to-a-long-random-string",
    "changeme",
    "secret",
    "change_me",
}


def _reject_placeholder(name: str, value: str, min_length: int = 16) -> None:
    if value.strip().lower() in _PLACEHOLDERS or len(value.strip()) < min_length:
        raise RuntimeError(
            f"{name} is still set to a placeholder or an overly short value "
            f"(minimum {min_length} characters). Set a long random value in "
            f".env before starting the server."
        )


@lru_cache(maxsize=1)
def razorpay_credentials() -> tuple[str, str]:
    key_id = require("RAZORPAY_KEY_ID")
    key_secret = require("RAZORPAY_KEY_SECRET")
    return key_id, key_secret


def admin_fingerprint() -> str:
    """HMAC binding an admin token to the password that issued it.

    Tokens are deliberately stateless, so before this existed an admin password
    change left every already-issued token valid for the rest of its 12-hour
    lifetime — useless if the password was changed *because* it leaked. Embedding
    a fingerprint of the current password (under the signing key) revokes every
    outstanding token the moment the password changes, with no database round
    trip and no cache to invalidate.

    Deliberately not `lru_cache`d: it is one short HMAC, and caching it would
    reintroduce exactly the staleness this exists to remove.
    """
    password = env("ADMIN_PASSWORD") or ""
    return hmac.new(
        session_secret().encode("utf-8"),
        password.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:32]


def validate_secrets() -> None:
    """Fail fast at boot if any secret is missing, a placeholder, or too weak.

    Called once from the FastAPI lifespan. A deployment that starts with
    ``ADMIN_PASSWORD=change-me`` is open to anyone who has read the repo, and
    it is far better to refuse to boot than to discover it after going live.

    A *short but real* admin password only warns: logins are already throttled
    per IP (20 failures / 10 minutes), so online guessing is not the threat,
    and refusing to boot over it would take a working shop down for a nit.
    """
    session_secret()  # raises when unset, placeholder, or under 32 chars

    admin_id = env("ADMIN_ID")
    if not admin_id:
        raise RuntimeError("ADMIN_ID is not set in .env.")

    password = env("ADMIN_PASSWORD")
    if not password:
        raise RuntimeError("ADMIN_PASSWORD is not set in .env.")
    if password.strip().lower() in _PLACEHOLDERS:
        raise RuntimeError(
            "ADMIN_PASSWORD is still the shipped placeholder. Set your own "
            "password in .env before starting the server."
        )
    if len(password.strip()) < 12:
        raise RuntimeError(
            "ADMIN_PASSWORD must be at least 12 characters. "
            "Set a longer one in .env before starting the server."
        )
    if len(password.strip()) < 16:
        log.warning(
            "ADMIN_PASSWORD is only %d characters — 16+ is recommended. "
            "Logins are rate-limited, but a longer password costs nothing.",
            len(password.strip()),
        )

    webhook_secret = env("RAZORPAY_WEBHOOK_SECRET")
    if webhook_secret:
        _reject_placeholder("RAZORPAY_WEBHOOK_SECRET", webhook_secret)
    if env("RAZORPAY_KEY_ID") and not webhook_secret:
        # With Razorpay configured but no webhook secret, every captured
        # payment would 500 at the webhook and never become an order —
        # fail at boot instead of discovering it from paid customers.
        raise RuntimeError(
            "RAZORPAY_WEBHOOK_SECRET is not set in .env while Razorpay keys "
            "are configured. Online payments would never complete."
        )
    if env("RAZORPAY_KEY_ID") and not webhook_secret:
        # With Razorpay configured but no webhook secret, every captured
        # payment would 500 at the webhook and never become an order —
        # fail at boot instead of discovering it from paid customers.
        raise RuntimeError(
            "RAZORPAY_WEBHOOK_SECRET is not set in .env while Razorpay keys "
            "are configured. Online payments would never complete."
        )


# --------------------------------------------------------------- media


@lru_cache(maxsize=1)
def media_dir() -> Path:
    """Directory product images are written to and served from.

    Defaults to ``backend/media``; point it at a mounted volume in production.
    """
    raw = env("MEDIA_DIR")
    path = Path(raw) if raw else (BACKEND_DIR / "media")
    path.mkdir(parents=True, exist_ok=True)
    return path


IMAGE_BUCKET = "product-images"


def image_url_for(file_name: str) -> str:
    """Public URL for an uploaded image (served by FastAPI/nginx)."""
    return f"/media/{IMAGE_BUCKET}/{file_name}"
