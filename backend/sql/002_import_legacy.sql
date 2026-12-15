-- ============================================================================
-- Manapalle Products — one-off import of the legacy Supabase data
--
-- The *_rows.sql files under legacy/ are pg_dump exports of the old database.
-- They hold real customer names, phone numbers and delivery addresses, so they
-- are gitignored: they exist only on this server and are deleted once the
-- import has been verified.
--
-- Apply ONCE with:
--
--     set -a; . /var/www/manapalle/.env; set +a
--     sudo -u manapalle psql "$DATABASE_URL" \
--          -v ON_ERROR_STOP=1 -f /var/www/manapalle/backend/sql/002_import_legacy.sql
--
-- The whole file runs inside one transaction: either every table lands or the
-- database is left exactly as it was. ON_ERROR_STOP makes psql abort on the
-- first failure instead of carrying on with a half-loaded database.
--
-- Running it a second time after a success will report duplicate keys and
-- change nothing - that is expected, and it is harmless (the transaction
-- rolls back).
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

-- ============================================================ clear the demo
-- 001_schema.sql seeds a few placeholder rows so a brand-new database is not
-- empty. They are not real data, and nothing references them yet: this runs
-- before any of the exported rows arrive.

-- Any order already in the database was placed while verifying the deploy, so
-- it goes too - the real history arrives from the dumps below.
DELETE FROM order_items;
DELETE FROM orders;

DELETE FROM blocks
WHERE community_id IN (
  SELECT id FROM communities WHERE name IN ('Green Valley', 'Sunrise Heights')
);

DELETE FROM communities
WHERE name IN ('Green Valley', 'Sunrise Heights');

DELETE FROM products
WHERE (name, unit, price) IN (
  ('Chicken (Curry Cut)', 'kg',   260),
  ('Chicken (Boneless)',  'kg',   380),
  ('Mutton',              'kg',   780),
  ('Fish (Rohu)',         'kg',   300),
  ('Prawns',              'kg',   550),
  ('Eggs',                'dozen', 90)
);

-- The seeded settings are placeholders; your exported values replace them.
DELETE FROM settings
WHERE key IN ('maintenance_mode', 'maintenance_message', 'orders_open');

-- ============================================================== load the data
-- Parents before children: communities -> blocks -> products -> orders ->
-- order_items.

\ir legacy/communities_rows.sql
\ir legacy/blocks_rows.sql
\ir legacy/products_rows.sql
\ir legacy/orders_rows.sql
\ir legacy/order_items_rows.sql
\ir legacy/settings_rows.sql
\ir legacy/site_visitors_rows.sql

-- store_settings_rows.sql is deliberately NOT loaded. That table no longer
-- exists: its is_live flag is now settings.orders_open, which the dump above
-- already carries.

-- ================================================================ categories
-- The old categories table was never exported, so derive one from the category
-- values your products actually use. The schema already seeded mutton,
-- chicken, fish, prawns, eggs and others; this only adds the missing ones.

INSERT INTO categories (name, slug)
SELECT initcap(replace(c.category, '-', ' ')), c.category
FROM (
  SELECT DISTINCT category FROM products
  WHERE category IS NOT NULL AND btrim(category) <> ''
) AS c(category)
WHERE NOT EXISTS (
  SELECT 1 FROM categories WHERE categories.slug = c.category
)
ON CONFLICT (slug) DO NOTHING;

-- ============================================================ order sequence
-- The trigger mints 'MM' || LPAD(nextval('order_number_seq'), 3, '0'). The
-- imported orders reach MM841, so the sequence must start past that or the
-- next order placed would collide with an existing order_number.

SELECT setval(
  'order_number_seq',
  GREATEST(
    COALESCE(
      (SELECT MAX(substring(order_number FROM 3)::int)
         FROM orders
         WHERE order_number ~ '^MM[0-9]+$'),
      0),
    1)
);

COMMIT;

-- ================================================================== verify
\echo ''
\echo '=== row counts after import ==='
SELECT 'communities' AS table_name, count(*) AS rows FROM communities
UNION ALL SELECT 'blocks',       count(*) FROM blocks
UNION ALL SELECT 'categories',   count(*) FROM categories
UNION ALL SELECT 'products',     count(*) FROM products
UNION ALL SELECT 'orders',       count(*) FROM orders
UNION ALL SELECT 'order_items',  count(*) FROM order_items
UNION ALL SELECT 'settings',     count(*) FROM settings
UNION ALL SELECT 'site_visitors',count(*) FROM site_visitors
ORDER BY table_name;

\echo ''
\echo '=== order number sequence ==='
SELECT last_value AS next_number_will_be FROM order_number_seq;
