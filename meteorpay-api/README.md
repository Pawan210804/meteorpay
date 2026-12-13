# X Pay API + Back Office

The backend behind the X Pay mobile web app: authentication, a double-entry ledger,
buy/sell/recharge/withdraw order flow, team rebates, rewards, support chat, and a
maker-checker admin console.

It also serves the mobile app at `/` and the back office at `/admin`, so everything runs
same-origin with no CORS configuration.

- **Runtime:** Node.js >= 22.5 (uses the built-in `node:sqlite`, no native modules)
- **Framework:** Express 4
- **Database:** SQLite (`data/meteorpay.db`, WAL mode)
- **Tests:** `node --test` (end-to-end tests against a throwaway DB)

---

## Quick start

```bash
cd meteorpay-api
npm install
npm run init      # create the database, settings and ledger accounts
npm run admin:create -- --phone 9123456789 --password "a long unique password" --name "Owner"
npm start         # http://127.0.0.1:4000
```

On Windows you can also double-click **`start.cmd`** - it installs, initialises the
database on first run, starts the server and opens the back office in your browser.

Deploying this somewhere public? See **[DEPLOY.md](DEPLOY.md)** for Docker, a VPS,
managed platforms, HTTPS, backups and the go-live checklist.

> The server must stay running while you use the app. If you see **"Failed to fetch"**
> on the admin login, the API is not reachable: start it with `npm start` and open
> `http://127.0.0.1:4000/admin` (not the HTML file directly).

| Where | URL |
| --- | --- |
| Mobile app | http://127.0.0.1:4000/ |
| Back office | http://127.0.0.1:4000/admin |
| Health check | http://127.0.0.1:4000/api/health |

### First-run provisioning

A new database contains no users. Create the first back-office account with
`npm run admin:create` (shown above), then register customer accounts from the app's
sign-up screen. There are no default or shared credentials.

`npm run init` initialises an empty database only. `npm run reset` wipes every table and
re-initialises it - use it only on a development database you intend to discard.

### Operations

| Command | What it does |
| --- | --- |
| `npm run admin:create -- --phone 9123456789 --password 'long-secret' --name "Owner"` | Create or update a back-office account (also works on an empty production database) |
| `npm run admin:list` | List back-office accounts |
| `npm run backup` | Consistent online backup of the SQLite file (`VACUUM INTO`) |

---

## Project layout

```
meteorpay-api/
├─ admin/                 # vanilla-JS back office SPA (served at /admin)
│  ├─ index.html
│  ├─ admin.css
│  └─ admin.js
├─ src/
│  ├─ server.js           # express wiring, static serving, auto-settle worker
│  ├─ config.js           # env-overridable runtime config
│  ├─ db.js               # node:sqlite connection + helpers
│  ├─ schema.sql          # tables, indexes, constraints
│  ├─ bootstrap.js        # schema, settings and ledger accounts for a new database
│  ├─ lib/                # errors, crypto, ids, money, validate, audit
│  ├─ middleware/         # auth, rate limiting, error handling
│  ├─ routes/             # auth, me, orders, admin
│  └─ services/           # ledger, orders, users, team, rewards, ranking,
│                         # notifications, snapshot, settings, auth
├─ test/api.test.js       # end-to-end API tests
├─ .env.example
└─ data/meteorpay.db      # created on first run (git-ignored)
```

---

## Money model

All amounts are integers in minor units. No floats are used for money anywhere.

| Currency | Unit | Example |
| --- | --- | --- |
| INR | paise | `₹1,250.00` = `125000` |
| USDT | micro-USDT | `25.5 USDT` = `25500000` |

### Double-entry ledger

Every movement is a journal with signed postings (`debit +`, `credit -`). Every journal
sums to zero per currency, so the sum of all postings in the database is always `0`
(surfaced as `ledgerImbalance` in the admin panel and `/api/health`).

Per-user balances live in liability accounts:

```
INR:available:<userId>    available RP
INR:locked:<userId>       RP locked by pending sell/withdraw orders
USDT:available:<userId>   available USDT
```

Platform accounts:

| Account | Kind | Purpose |
| --- | --- | --- |
| `INR:psp_clearing` | asset | Money received through the payment channel |
| `INR:payout_clearing` | liability | Payouts in flight |
| `INR:fee_revenue` | revenue | Sell / withdrawal fees |
| `INR:bonus_expense` | expense | Buy bonus |
| `INR:rebate_expense` | expense | Team commissions |
| `INR:reward_expense` | expense | Newcomer / invite rewards |
| `INR:fx_clearing` | equity | INR side of the USDT conversion |
| `USDT:treasury` | asset | USDT held by the platform |
| `USDT:fx_clearing` | equity | USDT side of the conversion |
| `INR:equity`, `USDT:equity` | equity | Opening balances |

