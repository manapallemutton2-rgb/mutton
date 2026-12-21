-- Shared rate-limit counters, login-phone registry, idempotency keys,
-- and indexes for the hot admin queries.
--
-- rate_limits: fixed-window counters shared across uvicorn workers
--   (the in-memory limiter made every budget 4x weaker with 4 workers).
-- login_phones: distinct-phone budget for customer login, DB-backed
--   for the same reason.
-- idempotency_key: client-generated key per checkout attempt; a
--   retry with the same key returns the original order/staging row
--   instead of duplicating it (and its stock deduction).
-- Indexes: razorpay_payment_id lookup on every verify; created_at
--   and first_seen for admin lists/daily stats; phone-digits
--   functional index for last-10-digit customer matching.
--
-- Run once against the live database (safe to re-run):
--   psql "$DATABASE_URL" -f backend/sql/012_rate_limits_idempotency.sql

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT NOT NULL,
  key TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  cnt INT NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, key)
);

CREATE TABLE IF NOT EXISTS login_phones (
  ip TEXT NOT NULL,
  phone TEXT NOT NULL,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (ip, phone)
);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_idempotency_key
  ON orders(idempotency_key) WHERE idempotency_key IS NOT NULL;

ALTER TABLE pending_orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_pending_idempotency_key
  ON pending_orders(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_razorpay_payment_id
  ON orders(razorpay_payment_id) WHERE razorpay_payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_phone_digits
  ON orders ((right(regexp_replace(phone, '[^0-9]', '', 'g'), 10)));
CREATE INDEX IF NOT EXISTS idx_site_visitors_first_seen
  ON site_visitors(first_seen DESC);
CREATE INDEX IF NOT EXISTS idx_customer_logins_first_seen
  ON customer_logins(first_seen DESC);
