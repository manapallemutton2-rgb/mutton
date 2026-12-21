-- OTP login challenges (only used when OTP_LOGIN_ENABLED=1).
--
-- One live challenge per phone: HMAC-SHA256 of phone:code keyed with
-- the session secret (the raw code is never stored), 10-minute
-- expiry, locked out after 5 wrong attempts (row deleted).
--
-- Run once against the live database (safe to re-run):
--   psql "$DATABASE_URL" -f backend/sql/013_otp_challenges.sql

CREATE TABLE IF NOT EXISTS otp_challenges (
  phone TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
