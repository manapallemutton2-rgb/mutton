-- Up to 3 photos per product.
--
-- `images` is a JSON array of image URLs (max 3, first = primary).
-- `image_url` stays as the synced primary for every existing reader
-- (cards, admin lists, reclamation): writes through the product
-- endpoints always keep the two in step. Existing rows backfill to
-- a one-element array when they have an image.
--
-- Run once against the live database (safe to re-run):
--   psql "$DATABASE_URL" -f backend/sql/010_product_images.sql

ALTER TABLE products ADD COLUMN IF NOT EXISTS images TEXT;

UPDATE products
   SET images = json_build_array(image_url)::text
 WHERE images IS NULL
   AND image_url IS NOT NULL
   AND image_url <> '';
