-- Customer login registry: table + backfill for existing databases.
--
-- Logins were never recorded before this migration, so:
--   * everyone who has EVER ordered is backfilled from orders (latest
--     name per phone) — they are correctly excluded from the admin
--     Customers tab's "never ordered" list, and totals stay honest;
--   * people who started checkout but never completed payment are
--     backfilled from pending_orders — genuine follow-up leads.
-- Pure logins who left before checkout in the past were never written
-- anywhere and cannot be recovered; recording starts with this deploy.
--
-- Phones are normalised to their last 10 digits on both sides so
-- +91 / spacing variants cannot split one person in two.
--
-- Run once against the live database (safe to re-run):
--   psql "$DATABASE_URL" -f backend/sql/004_customer_logins.sql

CREATE TABLE IF NOT EXISTS customer_logins (
  phone TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO customer_logins (phone, name, first_seen, last_seen)
SELECT
  RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) AS phone,
  (ARRAY_AGG(customer_name ORDER BY created_at DESC))[1] AS name,
  MIN(created_at),
  MAX(created_at)
FROM orders
WHERE phone IS NOT NULL
  AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) <> ''
GROUP BY RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10)
ON CONFLICT (phone) DO UPDATE
   SET first_seen = LEAST(customer_logins.first_seen, EXCLUDED.first_seen),
       last_seen = GREATEST(customer_logins.last_seen, EXCLUDED.last_seen);

INSERT INTO customer_logins (phone, name, first_seen, last_seen)
SELECT
  RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) AS phone,
  (ARRAY_AGG(customer_name ORDER BY created_at DESC))[1] AS name,
  MIN(created_at),
  MAX(created_at)
FROM pending_orders
WHERE phone IS NOT NULL
  AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) <> ''
GROUP BY RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10)
ON CONFLICT (phone) DO NOTHING;
