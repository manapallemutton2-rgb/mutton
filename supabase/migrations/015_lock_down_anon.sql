-- 015_lock_down_anon.sql
-- Locks down what a website visitor (anon key, visible in browser devtools)
-- can do directly against the database.
--
-- Rule used here: the browser only ever READS these tables. Every write goes
-- through a server function that uses the service-role key, which bypasses
-- RLS. Verified against the code before revoking:
--   * orders / order_items insert  -> placeCodOrder, placePaidOrder,
--                                      createRazorpayOrder, webhook (all .server.ts)
--   * deduct_product_stock RPC     -> razorpay.server.ts (service role)
--   * product-images uploads       -> upload-image.server.ts (service role)
--   * settings / site_visitors     -> admin-operations.server.ts (service role)
-- Client code only does: settings.select, orders.select, products.select,
-- categories/communities/blocks/subcategories.select — all kept.

-- ─────────────────────────────────────────────────────────────────────
-- 1. Orders: nobody may create/fake orders from the browser.
--    (Before: anon had GRANT INSERT + policy "orders insert" WITH CHECK (true),
--     so any visitor could inject junk orders that hit the admin buzzer,
--     stats and revenue numbers.)
-- ─────────────────────────────────────────────────────────────────────
REVOKE INSERT, UPDATE, DELETE ON public.orders FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.order_items FROM anon;
DROP POLICY IF EXISTS "orders insert" ON public.orders;
DROP POLICY IF EXISTS "order_items insert" ON public.order_items;

-- Customer "Previous Orders" keeps working: SELECT is untouched.

-- ─────────────────────────────────────────────────────────────────────
-- 2. Inventory: only the service role may move stock.
--    (Before: GRANT EXECUTE ON deduct_product_stock TO anon let anyone
--     zero out a product's stock from the browser console.)
-- ─────────────────────────────────────────────────────────────────────
REVOKE EXECUTE ON FUNCTION public.deduct_product_stock(uuid, numeric) FROM anon;
REVOKE EXECUTE ON FUNCTION public.restore_product_stock(uuid, numeric) FROM anon;

-- ─────────────────────────────────────────────────────────────────────
-- 3. Settings: the feature flags (orders_open, maintenance_mode) are
--    readable by the site, writable only by the admin server functions.
-- ─────────────────────────────────────────────────────────────────────
REVOKE INSERT, UPDATE, DELETE ON public.settings FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.site_visitors FROM anon;

-- ─────────────────────────────────────────────────────────────────────
-- 4. Product images: public bucket stays readable (cards need the photos),
--    but only admins may upload/replace/delete — and they do it through
--    adminUploadImage (service role).
-- ─────────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "product-images insert anon" ON storage.objects;
DROP POLICY IF EXISTS "product-images update anon" ON storage.objects;
DROP POLICY IF EXISTS "product-images delete anon" ON storage.objects;
