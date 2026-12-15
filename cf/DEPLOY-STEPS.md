# Run X Pay on Cloudflare — ₹0 forever, no card needed

This puts the whole product on one free Cloudflare address:

- `https://meteorpay-api.<your-name>.workers.dev/` → the mobile app
- `https://meteorpay-api.<your-name>.workers.dev/admin` → the admin panel
- `https://meteorpay-api.<your-name>.workers.dev/api/...` → the same API

Nothing about how the business works changes. Same OTP-free login, same
admin-approved deposits and withdrawals, same buy bonus tiers (3 % → 18 %),
same ₹120 USDT rate, same ₹500 minimum withdrawal.

**What you need:** an email address. No card, no bank details, no domain.

**What it costs:** ₹0. Free plan = 100,000 requests/day, 1 GB of database
storage, and Cloudflare does not ask for a card.

---

## Before you start

Open **PowerShell** (press `Win`, type `powershell`, press Enter) and go to the
Cloudflare folder:

```powershell
cd C:\Users\hp\meteorpay\cf
npm install
```

`npm install` is a one-time download of the Cloudflare build tools
(`wrangler`). You already have Node installed.

---

## Step 1 — Make a Cloudflare account (5 minutes)

1. Open https://dash.cloudflare.com/sign-up
2. Enter your email and a password → **Create Account**.
3. Open the email Cloudflare sends you and click **Verify email**.

*What this does:* gives you a free Cloudflare account. It is the place your
app will live. It asks for nothing else.

---

## Step 2 — Connect this computer to your account

```powershell
npx wrangler login
```

A browser tab opens → click **Allow**.

*What this does:* stores a login token on this PC so later commands deploy to
your account. If no browser opens, copy the link that appears in PowerShell and
paste it into your browser.

Check it worked:

```powershell
npx wrangler whoami
```

You should see your email and an account name.

---

## Step 3 — Add the three secrets

These are private values that must never sit in a file.

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Copy the long line it prints. Then:

```powershell
npx wrangler secret put APP_SECRET
```

Paste the value, press Enter.

Do the same twice more, running the generator again for each one so all three
values are different:

```powershell
npx wrangler secret put IMPORT_TOKEN
npx wrangler secret put CRON_TOKEN
```

Keep the `IMPORT_TOKEN` value somewhere safe — Step 5 and Step 7 need it.

| Secret | What it is for |
| --- | --- |
| `APP_SECRET` | Signs customer and admin login tokens. Changing it later signs everyone out (balances are untouched). |
| `IMPORT_TOKEN` | Key for moving your existing data in, creating the first admin and taking backups. Keep it, but rotate it after setup (Step 7). |
| `CRON_TOKEN` | Lets Cloudflare's timer call the settlement job. |

*What this does:* Cloudflare encrypts these and hands them to the app when it
runs. They are not visible in the code or on GitHub.

---

## Step 4 — Build and deploy

```powershell
npm run deploy
```

The first deploy asks you to register a free `workers.dev` subdomain — type any
name you like (for example `xpay`) and press Enter.

At the end you will see a line like:

```
Deployed meteorpay-api triggers
  https://meteorpay-api.xpay.workers.dev
```

*What this does:* uploads the app, the admin panel and the API, creates the
SQLite-backed Durable Object that holds your data, and starts a 5-minute timer
for the settlement job (only the retired sell flow can auto-settle — buys,
deposits and withdrawals always wait for a human admin).

Open the URL. The app should load.

Check the API:

```powershell
curl.exe https://meteorpay-api.xpay.workers.dev/api/health
```

You want `"ok":true`.

---

## Step 5 — Copy your real data across (only the first time)

This moves your 8 users, their balances, orders and settings from the old
database into Cloudflare. **The import only runs on an empty database**, so a
mistake cannot duplicate money.

```powershell
npm run dump
```

You will see a row count per table and a line ending in `-> .data\dump.json`.

```powershell
node scripts\import.mjs --url https://meteorpay-api.xpay.workers.dev --token YOUR_IMPORT_TOKEN
```

Replace `YOUR_IMPORT_TOKEN` with the value you pasted in Step 3 and `xpay` with
your subdomain. A successful run prints:

```
[import] 200 {"ok":true,"rows":146}
```

Running it again prints `409 database is not empty` — that is correct and safe.

*Brand-new install with no data?* Skip this step and go to Step 6.

---

## Step 6 — Sign in to the admin panel

