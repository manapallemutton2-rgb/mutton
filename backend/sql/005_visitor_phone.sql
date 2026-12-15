-- Link logged-in visitors to their browser visits.
--
-- site_visitors rows are anonymous browser ids minted client-side, so
-- the visit count can be inflated by anyone. When a logged-in visitor
-- pings /api/site/visitor the backend now also stores their mobile
-- number (normalised to 10 digits), making logged-in traffic
-- attributable to a person (visits -> logins -> orders funnel) and
-- historical rows simply keep phone = NULL.
--
-- Run once against the live database (safe to re-run):
--   psql "$DATABASE_URL" -f backend/sql/005_visitor_phone.sql

ALTER TABLE site_visitors ADD COLUMN IF NOT EXISTS phone TEXT;

CREATE INDEX IF NOT EXISTS idx_site_visitors_phone
  ON site_visitors(phone) WHERE phone IS NOT NULL;
