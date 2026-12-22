"""Customer wallet ledger: balances, transactions, Razorpay top-ups.

Money in:  Razorpay top-up (customer), admin credit, refund when a
           wallet-paid order is cancelled/deleted by admin.
Money out: full wallet payment of an order at checkout (gated by a
           WhatsApp OTP — see routers/wallet.py and routers/orders.py).

Every mutating helper takes an open connection and locks the wallet row
(`SELECT ... FOR UPDATE`), so concurrent debits/credits for the same phone
serialise inside the caller's transaction and the balance can never go
negative or be double-spent. Balances are always re-read under that lock;
client-supplied amounts are validated here, never trusted.
"""

from __future__ import annotations

import logging
import math
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from .. import db

log = logging.getLogger("wallet")

# Transaction types written to wallet_transactions.type.
TXN_TOPUP = "topup"
TXN_CREDIT = "credit"
TXN_ORDER_PAYMENT = "order_payment"
TXN_REFUND = "refund"

MIN_TOPUP = Decimal("10")
MAX_AMOUNT = Decimal("50000")
_CENT = Decimal("0.01")


async def wallet_enabled() -> bool:
    """Admin on/off switch (Settings tab, key `wallet_enabled`).

    Default OFF: a missing row means disabled, so the wallet only opens
    when the admin explicitly turns it on. Gates customer top-up/OTP and
    wallet checkout; refunds and webhook credits are never gated (money
    already taken must always be able to move).
    """
    value = await db.fetchval("SELECT value FROM settings WHERE key = 'wallet_enabled'")
    return value == "true"


def to_money(value: Any) -> Decimal:
    """Coerce a DB/API numeric to a 2dp Decimal (the pool's numeric codec
    hands back floats; money must never be summed as binary floats)."""
    return Decimal(str(value or 0)).quantize(_CENT, rounding=ROUND_HALF_UP)


def validate_amount(value: Any, label: str = "amount") -> Decimal:
    """Validate a client-supplied rupee amount: a finite, positive number
    within bounds. Booleans are rejected (bool subclasses int)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise RuntimeError(f"Invalid {label}")
    if not math.isfinite(value) or value <= 0:
        raise RuntimeError(f"Invalid {label}")
    amount = to_money(value)
    if amount <= 0 or amount > MAX_AMOUNT:
        raise RuntimeError(f"Invalid {label}")
    return amount


async def _ensure_wallet(conn: Any, phone: str) -> None:
    await conn.execute(
        "INSERT INTO wallets (phone, balance) VALUES ($1, 0) "
        "ON CONFLICT (phone) DO NOTHING",
        phone,
    )


async def lock_balance(conn: Any, phone: str) -> Decimal:
    """Current balance with the wallet row locked for this transaction
    (creates an empty wallet row on first use)."""
    await _ensure_wallet(conn, phone)
    row = await conn.fetchrow(
        "SELECT balance FROM wallets WHERE phone = $1 FOR UPDATE", phone
    )
    return to_money(row["balance"] if row else 0)


async def get_balance(phone: str) -> Decimal:
    value = await db.fetchval(
        "SELECT balance FROM wallets WHERE phone = $1", phone
    )
    return to_money(value)


async def apply_txn(
    conn: Any,
    phone: str,
    amount: Decimal,
    txn_type: str,
    *,
    order_number: str | None = None,
    razorpay_payment_id: str | None = None,
    note: str | None = None,
) -> Decimal:
    """Apply one ledger movement inside the caller's transaction.

    Locks the wallet row, refuses to take the balance below zero, writes
    the balance and the ledger row together. Returns the new balance.
    """
    amount = to_money(amount)
    balance = await lock_balance(conn, phone)
    new_balance = balance + amount
    if new_balance < 0:
        raise RuntimeError("Insufficient wallet balance")
    await conn.execute(
        "UPDATE wallets SET balance = $1, updated_at = now() WHERE phone = $2",
        new_balance,
        phone,
    )
    await conn.execute(
        """
        INSERT INTO wallet_transactions
          (phone, amount, type, order_number, razorpay_payment_id, note, balance_after)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        """,
        phone,
        amount,
        txn_type,
        order_number,
        razorpay_payment_id,
        note,
        new_balance,
    )
    return new_balance


async def credit_topup(razorpay_order_id: str, payment_id: str) -> bool:
    """Credit a captured Razorpay top-up exactly once.

    The claim (pending -> credited) and the ledger credit share one
    transaction, so the browser callback and the webhook racing each other
    can never credit twice. Returns True when the top-up is (now) credited,
    False when no such top-up exists or it is not pending.
    """
    async with db.transaction() as conn:
        topup = await conn.fetchrow(
            "SELECT phone, amount, status FROM wallet_topups "
            "WHERE razorpay_order_id = $1 FOR UPDATE",
            razorpay_order_id,
        )
        if topup is None:
            return False
        if topup["status"] == "credited":
            return True
        # 'failed' is not terminal: Razorpay lets a customer retry payment
        # on the same order after a failed attempt, and that later capture
        # must still credit (this function only runs on captured/verified
        # payments, never on mere creation).
        if topup["status"] not in ("pending", "failed"):
            return False
        await conn.execute(
            "UPDATE wallet_topups SET status = 'credited', razorpay_payment_id = $1 "
            "WHERE razorpay_order_id = $2",
            payment_id,
            razorpay_order_id,
        )
        await apply_txn(
            conn,
            str(topup["phone"]),
            to_money(topup["amount"]),
            TXN_TOPUP,
            razorpay_payment_id=payment_id,
            note="Wallet top-up",
        )
        return True