### Default economics

| Parameter | Default |
| --- | --- |
| USDT rate | ₹120.00 per USDT (`12000` paise) |
| Buy bonus | 2% |
| Sell fee | 2% |
| Withdrawal fee | 1.5% |
| Team rebate | L1 5%, L2 3%, L3 2% |
| Signup bonus | ₹50 |
| Newcomer rewards | ₹10, 15, 20, 25, 30, 40, 80 (7 days) |
| Invite milestones | 3 friends -> ₹50, 10 -> ₹200, 30 -> ₹800 |

Every value above is editable in **Admin -> Settings** and applies to new orders
immediately.

---

## Order lifecycle

```
buy / offline        sell / withdraw              recharge
awaiting_payment     pending                      pending
      |                   |                          |
      +------> completed (ledger posts) <-------------+
      |
      +------> rejected (locked RP released)
```

- **Buy / offline deposit** - the user pays externally and submits a UTR. On settlement
  the ledger credits RP plus the buy bonus, and records the incoming cash in
  `INR:psp_clearing`.
- **Sell** - RP is moved from `available` to `locked` immediately. On settlement the RP is
  consumed, the fee is booked to `INR:fee_revenue`, and USDT is credited using the FX
  clearing accounts.
- **Withdraw** - RP is locked immediately, then debited on settlement; the payout is
  recorded against `INR:payout_clearing`.
- **Recharge** - USDT is credited from `USDT:treasury`.
- **Reject** - releases any locked RP and marks the order `rejected`.

### Settlement modes

`auto_settle_seconds` controls the worker that runs in `server.js`:

- Buy, recharge and withdraw orders **always** wait for a human in
  **Admin -> Orders**. Only the retired sell flow may settle automatically.
- For sell orders, `> 0` (default `10`) settles once the order is that old. The app's
  "Check status" button calls `POST /api/orders/:id/check`, which applies the same rule,
  so the app reflects settlement immediately.
- `0` - nothing settles automatically.

An order with `hold = 1` is never auto-settled, so it always waits for a human review.

---

## Back office

`/admin` is a separate vanilla-JS SPA. Roles are hierarchical:
`user < support < finance < admin`.

| Section | What it does |
| --- | --- |
| Overview | Users, pending orders, 24h volume/fees, customer liabilities, ledger health |
| Orders | Filter/search, approve (settle) or reject with a customer-visible reason, CSV export |
| Users | Filter by role/status/KYC, paginate, CSV export |
| User detail | Balances, orders, team, cards, KYC documents (viewer), active sessions, internal notes, account ledger |
| Ledger | Trial balance and the latest journals |
| Reconciliation | Accounting equation per currency, customer funds held, open payouts/collections, all accounts |
| Adjustments | Manual credit/debit requests with maker-checker |
| Staff | Create support/finance/admin accounts and review their status |
| Support | Ticket inbox and agent replies |
| Settings | Rates, fees, limits, rebates, rewards, auto-settle, maintenance |
| Audit log | Every privileged action with actor, target, detail and IP |

**Admin powers over a customer:** freeze / unfreeze / close (with a reason that is logged),
reset the password (shown once) and revoke every session, change their role, set VIP level,
override the daily withdrawal cap, edit name/email, approve or reject KYC, open KYC
documents, send an in-app notification, add private staff-only notes, and request a ledger
adjustment. Every one of these writes an audit entry.

**Role matrix**

| Capability | Support | Finance | Admin |
| --- | :---: | :---: | :---: |
| View tickets, users and orders | ✓ | ✓ | ✓ |
| Reply to tickets | ✓ | ✓ | ✓ |
| Approve / reject orders |  | ✓ | ✓ |
| Freeze / close accounts, force logout |  | ✓ | ✓ |
| Ledger, reconciliation, adjustments |  | ✓ | ✓ |
| KYC approval and document viewer |  | ✓ | ✓ |
| Reset passwords, roles, VIP, limits, profile |  |  | ✓ |
| Platform settings, staff, audit log |  |  | ✓ |

**Maker-checker:** a manual adjustment is created by one finance/admin user and must be
approved by a *different* finance/admin user before anything is posted to the ledger.
Navigation, buttons and API routes all enforce the same matrix, so hiding a nav item is
never the only protection.

---

## API reference

All responses are JSON. Errors use `{ "error": { "code": "...", "message": "..." } }`.
Authenticated requests send `Authorization: Bearer <token>`.

### Auth

| Method | Path | Notes |
| --- | --- | --- |
| `POST` | `/api/auth/register` | `{ name, phone, password, invite? }` -> token + state |
| `POST` | `/api/auth/login` | `{ phone, password }` -> token + state |
| `POST` | `/api/auth/logout` | Revokes the session |
| `GET` | `/api/auth/session` | Current user |