Two cases:

**You imported your data (Step 5).** Your existing admin account came across
with its current password. Open `https://meteorpay-api.xpay.workers.dev/admin`
and sign in with the phone and password you already use.

**You did not import anything.** Create the first admin:

```powershell
node scripts\setup-admin.mjs --url https://meteorpay-api.xpay.workers.dev --token YOUR_IMPORT_TOKEN --phone 9000000001 --password "your-strong-password" --name "Owner"
```

Then sign in at `/admin`.

*To reset the admin password later,* run the same `setup-admin.mjs` command
again — it updates the account and signs out any old admin sessions.

---

## Step 7 — Rotate the setup key

The same key guards three things: `/__setup` (create staff), `/__import` (move
data in) and `/__export` (backup). Do not delete it — without it you cannot take
a backup. Replace it with a fresh value instead, so the one you pasted into a
terminal earlier stops working:

```powershell
npx wrangler secret put IMPORT_TOKEN
```

Paste a new long random string (40+ characters or a password-manager value).
Then take the first backup and keep it somewhere safe:

```powershell
node scripts\export.mjs --url https://meteorpay-api.xpay.workers.dev --token YOUR_NEW_TOKEN
```

*What this does:* the old key stops working; the new one still lets you back up
(`npm run export`) and restore (`npm run import` into a fresh deployment). The
file lands in `cf\.data\backup-<time>.json` — copy it off this machine.

Verify the app still works normally:

```powershell
curl.exe https://meteorpay-api.xpay.workers.dev/api/health
```

---

## Step 8 — Stop paying attention to the old server

The tunnel and VM are only needed until Cloudflare is live. When Step 6 works:

1. Bookmark the new address.
2. Point `meteorpay-web/js/api.js` at nothing (it already defaults to the
   same address as the page) — no change needed, because the Worker serves both.
3. Stop the old supervisor so it cannot restart and fight for the same data:

```powershell
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*deploy\supervise.js*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

The old `meteorpay-api\data\meteorpay.db` stays on this PC as a backup. Do not
run the Node server against it again while Cloudflare is the live site, or the
two will drift apart.

---

## If something goes wrong

| What you see | What it means | What to do |
| --- | --- | --- |
| `You are not authenticated` / `wrangler login` hangs | The browser step did not finish | Run `npx wrangler login` again and click Allow |
| `You need to register a workers.dev subdomain` | First deploy | Choose any subdomain name when asked |
| `APP_SECRET must be set in production` | Step 3 was skipped | Run `npx wrangler secret put APP_SECRET` again, then `npm run deploy` |
| `/api/health` returns 500 | The database could not initialise | `npx wrangler tail`, then open the error it prints |
| Error **1101** | The code threw before answering | Same: `npx wrangler tail` shows the exact error |
| Error **1102** | CPU limit (should not happen: a Durable Object gets 30 s per request) | Send me the URL you hit |
| `409 database is not empty` on import | Data already imported | Nothing to do — that is the guard working |
| `403 Forbidden` on `/__import`, `/__setup` or `/__export` | Wrong or rotated `IMPORT_TOKEN` (Step 7) | Use the current key; re-set it with `npx wrangler secret put IMPORT_TOKEN` |
| Admin page loads but login fails | Wrong phone/password, or an older copy of the admin panel is cached | Hard-refresh (`Ctrl` + `F5`) |
| Old data missing | Import never ran, or ran against the wrong URL | `npm run dump`, then import again to the right URL |

Watch live logs any time:

```powershell
npx wrangler tail
```

---

## What runs where

| Part | Where it lives on Cloudflare |
| --- | --- |
| Mobile app, admin panel | Static assets (`/`, `/admin`) |
| API, all business rules | One Durable Object named `main` |
| Database | SQLite inside that Durable Object |
| Settlement timer | Cron trigger every 5 minutes → `/__settle` |

Free-plan limits you are working within: 100,000 requests/day, 1 GB database
storage, 5 GB total Durable Object storage per account, 148 static files
(1.8 MB). The Node version of the API stays in the repo and keeps passing its
own tests, so you can always move back.

---

## Everyday commands

```powershell
npm run deploy        # publish changes
npx wrangler tail     # live logs
npm run e2e           # 23-check black-box test (local or a throwaway deploy only)
node scripts\dump.mjs # snapshot the local Node database
```

Never point `e2e` at the live site: it registers a test customer and can create
a back-office account.
