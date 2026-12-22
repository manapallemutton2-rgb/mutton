-- Delivery slot (auto-assigned by order time, IST) stored on orders.
--
-- Run once against an existing live database BEFORE restarting the API
-- (safe to re-run). Fresh installs already get this from 001_schema.sql:
--   psql "$DATABASE_URL" -f backend/sql/015_delivery_slot.sql

ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_slot TEXT;

INSERT INTO settings (key, value) VALUES
  ('delivery_cutoff', '13:00'),
  ('delivery_morning_start', '06:00'),
  ('delivery_morning_end', '10:00'),
  ('delivery_evening_start', '17:30'),
  ('delivery_evening_end', '19:30')
ON CONFLICT (key) DO NOTHING;
