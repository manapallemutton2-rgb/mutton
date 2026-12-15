# Deploying to a Hostinger VPS

Target: **4 GB RAM / 50 GB NVMe**, sized for **60k registered users**.

No Supabase, no Vercel, no external services except Razorpay and AiSensy.

```
                 internet
                    │
                 nginx :443  (TLS, static /media)
              ┌─────┴──────┬──────────────┐
              │            │              │
        /_next/static    /media/*       /api/*
              │         (disk)           │
         Next.js :3000              FastAPI :8000  (4 uvicorn workers)
                                        │
                                   PostgreSQL :5432  (localhost only)
```

Memory budget on 4 GB:

| Process       | RAM     |
| ------------- | ------- |
| PostgreSQL    | ~500 MB |
| 4× uvicorn    | ~1 GB   |
| Next.js       | ~400 MB |
| nginx + OS    | ~300 MB |
| **headroom**  | **~1.8 GB** |

---

## 1. Server prerequisites

```bash
sudo apt update && sudo apt -y upgrade
sudo apt -y install python3 python3-venv python3-pip nodejs npm \
                     postgresql postgresql-contrib nginx curl git ufw
```

Node 20+ is required (`node -v`). If the distro package is older, use NodeSource:

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt -y install nodejs
```

---

## 2. PostgreSQL

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE manapalle LOGIN PASSWORD 'change-me-strong-password';
CREATE DATABASE manapalle OWNER manapalle;
SQL
```

The app is the **only** client of this database, so it uses a normal login role —
no roles, no RLS, no `anon`. Confirm it is not exposed publicly:

```bash
sudo grep -E '^\s*listen_addresses' /etc/postgresql/*/main/postgresql.conf
# must be: listen_addresses = 'localhost'   (the default)
```

---

## 3. App user and code

```bash
sudo useradd --system --home /var/www/manapalle --shell /usr/sbin/nologin manapalle
sudo mkdir -p /var/www/manapalle

# Copy the repo onto the server. Run rsync as root from YOUR machine, then hand
# the tree to the app user — the `manapalle` account has no login shell, so
# `manapalle@host:` as a rsync target would be rejected.
rsync -a --exclude node_modules --exclude .venv --exclude .next \
      --exclude 'MM DOCS' --exclude .git \
      ./ root@your-vps:/var/www/manapalle/
sudo chown -R manapalle:manapalle /var/www/manapalle
```

---

## 4. Environment file

Create this **before** the schema or the services: `DATABASE_URL` is what the
schema step reads, and both systemd units refuse to start without a valid
`SESSION_SECRET`.

```bash
sudo cp /var/www/manapalle/.env.example /var/www/manapalle/.env
sudo chown manapalle:manapalle /var/www/manapalle/.env
sudo chmod 600 /var/www/manapalle/.env
sudo -u manapalle nano /var/www/manapalle/.env
```

| Key                    | Why                                                  |
| ---------------------- | ---------------------------------------------------- |
| `DATABASE_URL`         | PostgreSQL DSN, e.g. `postgresql://manapalle:<pw>@127.0.0.1:5432/manapalle` |
| `SESSION_SECRET`       | signs admin/customer tokens — `python3 -c "import secrets; print(secrets.token_urlsafe(48))"`. **No fallback and no placeholder:** the server refuses to boot without a real value of 32+ characters. |
| `RAZORPAY_KEY_ID`      | payments                                              |
| `RAZORPAY_KEY_SECRET`  | payments                                              |
| `RAZORPAY_WEBHOOK_SECRET` | webhook signature                                  |
| `ADMIN_ID` / `ADMIN_PASSWORD` | admin panel login — password must be **16+ characters** |

Both systemd units read this file, so restart after editing:

```bash
sudo systemctl restart manapalle-api manapalle-web
```

---

## 5. Database schema

`$DATABASE_URL` is not in your shell — read it out of the file you just made:

```bash
sudo -u manapalle bash -c '
  set -a; . /var/www/manapalle/.env; set +a
  psql "$DATABASE_URL" -f /var/www/manapalle/backend/sql/001_schema.sql
'
```

Idempotent — safe to re-run. It creates every table, the order-number trigger,
the two stock functions (now with `FOR UPDATE` row locks) and conflict-safe seed
rows for a fresh install.

---

## 6. Backend

```bash
sudo -u manapalle bash -c '
  cd /var/www/manapalle/backend
  python3 -m venv .venv
  .venv/bin/pip install --upgrade pip
  .venv/bin/pip install -r requirements.txt
'
```

Install the unit and start it:

