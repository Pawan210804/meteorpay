# X Pay - move to free permanent hosting (beginner version)

Follow the steps in order. Do not skip. Every step says **what it does** in plain
words. Total time: about 45-60 minutes. Total cost: **₹0 forever**.

The detailed technical version of this same plan is in
[`FREE-HOSTING.md`](FREE-HOSTING.md). This file is the simple one.

> **No card?** This plan needs a card for the Oracle sign-up. If that is
> blocked, use the Cloudflare route instead: [`../cf/DEPLOY-STEPS.md`](../cf/DEPLOY-STEPS.md).
> It is also ₹0 forever, needs only an email address, and runs the same code.

---

## Before you start

| You need | Where |
| --- | --- |
| Oracle Cloud account | <https://www.oracle.com/cloud/free/> (card needed, ₹0 charged) |
| Windows PowerShell | already on your PC |
| The X Pay repo | <https://github.com/Pawan210804/meteorpay> (public, no login) |
| A free DuckDNS name | <https://www.duckdns.org> |

Keep your current live tunnel running until step 11 passes. It is the only link
customers have right now.

---

## Step 1 - Create the Oracle account

Open <https://www.oracle.com/cloud/free/> and click **Start for free**.

- Use your real name, email and phone.
- Add a card. Oracle puts a temporary ~$1 hold to check it is real. **Always Free**
  resources are never charged.
- Choose the **home region closest to India** (Mumbai or Hyderabad) - it makes the
  app faster for your users.
- Wait for the "account ready" email (usually 5-15 minutes).

**What this does:** gives you a real computer in a data centre that runs 24x7, so
your PC no longer has to stay on.

## Step 2 - Create the VM (the server)

1. Open <https://cloud.oracle.com/> and log in.
2. Menu (top left) -> **Compute** -> **Instances** -> **Create instance**.
3. Fill it exactly like this:

| Field | Value |
| --- | --- |
| Name | `xpay-server` |
| Compartment | your root compartment |
| Image | **Canonical Ubuntu 24.04** |
| Shape | **VM.Standard.A1.Flex**, 2 OCPU, 12 GB memory |
| Primary network | Create new VCN (keep defaults) |
| Assign public IPv4 | **Yes** |
| SSH keys | **Generate a key pair for me** -> **download the private key** |

4. If it says *"out of host capacity"* change the shape to **VM.Standard.E2.1.Micro**
   (1 GB RAM). It is slower but enough - step 6 adds swap.
5. Click **Create**. Wait until the state is **Running** (green).
6. Copy the **Public IP address** from the instance page and save it in Notepad.
7. Keep the downloaded `.key` file. It is your only way into the server.

**What this does:** creates the machine that will run the whole X Pay app.

## Step 3 - Open ports 80 and 443 (cloud firewall)

Oracle blocks web traffic by default. Two places must be opened.

1. Menu -> **Networking** -> **Virtual Cloud Networks**.
2. Click your VCN -> click the **Default Security List**.
3. **Add Ingress Rules** - add one rule at a time:

| Stateless | Source | IP Protocol | Destination port |
| --- | --- | --- | --- |
| No | `0.0.0.0/0` | TCP | `80` |
| No | `0.0.0.0/0` | TCP | `443` |

**What this does:** lets the internet reach your server on normal web ports.

## Step 4 - Open ports inside Ubuntu too

Open **PowerShell** and connect:

```powershell
ssh -i "C:\Users\hp\Downloads\ssh-key-2026-12-14.key" ubuntu@YOUR_VM_IP
```

Replace the key file name with yours, and `YOUR_VM_IP` with the IP from step 2.

If Windows complains **"UNPROTECTED PRIVATE KEY FILE"**, run this first:

```powershell
icacls "C:\Users\hp\Downloads\ssh-key-2026-12-14.key" /inheritance:r
icacls "C:\Users\hp\Downloads\ssh-key-2026-12-14.key" /grant:r "$($env:USERNAME):(R)"
```

Type `yes` when asked about the fingerprint. You are now inside the server -
the prompt changes to `ubuntu@xpay-server:~$`.

Now run these lines:

