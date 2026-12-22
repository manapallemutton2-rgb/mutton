"""Delivery slot assignment from order time (IST).

Rules (all times IST, admin-editable via Settings):
  * order before the cutoff (default 13:00)  -> SAME DAY evening slot
  * order at/after the cutoff                -> NEXT DAY morning slot

Defaults: cutoff 13:00, morning 06:00-10:00, evening 17:30-19:30.
Stored on the order as a human label ("Today, 5:30 PM – 7:30 PM" /
"Tomorrow, 6:00 AM – 10:00 AM") and shown at checkout, in the admin
Orders list, and in the WhatsApp confirmation text.

IST is a fixed UTC+05:30 (India has no DST), so a plain offset timezone
is exact year-round and needs no tzdata package.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any

from .. import db

IST = timezone(timedelta(hours=5, minutes=30), name="IST")

SETTING_KEYS = (
    "delivery_cutoff",
    "delivery_morning_start",
    "delivery_morning_end",
    "delivery_evening_start",
    "delivery_evening_end",
)

DEFAULTS = {
    "delivery_cutoff": "13:00",
    "delivery_morning_start": "06:00",
    "delivery_morning_end": "10:00",
    "delivery_evening_start": "17:30",
    "delivery_evening_end": "19:30",
}

_TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")


def parse_time(value: Any, fallback: str) -> tuple[int, int]:
    """Parse an 'HH:MM' setting; malformed values fall back to defaults
    (a bad admin edit must never break order placement)."""
    if isinstance(value, str):
        m = _TIME_RE.match(value.strip())
        if m:
            return int(m.group(1)), int(m.group(2))
    h, mnt = fallback.split(":")
    return int(h), int(mnt)


def _fmt_12h(hhmm: tuple[int, int]) -> str:
    h, m = hhmm
    suffix = "AM" if h < 12 else "PM"
    hour = h % 12 or 12
    return f"{hour}:{m:02d} {suffix}"


def compute_slot_label(now_utc: datetime, settings: dict[str, Any]) -> str:
    """Delivery label for an order placed at `now_utc` (aware datetime)."""
    now_ist = now_utc.astimezone(IST)
    cutoff = parse_time(settings.get("delivery_cutoff"), DEFAULTS["delivery_cutoff"])
    morning_start = parse_time(
        settings.get("delivery_morning_start"), DEFAULTS["delivery_morning_start"])
    morning_end = parse_time(
        settings.get("delivery_morning_end"), DEFAULTS["delivery_morning_end"])
    evening_start = parse_time(
        settings.get("delivery_evening_start"), DEFAULTS["delivery_evening_start"])
    evening_end = parse_time(
        settings.get("delivery_evening_end"), DEFAULTS["delivery_evening_end"])

    before_cutoff = (now_ist.hour, now_ist.minute) < cutoff
    if before_cutoff:
        day_label = "Today"
        start, end = evening_start, evening_end
    else:
        day_label = "Tomorrow"
        start, end = morning_start, morning_end
    return f"{day_label}, {_fmt_12h(start)} – {_fmt_12h(end)}"


async def slot_label_for_now() -> str:
    """Fetch the slot settings and label an order placed right now."""
    rows = await db.fetch(
        "SELECT key, value FROM settings WHERE key = ANY($1::text[])",
        list(SETTING_KEYS),
    )
    settings = {r["key"]: r["value"] for r in rows}
    return compute_slot_label(datetime.now(timezone.utc), settings)
