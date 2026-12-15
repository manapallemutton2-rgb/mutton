"""JS-compatible numeric helpers + pricing (port of `src/lib/pricing.ts`)."""

from __future__ import annotations

import math

PLATFORM_FEE_RATE = 0.02
GST_RATE = 0.05


def js_round(n: float) -> int:
    """`Math.round` semantics (half away from zero), not Python's banker's rounding."""
    if n != n or n in (math.inf, -math.inf):  # NaN / inf
        return 0
    if n >= 0:
        return math.floor(n + 0.5)
    return math.ceil(n - 0.5)


def round2(n: float) -> float:
    """Port of `Math.round(n * 100) / 100`."""
    return js_round(n * 100) / 100


def calculate_price_breakdown(subtotal: float) -> dict[str, float]:
    platform_fee = round2(subtotal * PLATFORM_FEE_RATE)
    gst = round2(subtotal * GST_RATE)
    total = round2(subtotal + platform_fee + gst)
    return {"subtotal": subtotal, "platformFee": platform_fee, "gst": gst, "total": total}


def format_money(n: float) -> str:
    return f"INR {js_round(n)}"
