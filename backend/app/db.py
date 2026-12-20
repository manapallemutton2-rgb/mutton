"""Async PostgreSQL access layer.

Replaces the hand-rolled Supabase/PostgREST client that used to live in
`supabase_client.py`. One pooled `asyncpg` connection pool per process, opened
in the FastAPI lifespan.

Two type codecs are installed on every connection so rows come back shaped the
way the old PostgREST responses were — and, more importantly, shaped the way
`JSONResponse` can actually serialise:

  * ``numeric`` -> float   (PostgREST returned JSON numbers; asyncpg would
                            otherwise hand back ``Decimal``, which the JSON
                            encoder rejects)
  * ``uuid``    -> str     (``uuid.UUID`` is not JSON serialisable either)
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Any, AsyncIterator, Iterable, Sequence

import asyncpg

from .config import database_url

_pool: asyncpg.Pool | None = None


def _encode_numeric(value: Any) -> str:
    """Text-format encoder for ``numeric``.

    ``set_type_codec`` defaults to the ``text`` format, so the encoder has to
    hand back a ``str`` — that is what asyncpg puts on the wire. Passing
    ``encoder=float`` looked equivalent but returned a float, and every INSERT
    carrying a numeric column died with ``expected str, got float``. Reads were
    unaffected, which is why prices came back fine while placing an order 500'd.

    Floats go through ``format(v, "f")`` because ``str(1e21)`` is ``1e+21``
    and PostgreSQL's numeric parser rejects scientific notation.
    """
    if isinstance(value, float):
        return format(value, "f")
    return str(value)


async def _init_connection(conn: asyncpg.Connection) -> None:
    await conn.set_type_codec(
        "numeric", encoder=_encode_numeric, decoder=float, schema="pg_catalog"
    )
    await conn.set_type_codec(
        "uuid", encoder=str, decoder=str, schema="pg_catalog"
    )


async def open_pool() -> None:
    """Create the shared pool. Called once from the FastAPI lifespan."""
    global _pool
    if _pool is not None:
        return
    _pool = await asyncpg.create_pool(
        dsn=database_url(),
        min_size=2,
        max_size=10,
        command_timeout=30,
        server_settings={"application_name": "manapalle-api"},
        init=_init_connection,
    )


async def close_pool() -> None:
    global _pool
    if _pool is None:
        return
    pool, _pool = _pool, None
    await pool.close()


def _get_pool() -> asyncpg.Pool:
    if _pool is None:
        raise RuntimeError("Database pool is not open (lifespan did not run?).")
    return _pool


@asynccontextmanager
async def transaction() -> AsyncIterator[asyncpg.Connection]:
    """Run a block of statements atomically.

    Used by the payment flow so "claim the staging row" and "insert the paid
    order" commit together — a crash between the two used to leave money
    captured with no order and a webhook stuck returning 500.
    """
    async with _get_pool().acquire() as conn:
        async with conn.transaction():
            yield conn


# --------------------------------------------------------------- query helpers


async def fetch(sql: str, *args: Any) -> list[dict[str, Any]]:
    """Run a query and return every row as a plain dict."""
    rows = await _get_pool().fetch(sql, *args)
    return [dict(row) for row in rows]


async def fetchrow(sql: str, *args: Any) -> dict[str, Any] | None:
    """Run a query and return the first row as a dict, or ``None``."""
    row = await _get_pool().fetchrow(sql, *args)
    return dict(row) if row is not None else None


async def fetchval(sql: str, *args: Any) -> Any:
    """Run a query and return the first column of the first row."""
    return await _get_pool().fetchval(sql, *args)


async def execute(sql: str, *args: Any) -> str:
    """Run a statement (INSERT/UPDATE/DELETE) and return the status tag."""
    return await _get_pool().execute(sql, *args)


async def executemany(sql: str, args: Iterable[Sequence[Any]]) -> None:
    """Run one statement for each argument tuple."""
    await _get_pool().executemany(sql, list(args))


# ------------------------------------------------------------------ jsonb help


def to_jsonb(value: Any) -> str:
    """Serialise a Python value for a ``jsonb`` parameter."""
    import json

    return json.dumps(value, ensure_ascii=False)


def from_jsonb(value: Any) -> Any:
    """Decode a ``jsonb`` column value.

    This pool registers no json/jsonb codec (see ``_init_connection``),
    so asyncpg returns jsonb columns as raw JSON TEXT, not Python
    objects — the previous assumption here is exactly what silently
    dropped paid orders' items (``isinstance(str, list)`` is False).
    Decode strings; pass anything else through unchanged.
    """
    if isinstance(value, str):
        import json

        try:
            return json.loads(value)
        except (ValueError, TypeError):
            return value
    return value
