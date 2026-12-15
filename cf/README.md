# `cf/` — X Pay on Cloudflare Workers

A second runtime for `meteorpay-api`. It runs the **same route files, services
and business rules**; only the plumbing underneath differs. The Node server
stays in `meteorpay-api/` and keeps working (its 40-test suite still passes).

Beginner walkthrough: [`DEPLOY-STEPS.md`](./DEPLOY-STEPS.md).

---

## Why a Durable Object

The data layer is synchronous (`node:sqlite` → `db.run()` returns immediately,
inside `tx()` callbacks that expect that). D1 is async, so porting would mean
rewriting every service and route. A Durable Object's SQL storage is *also*
synchronous:

```
ctx.storage.sql.exec(sql, ...params).toArray()   // no await
ctx.storage.transactionSync(fn)                  // no await
```

So one Durable Object (always `idFromName("main")`) holds the whole database and
answers HTTP exactly like the Node process did: one instance, one database, no
cross-request races.

Two free-plan facts that make this viable:

| Limit | Consequence |
| --- | --- |
| Durable Objects get **30 s CPU per request** (front Workers get 10 ms) | `scrypt` password hashing (N=16384) fits comfortably |
| SQLite-backed Durable Objects are available on the free plan | no paid plan needed |

The front Worker does almost nothing: it forwards `/api/*` to the DO and returns
static assets, so the 10 ms limit never applies to real work.

---

## Layout

| File | Role |
| --- | --- |
| `src/index.mjs` | Worker entry: `/api/*` and `/__*` → DO, everything else → static assets. Also the cron handler. |
| `src/env.mjs` | Bridges Cloudflare bindings onto `globalThis.__MP_ENV__` before `config.js` evaluates. Imported first, on purpose. |
| `src/do.mjs` | The `AppServer` Durable Object: installs the SQL/transaction hooks, runs `migrate()` + `bootstrap()` once, serves the API, and owns `/__settle`, `/__import`, `/__setup`. |
| `src/express.js` | Express-compatible shim: `use/get/post/patch/delete`, `:params`, mounted routers, 4-arg error middleware, `res.status/json/send/sendStatus/setHeader`, `res.on("finish")`. |
| `src/sqlite.js` | `node:sqlite` shim over `ctx.storage.sql`: `prepare/exec/run/get/all`, `last_insert_rowid()`, `changes()`, `PRAGMA table_info` → `pragma_table_info()`, statement splitting. |
| `src/fs.js` | `node:fs` shim: only `schema.sql` exists (inlined by the build), everything else reports absent. |
| `src/static.js` | Mirrors `express.static`: `/` → `index.html`, `/admin` → `admin/index.html`, extension-less fallbacks. |
| `src/handler.mjs` | `Request` → shim `req`/`res` → `Response`, including JSON/form body limits and parse errors. |
| `src/staff.mjs` | First-admin provisioning; same rules as `src/scripts/create-admin.js`. |
| `scripts/build.mjs` | Stages `public/` (web app + `/admin`) and inlines `schema.sql` as a module. |
| `scripts/dump.mjs` / `import.mjs` | Move the Node SQLite database into a fresh deployment. |
| `scripts/e2e.mjs` | 21 black-box checks against a running deployment. |
| `scripts/setup-admin.mjs` | Create/reset an admin account on a deployment. |

---

## Changes made to `meteorpay-api/src` (all plumbing)

| File | Change | Why |
| --- | --- | --- |
| `app.js` (new) | `createApp()` extracted from `server.js` | Lets both runtimes mount identical middleware/routes; `server.js` keeps the listener, timer and shutdown. |
| `config.js` | Values read through `envValue()`, which prefers `globalThis.__MP_ENV__` and falls back to `process.env` | Workers have no `process.env` at module scope. Without this the Worker silently ran in development mode (CORS `*`, dev secret, lax limits). |
| `db.js` | `tx()` delegates to `globalThis.__MP_TX__` when installed | DOs forbid `BEGIN IMMEDIATE`; `transactionSync` owns transactions (the `PRAGMA table_info` → `pragma_table_info` translation lives in `cf/src/sqlite.js`). |
| `lib/crypto.js` | Dummy timing hash built on first use instead of at import | Workers forbid randomness in global scope. |
| `lib/uptime.js` (new) | `process.uptime()` with isolate-age fallback | `process.uptime` is absent on Workers. |

No route, service, or rule file was touched. Bonus tiers, ₹120 USDT, ₹500
minimum withdrawal, manual approval, maker-checker and the ledger postings are
byte-identical code.

---

## Commands

```powershell
npm install          # once
npm run build        # stage public/ + inline schema.sql
npm run dev          # build + wrangler dev on http://127.0.0.1:8787
npm run deploy       # build + wrangler deploy
npx wrangler tail    # live logs
npm run dump         # Node SQLite -> .data/dump.json
npm run import -- --url <worker-url> --token <IMPORT_TOKEN>
npm run export -- --url <worker-url> --token <IMPORT_TOKEN>   # live backup -> .data/backup-<time>.json
npm run e2e -- --url http://127.0.0.1:8787 --token <IMPORT_TOKEN>
```

Secrets: `APP_SECRET`, `IMPORT_TOKEN`, `CRON_TOKEN` (`npx wrangler secret put NAME`).
Non-secret settings live in `wrangler.jsonc` → `vars`.

**Backups:** run `npm run export` on a schedule (or before any risky change). The
JSON keeps every table and can be restored with `npm run import` into a fresh
deployment, which is the only restore path — `/__import` refuses a non-empty
database. Both endpoints use `IMPORT_TOKEN`, so deleting that secret after setup
disables backup *and* restore; keep it and treat it as a password instead.

---

## Behaviour differences from the Node server

These are intentional and do not change any rule:

1. **Settlement runs every 5 minutes** (cron) instead of a 2-second timer. It
   only ever touches the retired `sell` flow, and `AUTO_SETTLE_SECONDS` is `0`
   by default on the Worker, so nothing auto-settles unless an admin opts in.
2. **Request logging** goes to `wrangler tail` (`LOG_REQUESTS=0` by default).
3. **Rate limiting** counts per isolate, exactly as the Node version counts per
   process. The 600 req/min ceiling per IP is unchanged.
4. **`npm run admin:create`** is Node-only; use `scripts/setup-admin.mjs`
   (identical validation and upsert).
5. **Static files** are served by Workers Static Assets with the same paths and
   the same hardening headers (`public/_headers` mirrors `middleware/security.js`).

## Known limits on the free plan

100,000 requests/day · 1 GB per Durable Object (5 GB per account) · 148 static
files / 1.8 MB · 30 s CPU per DO request. Requests over quota fail for the rest
of the day rather than billing you — the app is not designed for high volume.