### App

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/state` | Full snapshot in the exact shape the UI renders |
| `GET/PATCH` | `/api/me` | Profile |
| `POST` | `/api/me/password` | `{ current, next }` |
| `PATCH` | `/api/me/settings` | `notifications`, `promo`, `hideBalance`, `biometric`, `language` |
| `POST` | `/api/me/kyc` | Submit KYC documents |
| `GET/POST` | `/api/cards` | Payout accounts |
| `DELETE` | `/api/cards/:id` | Soft-remove |
| `GET` | `/api/notifications` | List + unread count |
| `POST` | `/api/notifications/read-all` | Mark all read |
| `POST` | `/api/notifications/:id/read` | Mark one read |
| `GET` | `/api/rewards` | Newcomer + invite progress |
| `POST` | `/api/rewards/newcomer/claim` | Once per calendar day |
| `POST` | `/api/rewards/invite/:slot/claim` | Milestone claim |
| `GET` | `/api/team`, `/api/ranking` | Team tree, leaderboards |
| `GET` | `/api/transactions` | Paginated records |
| `GET/POST` | `/api/support/messages` | Chat with automated first reply |
| `GET` | `/api/config` | Public rates/limits |

### Orders

| Method | Path | Notes |
| --- | --- | --- |
| `POST` | `/api/orders/buy` | `{ amount, method, utr }` (rupees) |
| `POST` | `/api/orders/offline` | `{ amount, utr }` partner-store deposit |
| `POST` | `/api/orders/sell` | `{ amount, cardId }` (rupees) |
| `POST` | `/api/orders/recharge` | `{ amount, network }` (USDT) |
| `POST` | `/api/orders/withdraw` | `{ amount, method, cardId?, address? }` |
| `GET` | `/api/orders` | User's orders |
| `GET` | `/api/orders/:id` | One order |
| `POST` | `/api/orders/:id/check` | Auto-settle a legacy sell order once its window elapsed |

Write endpoints accept an optional `Idempotency-Key` header and replay the stored response.

### Admin

| Method | Path | Minimum role |
| --- | --- | --- |
| `POST` | `/api/admin/login` | - |
| `GET` | `/api/admin/overview` | support |
| `GET` | `/api/admin/orders`, `/orders/:id` | support |
| `POST` | `/api/admin/orders/:id/approve` | finance |
| `POST` | `/api/admin/orders/:id/reject` | finance |
| `GET` | `/api/admin/users`, `/users/:id` | support |
| `POST` | `/api/admin/users/:id/status` | finance |
| `POST` | `/api/admin/users/:id/sessions/revoke` | finance |
| `POST` | `/api/admin/users/:id/notify` | support |
| `POST` | `/api/admin/users/:id/notes` | support |
| `GET` | `/api/admin/kyc/:id` | finance |
| `POST` | `/api/admin/users/:id/kyc` | finance |
| `POST` | `/api/admin/users/:id/role` | admin |
| `POST` | `/api/admin/users/:id/password` | admin |
| `POST` | `/api/admin/users/:id/profile` | admin |
| `POST` | `/api/admin/users/:id/vip` | admin |
| `POST` | `/api/admin/users/:id/limits` | admin |
| `GET/POST` | `/api/admin/staff` | admin |
| `GET` | `/api/admin/ledger`, `/ledger/journals/:id` | finance |
| `GET/POST` | `/api/admin/adjustments` | finance |
| `POST` | `/api/admin/adjustments/:id/approve` | finance (different user) |
| `POST` | `/api/admin/adjustments/:id/reject` | finance |
| `GET` | `/api/admin/reconciliation` | finance |
| `GET` | `/api/admin/export/orders.csv`, `/export/users.csv` | finance |
| `GET/PATCH` | `/api/admin/settings` | admin |
| `GET` | `/api/admin/audit` | admin |
| `GET` | `/api/admin/support/tickets` | support |
| `POST` | `/api/admin/support/tickets/:id/reply` | support |
| `GET` | `/api/admin/health` | finance |

---

## Configuration

Copy `.env.example` to `.env` (or export the variables). The important ones:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `4000` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address |
| `DB_FILE` | `./data/meteorpay.db` | SQLite file |
| `FRONTEND_DIR` | `../meteorpay-web` | Static app to serve at `/` |
| `APP_SECRET` | dev value | HMAC key for tokens (**must change**) |
| `ACCESS_TTL_MINUTES` | `720` | User session lifetime |
| `ADMIN_TTL_MINUTES` | `120` | Admin session lifetime |
| `TRUST_PROXY` | off | Set `1` behind Caddy/nginx so rate limits see real IPs |
| `LOGIN_MAX_ATTEMPTS` | `5` | Failed logins per IP before the account locks |
| `LOGIN_WINDOW_MINUTES` | `15` | Window in which failures are counted |
| `LOGIN_LOCK_MINUTES` | `15` | Lockout duration after too many failures |
| `AUTO_SETTLE_SECONDS` | `10` | `0` = fully manual review |
| `BOOTSTRAP_ON_BOOT` | `1` | Initialise schema/settings/ledger accounts on an empty database (never creates users) |

The server refuses to start in production (`NODE_ENV=production`) while `APP_SECRET` is
still the development default.

---

## Testing

```bash
npm test
```

The suite boots the app on an ephemeral port with a temporary SQLite file and exercises
auth, validation, every order type, rewards, team rebates, ledger balance, admin
permissions, maker-checker, support chat and payout cards, plus the hardening checks:
security headers, weak-password rejection, admin-scope separation and login lockout.

---

## Security notes

**Authentication and sessions**

- Passwords are hashed with `scrypt` (N=16384) and a random per-user salt; tokens are
  HMAC-SHA256 signed and backed by a `sessions` row, so logout, force-logout and expiry
  are enforced server-side.
- Back-office tokens carry `scope=admin`; the whole `/api/admin` surface rejects tokens
  minted by the customer app, so a staff member's app session cannot open the back office.
- Failed logins are counted per account and per IP (`LOGIN_*` above). Five bad attempts
  lock that phone for 15 minutes; a distributed attempt still hits the account ceiling.
  Unknown phone numbers run a throwaway `scrypt` check so response time does not reveal
  whether the account exists.
- New passwords require 8+ characters and reject common/breached-style choices; staff
  creation requires 10+. Login itself accepts legacy passwords so existing users are not
  locked out by a policy change.
- Any non-`active` account is rejected by the auth middleware, not only at login, so
  freezing a user cuts live tokens immediately.

**Transport and browser hardening**

- `Content-Security-Policy` with `script-src 'self'`, `frame-ancestors 'none'`,
  `object-src 'none'`, a restricted `connect-src` and an image/font allow-list. Inline
  event handlers are therefore inert even if a value slips through.
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy:
  no-referrer`, a restrictive `Permissions-Policy`, COOP/CORP, and HSTS in production.
