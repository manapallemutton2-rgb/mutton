-- Repair: backfill order_items for paid orders created while the
-- jsonb-string bug was live (paid orders inserted with ZERO items,
-- COD unaffected). Items are restored from the still-present staging
-- rows in pending_orders, matched by razorpay_order_id.
--
-- Deliberately does NOT deduct stock retroactively: those goods were
-- delivered long ago; adjust stock manually if counts are off.
-- Safe to re-run: NOT EXISTS guard prevents double inserts.
--
-- Run once against the live database:
--   psql "$DATABASE_URL" -f backend/sql/011_repair_paid_items.sql

INSERT INTO order_items (order_id, product_id, product_name, unit, price, quantity)
SELECT o.id,
       (item->>'product_id')::uuid,
       item->>'product_name',
       item->>'unit',
       (item->>'price')::numeric,
       (item->>'quantity')::numeric
  FROM orders o
  JOIN pending_orders p ON p.razorpay_order_id = o.razorpay_order_id
 CROSS JOIN LATERAL jsonb_array_elements(p.items) AS item
 WHERE o.payment_method = 'razorpay'
   AND jsonb_typeof(p.items) = 'array'
   AND NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id);
