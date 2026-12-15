-- Order lifecycle status + optional contact email.
--
-- fulfillment_status tracks delivery progress (placed -> packed ->
-- out_for_delivery -> delivered, or cancelled). It is separate from
-- the legacy free-form `status` column, whose historical values must
-- stay untouched. Cancelling restores stock in the admin endpoint;
-- COD no-shows previously leaked it permanently.
--
-- email is an OPTIONAL checkout field (NULL when skipped), carried
-- through pending_orders into the final orders row.
--
-- Run once against the live database (safe to re-run):
--   psql "$DATABASE_URL" -f backend/sql/006_order_fields.sql

ALTER TABLE orders ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS fulfillment_status
  TEXT NOT NULL DEFAULT 'placed';
ALTER TABLE pending_orders ADD COLUMN IF NOT EXISTS email TEXT;

CREATE INDEX IF NOT EXISTS idx_orders_fulfillment_status
  ON orders(fulfillment_status);
