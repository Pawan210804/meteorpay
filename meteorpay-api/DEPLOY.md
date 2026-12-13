# Deploying X Pay

This app is a **single Node process plus a SQLite file**. That shape decides where it
can run.

| Host | Works? | Why |
| --- | --- | --- |
| VPS (DigitalOcean, Hetzner, AWS Lightsail, Contabo...) | ✅ best | Full control, persistent disk, cheap |
| Render / Railway / Fly.io **with a volume** | ✅ | Persistent disk available |
| Docker anywhere | ✅ | `Dockerfile` + `docker-compose.yml` included |
| Vercel / Netlify / Cloudflare Pages (backend) | ❌ | Serverless has no persistent filesystem; SQLite would reset on every deploy |
| Shared cPanel hosting | ❌ | No long-running Node process |

You can still host the *frontend* on Vercel/Netlify and keep the API elsewhere - see
[Split frontend](#split-frontend).

> **₹0, permanently:** a free Oracle Cloud Always Free VM running systemd + Caddy is
> covered step by step in [`deploy/FREE-HOSTING.md`](../deploy/FREE-HOSTING.md).
> Path B below is the same setup for a paid VPS.

> **Before anything else:** payments are not wired up. Buy/sell/withdraw orders are
> settled by a human in `/admin`. Treat any public deployment without real payment rails
> as a staging environment, not a place to take real money.

---

## Path A - VPS + Docker + HTTPS (recommended)

Takes about 15 minutes. You need a server (1 vCPU / 1 GB RAM is plenty) and optionally a
domain.

### 1. Point a domain at the server

Create an `A` record: `pay.example.com -> <server IPv4>`. Wait for DNS to resolve
(`ping pay.example.com`). Skip this and use the IP, but then Caddy uses a self-signed
certificate and browsers will warn.

### 2. Install Docker

```bash
ssh root@<server-ip>
curl -fsSL https://get.docker.com | sh
```

### 3. Copy the project

Both folders must sit side by side, exactly like on your machine:

```
/opt/meteorpay/
├─ meteorpay-api/
└─ meteorpay-web/
```

From your Windows machine (PowerShell, in `C:\Users\hp`):

```powershell
scp -r meteorpay-api meteorpay-web root@<server-ip>:/opt/meteorpay/
```

Or push both folders to a Git repo and clone them on the server.

### 4. Configure

```bash
cd /opt/meteorpay/meteorpay-api
cp .env.production.example .env
openssl rand -hex 32          # copy this into APP_SECRET
nano .env
```

Set at minimum:

```ini
DOMAIN=pay.example.com
APP_SECRET=<the 64 hex characters>
TRUST_PROXY=1            # one reverse proxy in front (Caddy); keeps real client IPs
AUTO_SETTLE_SECONDS=0
BOOTSTRAP_ON_BOOT=1
LOGIN_MAX_ATTEMPTS=5
LOGIN_WINDOW_MINUTES=15
LOGIN_LOCK_MINUTES=15
```

### 5. Start it

```bash
docker compose up -d --build
docker compose ps            # api should be "healthy"
docker compose logs -f api
```

Open `https://pay.example.com/api/health` - you want
`{"ok":true,"service":"meteorpay-api",...}`.

### 6. Create your real admin account

The database is empty, so there are no back-office accounts yet. Create one:

```bash
docker compose exec api node src/scripts/create-admin.js \
  --phone 9123456789 \
  --password 'a-long-unique-password' \
  --name 'Owner'
```

Then sign in at `https://pay.example.com/admin`.

List staff at any time:

```bash
docker compose exec api node src/scripts/create-admin.js --list
```

---

## Path B - VPS without Docker (systemd + Caddy)

Use this if you prefer plain packages.

```bash
# Node 24 + Caddy
curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
apt install -y nodejs caddy

# Service user + folders
useradd --system --home /opt/meteorpay --shell /usr/sbin/nologin meteorpay
mkdir -p /opt/meteorpay /var/lib/meteorpay
# copy meteorpay-api and meteorpay-web into /opt/meteorpay as above

cd /opt/meteorpay/meteorpay-api
npm ci --omit=dev

cp .env.production.example .env
# edit it, and change the storage paths:
#   DB_FILE=/var/lib/meteorpay/meteorpay.db
#   FRONTEND_DIR=/opt/meteorpay/meteorpay-web

chown -R meteorpay:meteorpay /opt/meteorpay /var/lib/meteorpay
chmod 600 .env

sudo -u meteorpay env $(grep -v '^#' .env | xargs) \
  node src/scripts/create-admin.js --phone 9123456789 --password 'a-long-password' --name Owner

cp deploy/meteorpay.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now meteorpay
systemctl status meteorpay
```

Caddy:

```bash
cat >/etc/caddy/Caddyfile <<'EOF'
pay.example.com {
    encode zstd gzip
    header {
        X-Content-Type-Options nosniff
        X-Frame-Options DENY
        Referrer-Policy strict-origin-when-cross-origin
        -Server
    }
    reverse_proxy 127.0.0.1:4000
}
EOF
systemctl reload caddy
```

`HOST=127.0.0.1` in `.env` is fine here because only Caddy talks to the app.

---

## Path C - Managed platform with a volume (Render / Railway / Fly.io)

The platform gives you TLS and a public URL; you provide a persistent disk.

**Render**

1. Push both folders to one Git repo (`meteorpay-api/` and `meteorpay-web/` at the root).
2. New **Web Service** -> Docker -> root directory `meteorpay-api`.
3. Add a **Disk**: mount path `/data`, size 1 GB.
4. Environment variables:
   - `NODE_ENV=production`
   - `APP_SECRET=<openssl rand -hex 32>`
   - `DB_FILE=/data/meteorpay.db`
   - `FRONTEND_DIR=/app/../meteorpay-web` (adjust to where the repo put it) or copy the
     web folder into the image.
   - `AUTO_SETTLE_SECONDS=0`
5. Health check path: `/api/health`.
6. After the first deploy, open the service shell and run
   `node src/scripts/create-admin.js --phone ... --password '...'`.

**Railway / Fly.io** are the same idea: Docker build, one volume for `/data`, env vars,
then `create-admin`.

If the platform runs Node 22.5-22.12 instead of 24, start it with
`NODE_OPTIONS=--experimental-sqlite`, or pin Node 24.

---

## Split frontend

If you want the app on Vercel/Netlify and the API elsewhere:

1. Deploy `meteorpay-web/` as a static site.
2. Set `CORS_ORIGIN=https://app.example.com` on the API and restart it.
3. Open the app with the API address:
   `https://app.example.com/?api=https://api.example.com`
   (the app probes `?api` first, then same-origin, then `localhost:4000`).

The back office must be served by the API (`/admin`), so keep it on the API domain.

---

## Go-live checklist

- [ ] `NODE_ENV=production` and a random `APP_SECRET` (the server refuses to start otherwise)
- [ ] Database initialised (schema, settings, ledger accounts); `BOOTSTRAP_ON_BOOT` may stay `1` because it creates no accounts
- [ ] No shared, default or test accounts exist; every staff account was provisioned with `admin:create`
- [ ] `AUTO_SETTLE_SECONDS=0` - nothing settles without a human confirming the payment
- [ ] HTTPS only (Caddy or the platform)
- [ ] `/admin` reachable and your own account works; the owner password is in a password manager
- [ ] Daily backups scheduled (below) and one restore tested
- [ ] Firewall: only 22/80/443 open (`ufw allow 22,80,443/tcp && ufw enable`)
- [ ] `LOG_REQUESTS=1` and logs shipped somewhere (`docker compose logs`, journald)
- [ ] `TRUST_PROXY=1` set when behind Caddy/nginx, off when the API is directly exposed
- [ ] Security headers verified: `curl -I https://pay.example.com/` shows
      `content-security-policy`, `x-frame-options: DENY`, `x-content-type-options: nosniff`
      and, over HTTPS, `strict-transport-security`
- [ ] `/api` responses carry `cache-control: no-store`
- [ ] Rate limits and login lockout reviewed (`src/middleware/rateLimit.js`,
      `src/services/loginGuard.js`) - they are in-memory and per process; move to Redis
      before running more than one API replica
- [ ] Real rates/fees/limits set in **Admin -> Settings**
- [ ] KYC storage has encryption, malware scanning and a retention policy before real users
      upload documents

---

## Backups

`VACUUM INTO` writes a consistent copy while the API keeps running:

```bash
# Docker
docker compose exec api node src/scripts/backup.js /data/backup-$(date +%F).db
docker cp meteorpay-api-api-1:/data/backup-$(date +%F).db ./

# systemd
sudo -u meteorpay node src/scripts/backup.js /var/lib/meteorpay/backup-$(date +%F).db
```

Nightly cron on the host (no Docker):

```cron
15 2 * * * cd /opt/meteorpay/meteorpay-api && sudo -u meteorpay DB_FILE=/var/lib/meteorpay/meteorpay.db /usr/bin/node src/scripts/backup.js /var/lib/meteorpay/backup-$(date +\%F).db
```

Restore: stop the API, copy the backup over `meteorpay.db`, delete `meteorpay.db-wal`
and `meteorpay.db-shm`, start the API.

Also copy backups **off the server** (rclone, S3, or `scp` to your machine).

---

## Updating a deployment

```bash
cd /opt/meteorpay
git pull                      # or re-scp the changed files
cd meteorpay-api
docker compose up -d --build  # rebuilds the image, keeps the volume
docker compose logs -f api
```

Schema changes are additive (`CREATE TABLE IF NOT EXISTS`) and run at boot. Take a backup
before updating anyway.

The frontend is served with a 1 hour cache; after a deploy ask users to hard-refresh once
(Ctrl+F5) if a screen looks stale.

---

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `APP_SECRET must be set in production` | `.env` missing or `APP_SECRET` still the dev value |
| Admin login: **"Failed to fetch"** | API down or wrong address. `docker compose ps`, then open `https://<domain>/admin` |
| Page loads, API calls 404 | `FRONTEND_DIR` wrong, or you opened the static site without `?api=` |
| `EADDRINUSE` | Another process on 4000; change `PORT` |
| Caddy certificate errors | DNS not pointing at the server yet, or using an IP instead of a domain |
| `SQLITE_BUSY` | Two processes writing the same file - run exactly one API instance per database |
| Unexpected account has access | Review **Admin -> Staff** and `npm run admin:list`; close or reset any account you did not provision |

SQLite handles this workload fine (single writer, WAL). If you later need multiple API
instances or heavy concurrency, move to Postgres; the ledger/service layer is the only
place that touches the database.
