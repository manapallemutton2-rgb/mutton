-- Shop UPI ID for per-bill COD scan-to-pay QR codes.
--
-- COD thermal slips and the A4 COD section print a QR encoding
-- upi://pay?pa=<upi_id>&am=<order total> so the customer can scan and
-- pay the exact amount instead of cash. Empty (default) = no QR is
-- printed. Set the real value in Admin -> Settings after deploying.
--
-- Run once against the live database (safe to re-run):
--   psql "$DATABASE_URL" -f backend/sql/009_upi_id.sql

INSERT INTO settings (key, value) VALUES ('upi_id', '')
ON CONFLICT (key) DO NOTHING;
