# Manapalle Products

Self-hosted mutton/fish shop for **Manapalle Products** — Next.js frontend,
FastAPI backend, local PostgreSQL. Deploys to a single VPS (4 GB RAM / 50 GB
NVMe handles 60k users comfortably).

| Layer    | Tech                                     | Directory |
| -------- | ---------------------------------------- | --------- |
| Frontend | Next.js 15 (App Router) + React 19       | `frontend/` |
| Backend  | Python FastAPI + asyncpg                 | `backend/` |
| Database | PostgreSQL (local, no managed service)   | `backend/sql/` |
| Media    | Local filesystem, served by nginx        | `media/` |
| Deploy   | nginx + systemd + certbot                | `deploy/` |

**There is no Supabase, no Vercel and no legacy app.** They were removed —
`legacy/` and `supabase/` no longer exist in this repository.

No features were removed: shop, cart, checkout, Razorpay payments + webhook,
AiSensy WhatsApp notifications, admin panel (stats / orders / products /
categories / settings), maintenance mode, popup posters and the visitor counter
all work as before.

## Project layout

```
frontend/          Next.js app
  src/app/         routes: /, /login, /shop, /cart, /checkout, /admin, ...
  src/lib/api.ts   typed fetch client for every backend endpoint
  src/lib/use-settings.ts   shared settings query
  scripts/smoke.mjs   headless-browser smoke test
backend/
  sql/001_schema.sql    the whole schema (port of the old 14 migrations)
  app/db.py             asyncpg connection pool + query helpers
  app/auth.py           signed admin/customer session tokens
  app/clients.py        pooled httpx client (Razorpay, AiSensy)
  app/routers/          auth, admin_auth, admin_ops, catalog, orders,
                        payments, site, whatsapp
  app/services/         pricing, common (stock), payments (Razorpay)
  scripts/db_check.py           connectivity check
  scripts/migrate_from_supabase.py   one-off data import
deploy/            nginx.conf, systemd units, VPS setup guide
media/             uploaded product images (git-ignored)
```

## What changed vs. the Supabase version

- **The browser no longer talks to a database.** Every read that used to run
  from the page with the publishable key now goes through FastAPI
  (`/api/products`, `/api/categories`, `/api/settings`, …).
- **The admin API is authenticated.** `/api/admin/login` issues an HMAC-signed
  token; every mutating admin route requires it. Previously *anyone* could call
  `POST /api/admin/orders/delete-all` with no credentials at all.
- **Order history requires a customer session** bound to the phone number, so
  one customer cannot read another's orders.
- **Row Level Security is gone** — it was the only thing standing between the
  public anon key and every row. With no public database connection there is
  nothing to protect against.
- **Stock functions take `FOR UPDATE` row locks**, so two concurrent checkouts
  cannot both pass the availability check and oversell.
- **The payment claim is transactional.** Claiming the staging row and inserting
  the paid order now commit together; a crash between them used to capture money
  with no order and leave the webhook returning 500 forever.
- **Client-supplied prices are never trusted.** Totals and line prices are
  recomputed from the products table; quantities must be positive (a negative
  quantity used to *increase* stock).
- **Images live on local disk** (`media/`) instead of a storage bucket.

## Security

Everything below is enforced server-side; none of it depends on the browser.

**Authentication**

- Admin sessions are HMAC-signed and tied to the *current* admin password
  (`admin_fingerprint()` in `backend/app/config.py`), so changing the password
  revokes every outstanding token immediately instead of leaving them alive for
  the rest of their 12-hour lifetime.
- `SESSION_SECRET` has no fallback and the server refuses to boot on a
  placeholder, a value under 32 characters, or a missing/placeholder
  `ADMIN_PASSWORD`. Fail loudly at boot beats discovering it after going live.
- 0 unauthenticated admin endpoints. Customer tokens are rejected on admin
  routes and vice versa.

**Throttling** (`backend/app/ratelimit.py`) — every budget is keyed on
`x-real-ip`, which nginx overwrites, so a caller cannot rotate its own address
by forging `X-Forwarded-For`:

| Endpoint | Budget |
| --- | --- |
| `POST /api/admin/login` | 20 failures / 10 min / IP, cleared on success |
| `POST /api/auth/login` | 10 / 5 min / IP, 5 / h / phone, 10 distinct phones / day / IP |
| `GET /api/orders/history` | 20 / min / IP **and** / token |
| `POST /api/orders/place` | 12 / min / IP |
| `POST /api/payments/create-order` | 6 / min / IP |
| `POST /api/payments/verify` | 20 / min / IP |
| `POST /api/razorpay-webhook` | 300 / min / IP |
| `POST /api/whatsapp/send` | 6 / 5 min / IP, 3 / h / order number |
| `POST /api/site/visit`, `/visitor` | 30 and 10 / min / IP |
| `/api/admin/orders`, `/order-items` | bounded reads (see below) |

**Input handling**

- UUIDs are validated before they reach a `$n::uuid` cast (a malformed id used
  to be a 500 instead of a 400).
- Quantities reject `NaN`, `±Infinity`, booleans (`bool` is a subclass of
  `int`), negatives and absurd values — all of which previously slipped through
  `quantity <= 0` or poisoned the total.