```bash
sudo iptables -I INPUT -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT -p tcp --dport 443 -j ACCEPT
sudo apt update && sudo apt install -y iptables-persistent
sudo netfilter-persistent save
sudo iptables -L INPUT -n --line-numbers | head
```

The two `ACCEPT` lines must appear **above** the `REJECT` line in the output.

**What this does:** Oracle's Ubuntu image ships a firewall that rejects web ports.
This allows them and saves the rule across reboots.

## Step 5 - Install Node.js and Caddy

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y git curl ca-certificates
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs caddy
node -v
```

You must see `v24.` something. The app's database needs Node 22.5 or newer.

**What this does:** Node runs the API, Caddy gives free HTTPS.

## Step 6 - Only for the 1 GB micro server: add swap

Skip this on the 12 GB ARM server.

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

**What this does:** uses disk as extra memory so installs do not crash.

## Step 7 - Download the code onto the server

```bash
sudo useradd --system --home /opt/meteorpay --shell /usr/sbin/nologin meteorpay 2>/dev/null || true
sudo mkdir -p /opt/meteorpay /var/lib/meteorpay /var/backups/xpay
sudo git clone https://github.com/Pawan210804/meteorpay.git /opt/meteorpay
cd /opt/meteorpay/meteorpay-api
sudo npm ci --omit=dev
```

**What this does:** copies the app to `/opt/meteorpay` and installs its
dependencies.

## Step 8 - Create the settings file

```bash
cd /opt/meteorpay/meteorpay-api
sudo cp .env.production.example .env
openssl rand -hex 32
```

Copy the 64-character line that `openssl` printed. Now open the file:

```bash
sudo nano .env
```

Make it look like this (delete the example values):

```ini
NODE_ENV=production
HOST=127.0.0.1
PORT=4000
TRUST_PROXY=1
DB_FILE=/var/lib/meteorpay/meteorpay.db
FRONTEND_DIR=/opt/meteorpay/meteorpay-web
APP_SECRET=PASTE_THE_64_CHARS_HERE
AUTO_SETTLE_SECONDS=0
BOOTSTRAP_ON_BOOT=1
DOMAIN=xpay-demo.duckdns.org
```

Save with `Ctrl+O`, `Enter`, then exit with `Ctrl+X`. Then:

```bash
sudo chown -R meteorpay:meteorpay /opt/meteorpay /var/lib/meteorpay /var/backups/xpay
sudo chmod 600 /opt/meteorpay/meteorpay-api/.env
```

`AUTO_SETTLE_SECONDS=0` is important: **nothing** pays out without an admin.

**What this does:** tells the app where its database and website files live, and
gives it a secret to sign logins.

## Step 9 - Start it and make it survive reboots

```bash
sudo cp deploy/meteorpay.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now meteorpay
curl -s http://127.0.0.1:4000/api/health
```

You should get `{"ok":true,...}`.

```bash
sudo install -m 755 deploy/backup.sh /usr/local/bin/xpay-backup
sudo crontab -u meteorpay -e
```

In the editor add this one line, save and exit:

```
15 3 * * * /usr/local/bin/xpay-backup
```

**What this does:** runs the app as a service that restarts by itself, and makes a
daily database backup at 3:15 AM.

## Step 10 - Free HTTPS name with DuckDNS

1. Open <https://www.duckdns.org> and sign in with Google/GitHub.
2. Type a name, e.g. `xpay-demo`, click **add domain**.
3. Copy the **token** shown at the top of the page.

Back in the server:

```bash
curl "https://www.duckdns.org/update?domains=xpay-demo&token=YOUR_TOKEN&ip=&verbose=true"
```

It must answer `OK`. Then keep the IP fresh:

```bash
sudo crontab -e
```

Add:

```
*/5 * * * * curl -s "https://www.duckdns.org/update?domains=xpay-demo&token=YOUR_TOKEN&ip=" >/dev/null
```

Now tell Caddy to serve the domain:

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
journalctl -u caddy -n 30 --no-pager
```

**What this does:** pairs your free name with the server and gets a real HTTPS
certificate automatically. If the certificate fails, wait 2 minutes and run
`sudo systemctl restart caddy`.

