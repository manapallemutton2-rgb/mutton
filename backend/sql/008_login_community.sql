-- Community picked at login, shown in the admin Customers tab.
--
-- The login form now asks for the customer's community (list pick, or
-- a typed name under "Others"). Existing login rows are backfilled
-- from their latest order (then latest pending attempt), matched on
-- the last 10 phone digits like everywhere else.
--
-- Run once against the live database (safe to re-run):
--   psql "$DATABASE_URL" -f backend/sql/008_login_community.sql

ALTER TABLE customer_logins ADD COLUMN IF NOT EXISTS community_name TEXT;

UPDATE customer_logins c
   SET community_name = (
         SELECT o.community_name FROM orders o
          WHERE RIGHT(REGEXP_REPLACE(o.phone, '[^0-9]', '', 'g'), 10)
              = RIGHT(REGEXP_REPLACE(c.phone, '[^0-9]', '', 'g'), 10)
          ORDER BY o.created_at DESC
          LIMIT 1
       )
 WHERE c.community_name IS NULL;

UPDATE customer_logins c
   SET community_name = (
         SELECT p.community_name FROM pending_orders p
          WHERE RIGHT(REGEXP_REPLACE(p.phone, '[^0-9]', '', 'g'), 10)
              = RIGHT(REGEXP_REPLACE(c.phone, '[^0-9]', '', 'g'), 10)
          ORDER BY p.created_at DESC
          LIMIT 1
       )
 WHERE c.community_name IS NULL;
