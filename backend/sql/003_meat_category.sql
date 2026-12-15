-- "Meat" storefront grouping: mutton + chicken + fish + prawns.
--
-- Products keep their own category; the shop home shows this single Meat
-- card instead of the four member cards, and the Meat page lists every
-- member's products under its own heading. This row only supplies Meat's
-- name, image and home-screen position — all three stay editable in
-- Admin -> Categories. Priority starts at the earliest member's slot so
-- the card lands where the first meat category used to be.
--
-- Run once against the live database (safe to re-run):
--   psql "$DATABASE_URL" -f backend/sql/003_meat_category.sql

INSERT INTO categories (name, slug, image_url, priority)
SELECT
  'Meat',
  'meat',
  '/mutton.avif',
  COALESCE(
    (SELECT MIN(priority) FROM categories
      WHERE slug IN ('mutton', 'chicken', 'fish', 'prawns')),
    1
  )
ON CONFLICT (slug) DO NOTHING;