## Step 11 - Test everything

```bash
curl -s https://xpay-demo.duckdns.org/api/health
curl -sI https://xpay-demo.duckdns.org/
curl -sI https://xpay-demo.duckdns.org/admin
```

All three must answer `200`. Then open in your phone browser:

- `https://xpay-demo.duckdns.org` - the app
- `https://xpay-demo.duckdns.org/admin` - the admin login

**What this does:** proves the new server serves the app, the admin and the API
from one place. Netlify is not needed any more.

## Step 12 - Move the real customer data

Right now the server has an empty database. Your 7 users are on your PC.

**On your PC** (new PowerShell window, not the SSH one):

```powershell
cd C:\Users\hp\meteorpay\meteorpay-api
npm run backup -- "C:\Users\hp\xpay-migrate.db"
scp -i "C:\Users\hp\Downloads\ssh-key-2026-12-14.key" "C:\Users\hp\xpay-migrate.db" ubuntu@YOUR_VM_IP:/tmp/
```

**Back in the SSH window:**

```bash
sudo systemctl stop meteorpay
sudo install -o meteorpay -g meteorpay -m 600 /tmp/xpay-migrate.db /var/lib/meteorpay/meteorpay.db
sudo systemctl start meteorpay
curl -s http://127.0.0.1:4000/api/health
```

Do **not** run `create-admin` - your owner account already exists in that file.
Log in with your normal admin phone and password.

**What this does:** copies the live database, so balances and history are not lost.

## Step 13 - Retire the old live link

Only after step 11 and 12 pass.

On your PC, close the window running `node deploy/supervise.js`, or:

```powershell
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*deploy/supervise.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force
```

**What this does:** stops the temporary tunnel that only worked while your PC was
on. The VM replaces it.

## Step 14 - Watch it stay up (free)

Create a free check at <https://uptimerobot.com>:

- Monitor type: **HTTP(s)**
- URL: `https://xpay-demo.duckdns.org/api/health`
- Interval: 5 minutes

It emails you if the app goes down.

Copy a backup off the server once a month:

```powershell
scp -i "C:\Users\hp\Downloads\ssh-key-2026-12-14.key" ubuntu@YOUR_VM_IP:/var/backups/xpay/*.db C:\Users\hp\Desktop\
```

**What this does:** you find out about problems before customers do, and you keep
an off-server copy of the data.

---

## Updating the app later

```bash
cd /opt/meteorpay && sudo -u meteorpay git pull
cd meteorpay-api && sudo -u meteorpay npm ci --omit=dev
sudo systemctl restart meteorpay
```

---

## Common problems

| Symptom | Fix |
| --- | --- |
| `Permission denied (publickey)` | Wrong key file, or wrong user. Use `ubuntu@` (not `opc@`), and the key downloaded in step 2. |
| `UNPROTECTED PRIVATE KEY FILE` | Run the two `icacls` lines in step 4. |
| Browser says "site cannot be reached" | Port 80/443 not opened in **both** the cloud list and Ubuntu iptables (steps 3 and 4). |
| "out of host capacity" on create | Use shape `VM.Standard.E2.1.Micro`, or try another availability domain. |
| Caddy log shows certificate error | DNS not pointing at the IP yet. Wait 2 min, `sudo systemctl restart caddy`. |
| `/api/health` works but app page 404 | `FRONTEND_DIR` in `.env` is wrong. It must be `/opt/meteorpay/meteorpay-web`. |
| App loads but login fails | `APP_SECRET` empty or file permissions wrong (`chmod 600`). |
| Nothing answers after reboot | `sudo systemctl status meteorpay` and `sudo journalctl -u meteorpay -n 50`. |

---

## What this costs

| Item | Cost |
| --- | --- |
| Oracle Always Free VM (2 cores, 12 GB, 10 TB traffic) | ₹0 |
| DuckDNS name | ₹0 |
| HTTPS certificate (Let's Encrypt via Caddy) | ₹0 |
| Nightly backup on the same disk | ₹0 |
| UptimeRobot monitor | ₹0 |

Only optional paid things: your own domain name, and off-site backup storage.
Neither is required.
