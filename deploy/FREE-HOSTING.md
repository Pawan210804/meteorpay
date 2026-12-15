# Free, permanent hosting for the X Pay backend

> New to servers? Follow **[`EASY-STEPS.md`](EASY-STEPS.md)** instead - same plan,
> plain language, every link included. This file is the technical reference.
>
> **No card for Oracle/Google?** There is a second, card-free route:
> **[`../cf/DEPLOY-STEPS.md`](../cf/DEPLOY-STEPS.md)** runs the identical API and
> UI on Cloudflare Workers with SQLite-backed Durable Objects (free plan,
> 100k requests/day). The adapter design is documented in
> **[`../cf/README.md`](../cf/README.md)**. Both routes can coexist; only run one
> against the live database at a time.

The API needs three things that free "app platforms" usually take away: an
**always-on process**, a **persistent disk** for SQLite, and **no cold starts**.
That rules out Render's free web services (they sleep and their free tier has no
persistent disk), Railway/Fly trials, and AWS/Azure free tiers (12 months only).

The durable free option is a small VM from a provider that gives one away
permanently. **Oracle Cloud Always Free** is the best fit: a real VM with 10 TB of
monthly egress, a public IPv4 and up to 200 GB of disk, at ₹0 for the life of the
account.

| Option | Truly free forever? | Works with SQLite? | Notes |
| --- | --- | --- | --- |
| **Oracle Cloud Always Free** | Yes | Yes | 4 ARM cores / 24 GB RAM (total) or 2 × 1 GB AMD, 200 GB disk, 10 TB egress |
| Google Cloud e2-micro | Yes | Yes | 1 GB egress/month only - too small once real users arrive |
| AWS / Azure free tier | No (12 months) | Yes | Billing starts in year two |
| Render / Railway / Fly | No | No on free | Sleep, no free disk, or trial credit |
| Cloudflare Tunnel + your PC | Yes | Yes | Only while your PC is on (what runs today) |

This guide uses **Oracle Cloud + Ubuntu 24.04 + systemd + Caddy + DuckDNS**. Caddy
gets a real Let's Encrypt certificate automatically; DuckDNS gives you a free
hostname, so you do not need to buy a domain. The one VM then serves the app, the
admin console and the API on a single origin, so Netlify and the quick tunnel both
retire.

> If you already own a domain, skip DuckDNS and use that name in Caddy - same
> steps, nicer URL. You can also replace the open ports with a free Cloudflare
> named tunnel, but that requires the domain to be on Cloudflare.

---

## 1. Create the VM

1. Sign up at <https://www.oracle.com/cloud/free/>. A card is required for identity
   verification (about $1 is authorised, never charged on Always Free).
2. In the console: **Compute -> Instances -> Create instance**.
3. **Image**: Canonical Ubuntu 24.04 (aarch64 for Ampere, x86_64 for the micro shape).
4. **Shape**:
   - `VM.Standard.A1.Flex` with **2 OCPU / 12 GB** (ARM). Fast and comfortable.
   - If ARM capacity is unavailable ("out of host capacity"), pick
     `VM.Standard.E2.1.Micro` (1 GB AMD). It is enough for this app; add 2 GB swap
     (step 3).
5. **Networking**: create a new VCN, keep **Assign a public IPv4 address**.
6. **SSH keys**: upload your public key or let Oracle generate a key pair and
   download the private key. You need it to log in.
7. Create the instance and note its **public IP**.

Free-tier limits to stay inside: 4 OCPU + 24 GB RAM **in total** across A1
instances, 200 GB block storage in total, 10 TB outbound per month.

## 2. Open ports 80 and 443 (two firewalls)

Oracle blocks traffic twice: in the cloud firewall and inside Ubuntu.

**a) Cloud firewall** - **Networking -> Virtual Cloud Networks -> your VCN ->
Security Lists -> Default Security List -> Add Ingress Rules**:

| Source | Protocol | Destination port |
| --- | --- | --- |
| `0.0.0.0/0` | TCP | `80` |
| `0.0.0.0/0` | TCP | `443` |