- Request bodies are capped at 16 MB before being buffered; carts at 100 lines;
  uploads at 10 MB with the extension derived from the *validated* MIME type
  (a client-named `.html` would otherwise be stored and served as HTML on this
  site's own origin).
- `/api/settings` returns an allow-list, not every row in the table.
- Generic error handler logs the traceback and returns a fixed message —
  Postgres/HTTP internals never reach the client.

**WhatsApp** — `/api/whatsapp/send` now rebuilds the message and the
destination number from the database row. It used to take both from the request
body, which made it a public spam gateway through the shop's AiSensy campaign
for anyone who knew a single order number.

**Payments** — Razorpay totals are always recomputed server-side; a payment
without a staging row is rejected rather than priced from the client; signature
verification is constant-time; the claim + order insert share one transaction.

**Known limitation:** customer login still accepts a self-asserted phone number
— there is no OTP, because AiSensy is a campaign API and the shop has no
transactional SMS provider. Until one is added, possession of a phone number is
the authentication factor. The per-IP *distinct phone* budget (10/day) is what
makes harvesting impractical; an OTP is the complete fix.

## Prerequisites

- Node.js 20+
- Python 3.11+
- PostgreSQL 14+

## Setup

```bash
# 1. secrets — one file shared by both apps
cp .env.example .env        # then fill in DATABASE_URL, SESSION_SECRET,
                            # Razorpay, AiSensy, admin credentials

# 2. database
sudo -u postgres psql -c "CREATE ROLE manapalle LOGIN PASSWORD '...';"
sudo -u postgres psql -c "CREATE DATABASE manapalle OWNER manapalle;"
psql "$DATABASE_URL" -f backend/sql/001_schema.sql

# 3. frontend
cd frontend && npm install

# 4. backend
cd ../backend
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt   # macOS/Linux: python3
```

### Importing existing Supabase data (optional)

If the shop already has products and orders in Supabase:

```bash
cd backend
SUPABASE_URL=https://xxxx.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=sb_secret_xxx \
.venv/bin/python scripts/migrate_from_supabase.py --download-images
```

Idempotent — re-running skips rows already present.

## Running (two terminals)

```bash
# terminal 1 — API on :8000
cd backend
.venv/Scripts/python -m uvicorn app.main:app --reload --port 8000

# terminal 2 — web on :3000
cd frontend
npm run dev                 # or: npm run build && npm run start
```

Open <http://localhost:3000>.

### How the two talk to each other

- The browser calls `/api/*` on the Next.js origin; `frontend/next.config.mjs`
  rewrites those to FastAPI (`API_PROXY_TARGET`, default
  `http://127.0.0.1:8000`). No CORS setup is needed.
- `frontend/src/middleware.ts` forwards the address nginx sets in
  `x-real-ip` (replacing, not prepending to, any `x-forwarded-for` the caller
  sent) — that is what every per-IP throttle keys on.
- Everything secret (database DSN, Razorpay secret, AiSensy key, session
  signing key, admin password) stays server-side in FastAPI.
- Uploaded images are served from `/media/…` — nginx reads them straight off
  disk in production, FastAPI mounts them for local development.

> **Razorpay webhook:** the URL is `POST /api/razorpay-webhook`. Behind nginx it
> reaches FastAPI through the same `/api/` proxy; nginx is configured with
> `proxy_buffering off` so the raw-body signature still verifies.

## Checks

```bash
cd frontend && npm run typecheck     # tsc --noEmit
cd frontend && npm run build         # production build

cd backend
.venv/Scripts/python scripts/db_check.py     # PostgreSQL connectivity

cd frontend
node scripts/smoke.mjs               # headless-browser checks (needs a build)
```

## Environment variables

See `.env.example` for the full commented list. Summary:

| Key | Used by |
| --- | --- |
| `DATABASE_URL` | backend |
| `SESSION_SECRET` | backend (signs login tokens) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | backend |
| `AISENSY_API_KEY`, `AISENSY_CAMPAIGN_NAME`, `SHOP_WHATSAPP_NUMBER` | backend (WhatsApp) |
| `ADMIN_ID`, `ADMIN_PASSWORD` | backend (admin login) |
| `MEDIA_DIR` | backend (default `backend/media`) |
| `API_PROXY_TARGET` | frontend server (default `http://127.0.0.1:8000`) |
| `NEXT_PUBLIC_API_ORIGIN` | frontend browser (default: same-origin `/api` proxy) |

## Deploying

Full step-by-step guide — nginx, TLS, systemd, backups, firewall — is in
[`deploy/README.md`](deploy/README.md).

## Scaling notes

- **Production backend:** `--workers 4` (see `deploy/manapalle-api.service`).
  Each worker owns its own asyncpg pool, so keep `max_size × workers` under
  ~40 connections.
- **HTTP pooling:** Razorpay and AiSensy calls share one pooled `httpx.AsyncClient`
  per process instead of a fresh TCP+TLS handshake each time.
- **Cart/checkout:** product lookups are batched into one query per request, not
  one per cart line; AiSensy is capped at 10s so it can never block the order
  confirmation screen.
- **Admin login:** 20 failed attempts per 10 minutes per client IP, cleared on a
  successful login. Every other budgeted endpoint is listed under *Security*.
- **Bounded admin reads:** `GET /api/admin/orders` caps at 2000 rows (5000 max)
  and `GET /api/admin/order-items` only returns the rows for the order ids it is
  given. Both are polled every 10 seconds — an unbounded dump would have shipped
  every line item ever sold on each tick and exhausted memory long before 60k
  users.
- **Live updates:** Supabase Realtime was replaced with polling — product stock
  refetches every 30s (and on window focus), the admin orders tab every 10s with
  the order buzzer diffed so it only fires on a genuinely new or newly-paid order.

## Notes

- WhatsApp message templates are reproduced **byte-for-byte** from the original
  source (including its encoding quirks) so sent messages are identical to before.
- `html2canvas`, `tesseract.js`, `pdfjs-dist` and `pdf-parse` were unused in
  the original app and were not carried over.