- Every `/api` response is `Cache-Control: no-store`; all user- and admin-supplied text is
  HTML-escaped before it reaches `innerHTML` in both SPAs.
- `TRUST_PROXY` is off by default so a direct client cannot spoof `X-Forwarded-For` and
  bypass the rate limiter. Set it to `1` when a single proxy is in front.

**Input, money and operations**

- Order amounts, limits, fees and rewards are recomputed on the server; the client cannot
  choose its own rate or bonus.
- A UTR can only be used once (partial unique index).
- CSV exports neutralise spreadsheet formula injection (`=`, `+`, `-`, `@`) and strip
  control characters.
- KYC uploads are limited to five files, 375 KB each, and only PNG/JPEG/WebP/PDF. They are
  stored as provided; a production deployment needs encrypted object storage, malware
  scanning and a retention policy.
- Admin actions are written to `audit_log` with the actor and IP; maker-checker blocks
  self-approval of adjustments.
- Rate limiting is in-process. Run one API instance, or move the limiter and login guard
  to Redis before scaling horizontally.

---

## Payments (deliberately not wired yet)

The order service is the seam where a payment provider will plug in. Today settlement is
manual or timer-based; no PSP, payout or custody call is made.

The planned split, when payments are added:

1. **Collections** (UPI/cards) - a direct Indian PSP adapter that confirms the UTR and
   emits a webhook, replacing the admin approval for buys.
2. **Payouts** - a payout provider adapter for bank/UPI withdrawals, replacing manual
   marking of `payout_clearing`.
3. **Crypto** - a custody provider for deposit addresses and on-chain confirmation for
   USDT recharge/withdraw.

Each adapter should only translate an external event into a call to the existing
`orders.approve()` / `orders.reject()` functions, so the ledger and invariants stay
unchanged.

---

## Troubleshooting

- **`node:sqlite` not found** - upgrade to Node 22.5+ (24.x recommended).
- **Port in use** - set `PORT` or stop the other process.
- **Stale test data** - `npm run reset` on a development database only.
- **Admin sees 401** - tokens expire after `ADMIN_TTL_MINUTES`; sign in again.
- **Admin login says "Failed to fetch"** - the panel could not reach the API. Either the
  server is not running (start it with `npm start`, or double-click `start.cmd`), or the
  panel was opened as a file. Always use `http://127.0.0.1:4000/admin`. The panel now
  probes `/api/health` on load and, when opened from `file://` or another static host,
  automatically points itself at `http://127.0.0.1:4000/api`. The resolved API address is
  shown under the login form.
