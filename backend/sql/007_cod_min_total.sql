-- Minimum order total for Cash on Delivery.
--
-- COD is offered only when the (server-computed) order total reaches
-- cod_min_total; below it the checkout hides/disables COD with an
-- explanatory note and the COD endpoint rejects the order. The value
-- is a normal setting — change it in SQL (or a future admin control)
-- without a deploy. Online payment is never affected.
--
-- Run once against the live database (safe to re-run):
--   psql "$DATABASE_URL" -f backend/sql/007_cod_min_total.sql

INSERT INTO settings (key, value) VALUES ('cod_min_total', '1000')
ON CONFLICT (key) DO NOTHING;
