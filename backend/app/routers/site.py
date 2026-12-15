"""Site visit / visitor counters.

The old version did a read-modify-write on `settings.site_visits`, which lost
updates under concurrency. Both counters are now a single atomic statement.

Both are unauthenticated and write on every call, so both are throttled: the
visitor id is client-supplied, and without a budget one host could mint
unbounded rows in `site_visitors` and inflate the public count at will.
"""

from __future__ import annotations

import re

from fastapi import APIRouter, Request

from .. import db, ratelimit
from ..ratelimit import client_key

router = APIRouter(prefix="/api/site", tags=["site"])

# Visitor ids come from the browser — keep them short and printable so a
# hostile client cannot grow the table with megabyte-long keys.
VISITOR_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")

# Real shoppers reload; a scraper does not need more than this.
VISIT_LIMIT, VISIT_WINDOW = 30, 60.0
VISITOR_LIMIT, VISITOR_WINDOW = 10, 60.0


@router.post("/visit")
async def record_site_visit(request: Request, payload: dict | None = None) -> dict:
    ratelimit.enforce(
        "site-visit",
        client_key(request),
        VISIT_LIMIT,
        VISIT_WINDOW,
        "Too many requests.",
    )
    value = await db.fetchrow(
        """
        INSERT INTO settings (key, value, updated_at)
        VALUES ('site_visits', '1', now())
        ON CONFLICT (key) DO UPDATE
           SET value = (
                 SELECT CASE
                          WHEN settings.value ~ '^[0-9]+$'
                          THEN ((settings.value::bigint + 1)::text)
                          ELSE '1'
                        END
               ),
               updated_at = now()
        RETURNING value
        """
    )
    try:
        return {"count": int(value["value"]) if value else 1}
    except (TypeError, ValueError, KeyError):
        return {"count": 1}


@router.post("/visitor")
async def record_site_visitor(request: Request, payload: dict) -> dict:
    ratelimit.enforce(
        "site-visitor",
        client_key(request),
        VISITOR_LIMIT,
        VISITOR_WINDOW,
        "Too many requests.",
    )
    visitor_id = payload.get("visitorId")
    if not isinstance(visitor_id, str) or not VISITOR_ID_RE.match(visitor_id):
        raise RuntimeError("Invalid visitor")
    await db.execute(
        """
        INSERT INTO site_visitors (visitor_id, last_seen)
        VALUES ($1, now())
        ON CONFLICT (visitor_id) DO UPDATE SET last_seen = now()
        """,
        visitor_id,
    )
    return {"ok": True}


@router.get("/visitor-count")
async def get_site_visitor_count() -> dict:
    # Cheap but not free (a full COUNT on a growing table); bound it too.
    ratelimit.enforce(
        "site-visitor-count",
        "global",
        120,
        60.0,
        "Too many requests.",
    )
    count = await db.fetchval("SELECT COUNT(*) FROM site_visitors")
    return {"count": int(count or 0)}