```bash
sudo cp deploy/manapalle-api.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now manapalle-api
sudo systemctl status manapalle-api
```

---

## 7. Frontend

```bash
sudo -u manapalle bash -c '
  cd /var/www/manapalle/frontend
  npm ci
  npm run build
'
sudo cp deploy/manapalle-web.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now manapalle-web
```

---

## 8. nginx + TLS

```bash
sudo mkdir -p /var/www/manapalle/media /var/www/certbot
sudo chown -R manapalle:manapalle /var/www/manapalle/media

# 1. Start from the HTTP-only config and name the domain in it. certbot
#    --nginx needs a server_name that matches the domain to issue for.
sudo cp deploy/nginx-http.conf /etc/nginx/sites-available/manapalle
sudo sed -i 's/server_name _;/server_name manapalleproducts.com www.manapalleproducts.com;/' \
     /etc/nginx/sites-available/manapalle
sudo ln -sf /etc/nginx/sites-available/manapalle /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

# 2. Certificate. Needs DNS pointed at the server and port 80 open.
#    ORDER MATTERS: deploy/nginx.conf references certificate files that do
#    not exist until this step runs, so installing it first makes nginx -t
#    fail. Certbot also patches the live config with the SSL block.
sudo apt -y install certbot python3-certbot-nginx
sudo certbot --nginx \
     -d manapalleproducts.com -d www.manapalleproducts.com \
     --redirect --agree-tos --register-unsafely-without-email -n

# 3. Now install the full HTTPS config from the repo (it already points at
#    the certificate paths step 2 created) and reload.
sudo cp deploy/nginx.conf /etc/nginx/sites-available/manapalle
sudo nginx -t && sudo systemctl reload nginx
```

---

## 9. Firewall

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
```

PostgreSQL and both app ports stay loopback-only, so they are never reachable
from outside.

---

## 10. Verify

```bash
curl -s localhost:8000/api/health          # {"ok":true}
sudo -u manapalle /var/www/manapalle/backend/.venv/bin/python \
     /var/www/manapalle/backend/scripts/db_check.py
curl -sI https://manapalleproducts.com/     # 200
```

Then confirm the admin API actually rejects unauthenticated writes:

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
     -X POST localhost:8000/api/admin/orders/delete-all
# expect: 401
```

And that the new guards hold:

```bash
# public settings must not dump the whole table (expect 200 + only public keys)
curl -s localhost:8000/api/settings

# docs are off unless DEBUG=1 (expect 404)
curl -s -o /dev/null -w '%{http_code}\n' localhost:8000/api/docs

# an oversized body is refused before it is buffered (expect 413)
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:8000/api/orders/place \
     -H 'Content-Length: 99999999' --data 'x'
```

The API suite itself (no database needed) is:

```bash
cd /var/www/manapalle/backend
.venv/bin/python scripts/smoke_api.py     # expect 29/29 passed
```

---

## Day-2 operations

```bash
# logs
sudo journalctl -u manapalle-api -f
sudo journalctl -u manapalle-web -f
sudo tail -f /var/log/nginx/error.log

# deploy an update
rsync -a --exclude node_modules --exclude .venv --exclude .next \
      ./ manapalle@your-vps:/var/www/manapalle/
sudo -u manapalle bash -c 'cd /var/www/manapalle/frontend && npm ci && npm run build'
sudo systemctl restart manapalle-api manapalle-web

# database backup (cron it — see below)
sudo -u postgres pg_dump -Fc manapalle > /var/backups/manapalle-$(date +%F).dump
```

### Nightly backup

```bash
sudo tee /etc/cron.daily/manapalle-backup >/dev/null <<'SH'
#!/bin/sh
set -e
mkdir -p /var/backups
sudo -u postgres pg_dump -Fc manapalle > /var/backups/manapalle-$(date +%F).dump
find /var/backups -name 'manapalle-*.dump' -mtime +14 -delete
SH
sudo chmod +x /etc/cron.daily/manapalle-backup
```

Keep an off-box copy too (Hostinger object storage, or `rclone` to any bucket).

---

## Scaling beyond this box

At 60k **total** users this single VPS is comfortable. If concurrent traffic
grows to the point where it is not:

1. Raise uvicorn `--workers` to 6–8 (RAM is the limit, not CPU).
2. Move `/media` to object storage + a CDN — images dominate bandwidth.
3. Add `shared_buffers = 1GB`, `effective_cache_size = 3GB` to Postgres.
4. Only then consider a second app node behind nginx's `upstream` block.

Nothing in the code needs to change for steps 1–3.
