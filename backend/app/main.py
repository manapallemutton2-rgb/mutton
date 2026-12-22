"""FastAPI entry point — the only server in the app (no TanStack, no Supabase)."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import db
from .clients import close_http_client
from .config import IMAGE_BUCKET, media_dir, validate_secrets
from .routers import admin_auth, admin_ops, auth, catalog, orders, payments, site, wallet, whatsapp

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
log = logging.getLogger("app")

# Nothing the API legitimately accepts comes close to this. Base64 image uploads
# are the largest payload (10 MB decoded ≈ 14 MB encoded); everything else is a
# small JSON object. Without a cap, `await request.body()` happily buffers an
# attacker-chosen number of gigabytes before any validation runs.
MAX_BODY_BYTES = 16 * 1024 * 1024


def _debug_enabled() -> bool:
    """Docs/OpenAPI are reconnaissance aids — only expose them when asked."""
    from .config import env

    return (env("DEBUG") or "").strip().lower() in {"1", "true", "yes", "on"}


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Refuse to boot on a placeholder/missing secret rather than discover the
    # deployment is wide open after going live.
    validate_secrets()
    await db.open_pool()
    # Cheap connectivity check so a bad DATABASE_URL fails at boot, not on the
    # first customer request.
    try:
        await db.fetchval("SELECT 1")
    except Exception as err:  # noqa: BLE001
        log.error("Database check failed: %s", err)
        raise
    log.info("database pool ready")
    yield
    await db.close_pool()
    await close_http_client()


app = FastAPI(
    title="Manapalle Products API",
    # Swagger is a full map of every admin mutation. Off by default in
    # production; set DEBUG=1 to expose it on a private network.
    docs_url="/api/docs" if _debug_enabled() else None,
    redoc_url=None,
    openapi_url="/api/openapi.json" if _debug_enabled() else None,
    lifespan=lifespan,
)

# Everything is served through nginx on the VPS (which terminates TLS), but
# GZip is still worth it for the JSON responses nginx passes through.
app.add_middleware(GZipMiddleware, minimum_size=1024)


@app.middleware("http")
async def body_size_limit(request: Request, call_next):
    """Reject oversized bodies before they are buffered into memory."""
    declared = request.headers.get("content-length")
    if declared is not None:
        try:
            if int(declared) > MAX_BODY_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={"detail": "Request body too large."},
                )
        except ValueError:
            return JSONResponse(
                status_code=400,
                content={"detail": "Invalid Content-Length header."},
            )
    return await call_next(request)


@app.exception_handler(RuntimeError)
async def runtime_error_handler(request: Request, exc: RuntimeError) -> JSONResponse:
    """Business-rule failures keep the same message the UI used to show."""
    return JSONResponse(status_code=400, content={"detail": str(exc)})


@app.exception_handler(Exception)
async def unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
    # Never echo internals to the client — Postgres/HTTP errors can leak
    # column names, constraints and upstream response bodies.
    log.exception("%s %s failed", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={"detail": "Something went wrong. Please try again."},
    )


@app.get("/api/health")
async def health() -> dict:
    return {"ok": True}


app.include_router(auth.router)
app.include_router(admin_auth.router)
app.include_router(admin_ops.router)
app.include_router(catalog.router)
app.include_router(orders.router)
app.include_router(payments.router)
app.include_router(whatsapp.router)
app.include_router(site.router)
app.include_router(wallet.router)
app.include_router(wallet.admin_router)

# Product images live on disk; nginx serves /media/ directly in production and
# this mount keeps the dev server working.
_bucket = media_dir() / IMAGE_BUCKET
_bucket.mkdir(parents=True, exist_ok=True)
app.mount("/media", StaticFiles(directory=Path(media_dir())), name="media")