**b) Ubuntu firewall** (Oracle's image ships a REJECT rule at the end of INPUT):

```bash
sudo iptables -I INPUT -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT -p tcp --dport 443 -j ACCEPT
sudo apt-get update && sudo apt-get install -y iptables-persistent
sudo netfilter-persistent save
sudo iptables -L INPUT -n --line-numbers | head
```

The two ACCEPT rules must appear **above** the `REJECT` line. `iptables-persistent`
re-applies them after a reboot.

## 3. Log in and install the runtime

```bash
ssh ubuntu@YOUR_VM_IP

sudo apt update && sudo apt upgrade -y
sudo apt install -y git curl ca-certificates

# Node 24 (the API needs >= 22.5 for node:sqlite)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs

# Caddy handles HTTPS and proxies to the API
sudo apt install -y caddy

node -v    # v24.x
```

On the 1 GB micro shape, add swap so `npm ci` and SQLite stay comfortable:

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 4. Put the code on the server

The repository is public, so a clone is enough:

```bash
sudo useradd --system --home /opt/meteorpay --shell /usr/sbin/nologin meteorpay 2>/dev/null || true
sudo mkdir -p /opt/meteorpay /var/lib/meteorpay /var/backups/xpay
sudo git clone https://github.com/Pawan210804/meteorpay.git /opt/meteorpay
cd /opt/meteorpay/meteorpay-api
sudo npm ci --omit=dev
```

## 5. Configure and initialise

```bash
cd /opt/meteorpay/meteorpay-api
sudo cp .env.production.example .env
sudo nano .env
```

Set these values:

```ini
NODE_ENV=production
HOST=127.0.0.1                 # only Caddy talks to the API
PORT=4000
TRUST_PROXY=1
DB_FILE=/var/lib/meteorpay/meteorpay.db
FRONTEND_DIR=/opt/meteorpay/meteorpay-web
APP_SECRET=<paste `openssl rand -hex 32` here>
AUTO_SETTLE_SECONDS=0          # nothing settles without an admin
BOOTSTRAP_ON_BOOT=1
DOMAIN=xpay-demo.duckdns.org   # step 7
```

Then lock the file down and create the owner account:

```bash
sudo chown -R meteorpay:meteorpay /opt/meteorpay /var/lib/meteorpay /var/backups/xpay
sudo chmod 600 /opt/meteorpay/meteorpay-api/.env

read -rsp "Admin password: " ADMIN_PASSWORD; echo
sudo -u meteorpay env ADMIN_PASSWORD="$ADMIN_PASSWORD" bash -c \
  'cd /opt/meteorpay/meteorpay-api && node src/scripts/create-admin.js \
     --phone 9000000001 --password "$ADMIN_PASSWORD" --name Owner'
```

The schema initialises on first boot (`BOOTSTRAP_ON_BOOT=1`); it never creates
customer or staff accounts.

> **Migrating the current database?** Take a consistent copy on your PC
> (`cd meteorpay-api && npm run backup -- "C:\Users\hp\xpay-migrate.db"`), upload it
> (`scp xpay-migrate.db ubuntu@YOUR_VM_IP:/tmp/`), then move it into place:
> `sudo install -o meteorpay -g meteorpay -m 600 /tmp/xpay-migrate.db /var/lib/meteorpay/meteorpay.db`.
> Skip the `create-admin` step - the owner already exists. Setting a new
> `APP_SECRET` signs everyone out once; they simply log in again.

## 6. Run it as a service

The repository already ships a hardened unit:

```bash
sudo cp /opt/meteorpay/meteorpay-api/deploy/meteorpay.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now meteorpay
systemctl status meteorpay --no-pager
curl -s http://127.0.0.1:4000/api/health
```

`Restart=always` brings the API back after a crash or a reboot.

Nightly backups:

```bash
sudo install -m 755 /opt/meteorpay/meteorpay-api/deploy/backup.sh /usr/local/bin/xpay-backup
sudo crontab -u meteorpay -e
# add:
15 3 * * * /usr/local/bin/xpay-backup
```

Backups land in `/var/backups/xpay` and older files are pruned after 14 days. Copy
one off the VM now and then (`scp ubuntu@YOUR_VM_IP:/var/backups/xpay/\*.db .`) so a
dead disk is not a dead business.

## 7. A free hostname that renews HTTPS by itself

1. Go to <https://www.duckdns.org>, sign in, create a subdomain such as
   `xpay-demo`, and copy the token.
2. Point it at the VM:

```bash
curl "https://www.duckdns.org/update?domains=xpay-demo&token=YOUR_TOKEN&ip=&verbose=true"
```

3. Keep the IP current (Oracle may change it if the instance is stopped/started):

```bash
sudo crontab -e
# add:
*/5 * * * * curl -s "https://www.duckdns.org/update?domains=xpay-demo&token=YOUR_TOKEN&ip=" >/dev/null
```

4. Point Caddy at the API:

```bash
sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
xpay-demo.duckdns.org {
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
sudo systemctl reload caddy
journalctl -u caddy -n 30 --no-pager   # watch the certificate being issued
```

`https://xpay-demo.duckdns.org/api/health`, `/` (mobile app) and `/admin` should
all answer. ACME needs port 80 reachable, which step 2 already fixed.

## 8. Open the site - Netlify is not needed

The API already serves the mobile app (`FRONTEND_DIR`) and the admin console, so
the VM is the whole product on **one origin**:

| URL | What it is |
| --- | --- |
| `https://xpay-demo.duckdns.org/` | the app customers use |
| `https://xpay-demo.duckdns.org/admin` | the admin back office |
| `https://xpay-demo.duckdns.org/api/health` | the API |

No proxy rule, no second host, nothing that can drift out of sync:

```bash
curl -s https://xpay-demo.duckdns.org/api/health
curl -sI https://xpay-demo.duckdns.org/
curl -sI https://xpay-demo.duckdns.org/admin
```

Then **stop the local supervisor** on your PC (`node deploy/supervise.js`) and let
the quick tunnel die with it. It only exists to bridge the gap while the API runs
on your desktop.

> **Why not keep the Netlify URL?** Netlify's free plan blocks new deploys once
> credit usage is exceeded (`Account credit usage exceeded - new deploys are
> blocked until credits are added`), which is exactly what took
> `meteorpay.netlify.app` down with a 502. One origin on the VM avoids that
> failure mode entirely. If the plan is ever restored, the split setup still
> works: `node deploy/set-api-origin.js https://xpay-demo.duckdns.org`,
> `node deploy/build-netlify.js`, `netlify deploy --prod --dir=dist`.

## 9. Keep it healthy

```bash
# Deploy an update
cd /opt/meteorpay && sudo -u meteorpay git pull
cd meteorpay-api && sudo -u meteorpay npm ci --omit=dev
sudo systemctl restart meteorpay

# Logs
journalctl -u meteorpay -f

# Security patches
sudo apt install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades
```

Add a free <https://uptimerobot.com> HTTP check on `/api/health` (5-minute
interval) so you hear about downtime before a customer does.

## About Oracle's "idle reclamation"

Always Free compute is free indefinitely, but Oracle reserves the right to reclaim
instances that sit almost completely idle (very low CPU, network and memory for
days) and emails the account first. A live app plus the 5-minute DuckDNS cron and
nightly backups keep the instance active. If Oracle ever reclaims it, the boot
volume and backups are yours: create a new instance and restore the database.

## What stays free

- Ubuntu VM, public IPv4, 46 GB boot disk, 10 TB/month egress: ₹0.
- DuckDNS hostname: ₹0.
- Let's Encrypt certificate via Caddy: ₹0, renewed automatically.
- Netlify: not required at all - the VM serves the app, the admin and the API.
- Backups on the same disk: ₹0 (copy one off the VM occasionally).

The only paid thing in a mature setup is a custom domain and/or an offsite backup
bucket. Neither is required to run.
