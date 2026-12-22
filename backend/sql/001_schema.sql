-- ============================================================================
-- Manapalle Products — PostgreSQL schema
--
-- Consolidated from the 14 Supabase migrations that used to live in
-- supabase/migrations/. Supabase is gone: there is no anon/authenticated/
-- service_role, no Row Level Security and no storage bucket. The FastAPI
-- backend is the only client and it authenticates with a database role.
--
-- Apply once with:  psql "$DATABASE_URL" -f backend/sql/001_schema.sql
-- Idempotent: safe to run more than once.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------- communities
CREATE TABLE IF NOT EXISTS communities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- --------------------------------------------------------------------- blocks
CREATE TABLE IF NOT EXISTS blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (community_id, name)
);

-- ------------------------------------------------------------------ categories
CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  image_url TEXT,
  priority INTEGER CHECK (priority IS NULL OR priority >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -------------------------------------------------------------- subcategories
CREATE TABLE IF NOT EXISTS subcategories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_slug TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  priority INTEGER CHECK (priority IS NULL OR priority >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (category_slug, slug)
);

-- ------------------------------------------------------------------ products
CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'kg',
  price NUMERIC(10,2) NOT NULL,
  image_url TEXT,
  images TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  stock NUMERIC(10,2) CHECK (stock IS NULL OR stock >= 0),
  category TEXT NOT NULL DEFAULT 'other',
  subcategory TEXT,
  priority INTEGER DEFAULT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- --------------------------------------------------------------------- orders
-- status / payment_status are free-form TEXT on purpose: the legacy app wrote
-- several historical values and a CHECK would reject them on import.
CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number TEXT UNIQUE NOT NULL,
  phone TEXT NOT NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  flat_no TEXT NOT NULL DEFAULT '',
  alt_phone TEXT DEFAULT '',
  packing_note TEXT,
  community_id UUID REFERENCES communities(id) ON DELETE SET NULL,
  block_id UUID REFERENCES blocks(id) ON DELETE SET NULL,
  community_name TEXT NOT NULL,
  block_name TEXT NOT NULL,
  total NUMERIC(10,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  payment_method TEXT,
  email TEXT,
  fulfillment_status TEXT NOT NULL DEFAULT 'placed',
  idempotency_key TEXT,
  wallet_paid NUMERIC NOT NULL DEFAULT 0,
  delivery_slot TEXT,
  razorpay_order_id TEXT,
  razorpay_payment_id TEXT,
  razorpay_signature TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One payment can never produce two orders. Postgres exempts NULLs, so cash
-- orders without a Razorpay id are unaffected.
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_razorpay_order_id
  ON orders (razorpay_order_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_razorpay_payment_id
  ON orders(razorpay_payment_id) WHERE razorpay_payment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_idempotency_key
  ON orders(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_phone_digits
  ON orders ((right(regexp_replace(phone, '[^0-9]', '', 'g'), 10)));

-- --------------------------------------------------------------- order_items
CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id UUID REFERENCES products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  unit TEXT NOT NULL,
  price NUMERIC(10,2) NOT NULL,
  quantity NUMERIC(10,2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------ settings
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -------------------------------------------------------------- site_visitors
CREATE TABLE IF NOT EXISTS site_visitors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_id TEXT NOT NULL UNIQUE,
  phone TEXT,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------- customer_logins
-- One row per mobile number that has signed in (the login form asks for
-- name + mobile). Powers the admin Customers tab: logins whose number
-- appears on no order are follow-up leads. Existing databases get the
-- table plus backfill from orders/pending_orders via 004.
CREATE TABLE IF NOT EXISTS customer_logins (
  phone TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  community_name TEXT,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_logins_first_seen
  ON customer_logins(first_seen DESC);

CREATE INDEX IF NOT EXISTS idx_site_visitors_first_seen
  ON site_visitors(first_seen DESC);

-- ------------------------------------------------------------ otp challenges
-- Login OTPs (only used when OTP_LOGIN_ENABLED=1): HMAC hashes only,
-- 10-minute expiry, locked after 5 wrong attempts.
CREATE TABLE IF NOT EXISTS otp_challenges (
  phone TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Existing databases (orders created before wallet) get the column here;
-- fresh installs already have it from the CREATE TABLE above.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS wallet_paid NUMERIC NOT NULL DEFAULT 0;

-- --------------------------------------------------------------------- wallet
-- One balance row per customer phone, an append-only ledger, Razorpay
-- top-up stagings, and the WhatsApp OTP challenges that gate spending.
CREATE TABLE IF NOT EXISTS wallets (
  phone TEXT PRIMARY KEY,
  balance NUMERIC NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  type TEXT NOT NULL,
  order_number TEXT,
  razorpay_payment_id TEXT,
  note TEXT,
  balance_after NUMERIC NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_phone_created
  ON wallet_transactions (phone, created_at DESC);

CREATE TABLE IF NOT EXISTS wallet_topups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  razorpay_order_id TEXT NOT NULL,
  razorpay_payment_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_wallet_topups_razorpay_order_id
  ON wallet_topups (razorpay_order_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_wallet_topups_idempotency_key
  ON wallet_topups (idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Wallet-spend OTPs (separate from login OTPs so a login code can never
-- authorise a wallet debit): HMAC hashes only, 10-minute expiry, locked
-- after 5 wrong attempts. Delivered via WhatsApp (wallet_verification).
CREATE TABLE IF NOT EXISTS wallet_otp_challenges (
  phone TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- --------------------------------------------------------------- rate limits
-- Fixed-window counters shared across uvicorn workers (see ratelimit.py).
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT NOT NULL,
  key TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  cnt INT NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, key)
);

-- Distinct-phone budget registry for customer login (see routers/auth.py).
CREATE TABLE IF NOT EXISTS login_phones (
  ip TEXT NOT NULL,
  phone TEXT NOT NULL,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (ip, phone)
);

-- ------------------------------------------------------------- pending_orders
-- Pre-payment staging. Checkout attempts are saved HERE before the customer
-- pays, NOT in orders. This table deliberately has no order_number: failed or
-- abandoned payments never consume an MM number. The real order row is inserted
-- (already "paid") only once payment.captured confirms the money.
CREATE TABLE IF NOT EXISTS pending_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  flat_no TEXT NOT NULL,
  alt_phone TEXT,
  email TEXT,
  packing_note TEXT,
  community_id TEXT,
  block_id TEXT,
  community_name TEXT,
  block_name TEXT,
  total NUMERIC NOT NULL,
  items JSONB NOT NULL,
  razorpay_order_id TEXT NOT NULL,
  payment_status TEXT NOT NULL DEFAULT 'pending',
  razorpay_payment_id TEXT,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_orders_razorpay_order_id
  ON pending_orders (razorpay_order_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pending_idempotency_key
  ON pending_orders(idempotency_key) WHERE idempotency_key IS NOT NULL;

-- ------------------------------------------------------- order number trigger
CREATE SEQUENCE IF NOT EXISTS order_number_seq START 1;

CREATE OR REPLACE FUNCTION generate_order_number()
RETURNS TRIGGER AS $$
BEGIN
  NEW.order_number := 'MM' || LPAD(nextval('order_number_seq')::TEXT, 3, '0');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_order_number ON orders;
CREATE TRIGGER set_order_number
  BEFORE INSERT ON orders
  FOR EACH ROW
  WHEN (NEW.order_number IS NULL OR NEW.order_number = '')
  EXECUTE FUNCTION generate_order_number();

-- ------------------------------------------------------------- stock functions
-- Both take a FOR UPDATE row lock so two concurrent checkouts can never both
-- pass the `stock >= qty` check and oversell. (The Supabase version had no
-- lock and granted EXECUTE to anon — both fixed here.)
CREATE OR REPLACE FUNCTION deduct_product_stock(
  p_product_id UUID,
  p_quantity NUMERIC(10,2)
)
RETURNS TABLE(success BOOLEAN, product_name TEXT, available NUMERIC)
LANGUAGE plpgsql
AS $$
DECLARE
  v_current_stock NUMERIC(10,2);
  v_name TEXT;
BEGIN
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RETURN QUERY SELECT false::BOOLEAN, ''::TEXT, NULL::NUMERIC;
    RETURN;
  END IF;

  SELECT stock, name INTO v_current_stock, v_name
  FROM products
  WHERE id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false::BOOLEAN, ''::TEXT, NULL::NUMERIC;
    RETURN;
  END IF;

  -- NULL stock means unlimited
  IF v_current_stock IS NULL THEN
    RETURN QUERY SELECT true::BOOLEAN, v_name, NULL::NUMERIC;
    RETURN;
  END IF;

  IF v_current_stock >= p_quantity THEN
    UPDATE products
    SET stock = stock - p_quantity
    WHERE id = p_product_id;

    RETURN QUERY SELECT true::BOOLEAN, v_name, v_current_stock - p_quantity;
  ELSE
    RETURN QUERY SELECT false::BOOLEAN, v_name, v_current_stock;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION restore_product_stock(
  p_product_id UUID,
  p_quantity NUMERIC(10,2)
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RETURN;
  END IF;

  UPDATE products
  SET stock = stock + p_quantity
  WHERE id = p_product_id AND stock IS NOT NULL;
END;
$$;

-- =============================================================== indexes
CREATE INDEX IF NOT EXISTS idx_orders_created_at_desc ON orders (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_community_name ON orders (community_name);
CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders (phone);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status);
CREATE INDEX IF NOT EXISTS idx_orders_payment_status ON orders (payment_status);
-- Covers the admin list view: filter by payment_status, sort by created_at.
CREATE INDEX IF NOT EXISTS idx_orders_payment_created
  ON orders (payment_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product_id ON order_items (product_id);
CREATE INDEX IF NOT EXISTS idx_blocks_community_id ON blocks (community_id);
CREATE INDEX IF NOT EXISTS idx_products_active ON products (active) WHERE active = true;
CREATE INDEX IF NOT EXISTS idx_products_category ON products (category) WHERE active = true;
CREATE INDEX IF NOT EXISTS idx_products_priority ON products (priority NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_categories_priority ON categories (priority ASC NULLS LAST, name ASC);
CREATE INDEX IF NOT EXISTS idx_subcategories_category_priority
  ON subcategories (category_slug, priority ASC NULLS LAST, name ASC);

-- =============================================================== seed data
-- Wrapped in a DO block so the "fresh install only" guard is evaluated exactly
-- once, before any row is written: re-running on a database that already has
-- real data changes nothing.
--
-- Note: `INSERT ... VALUES ... WHERE` is invalid PostgreSQL - a WHERE clause may
-- only follow a SELECT - which is why this is a guarded block rather than a
-- bare INSERT.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM products) THEN
    INSERT INTO products (name, unit, price, category) VALUES
      ('Chicken (Curry Cut)', 'kg', 260,   'chicken'),
      ('Chicken (Boneless)',  'kg', 380,   'chicken'),
      ('Mutton',              'kg', 780,   'mutton'),
      ('Fish (Rohu)',         'kg', 300,   'fish'),
      ('Prawns',              'kg', 550,   'prawns'),
      ('Eggs',                'dozen', 90, 'eggs');
  END IF;
END $$;

INSERT INTO categories (name, slug, image_url) VALUES
  ('Meat', 'meat', '/mutton.avif'),
  ('Mutton', 'mutton', '/mutton.avif'),
  ('Chicken', 'chicken', '/chicken.webp'),
  ('Fish', 'fish', '/fish.jpg'),
  ('Prawns', 'prawns', '/fish.jpg'),
  ('Eggs', 'eggs', '/Eggs.avif'),
  ('Others', 'others', NULL)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO communities (name) VALUES ('Green Valley'), ('Sunrise Heights')
ON CONFLICT (name) DO NOTHING;

INSERT INTO blocks (community_id, name)
SELECT id, b.name FROM communities c
CROSS JOIN (VALUES ('A'), ('B'), ('C')) AS b(name)
WHERE c.name = 'Green Valley'
ON CONFLICT DO NOTHING;

INSERT INTO blocks (community_id, name)
SELECT id, b.name FROM communities c
CROSS JOIN (VALUES ('Tower 1'), ('Tower 2')) AS b(name)
WHERE c.name = 'Sunrise Heights'
ON CONFLICT DO NOTHING;

INSERT INTO settings (key, value) VALUES
  ('maintenance_mode', 'false'),
  ('maintenance_message', 'We are currently under maintenance. Please try again later.'),
  ('orders_open', 'true'),
  ('cod_min_total', '1000'),
  ('wallet_enabled', 'false'),
  ('delivery_cutoff', '13:00'),
  ('delivery_morning_start', '06:00'),
  ('delivery_morning_end', '10:00'),
  ('delivery_evening_start', '17:30'),
  ('delivery_evening_end', '19:30'),
  ('upi_id', '')
ON CONFLICT (key) DO NOTHING;

COMMIT;
