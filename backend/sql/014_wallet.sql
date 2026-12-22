-- Wallet + wallet-spend WhatsApp OTP.
--
-- Run once against an existing live database (safe to re-run; every
-- statement is idempotent). Fresh installs already get all of this from
-- 001_schema.sql — this file exists so the live `orders` table, which
-- predates the wallet_paid column, is upgraded in place:
--   psql "$DATABASE_URL" -f backend/sql/014_wallet.sql

ALTER TABLE orders ADD COLUMN IF NOT EXISTS wallet_paid NUMERIC NOT NULL DEFAULT 0;

-- Wallet starts OFF on existing databases too; the admin turns it on
-- from Admin > Settings when ready. Missing row also means OFF.
INSERT INTO settings (key, value) VALUES ('wallet_enabled', 'false')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS wallets (
  phone TEXT PRIMARY KEY,
  balance NUMERIC NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  type TEXT NOT NULL,
  order_number TEXT,
  razorpay_payment_id TEXT,
  note TEXT,
  balance_after NUMERIC NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_phone_created
  ON wallet_transactions (phone, created_at DESC);

CREATE TABLE IF NOT EXISTS wallet_topups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  razorpay_order_id TEXT NOT NULL,
  razorpay_payment_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_wallet_topups_razorpay_order_id
  ON wallet_topups (razorpay_order_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_wallet_topups_idempotency_key
  ON wallet_topups (idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS wallet_otp_challenges (
  phone TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
