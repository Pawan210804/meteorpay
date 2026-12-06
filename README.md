# MeteorPay

A production-style MeteorPay platform: a mobile-first web app (USDT <-> RP exchange)
backed by an Express + SQLite API with a double-entry ledger and a maker-checker back
office.

## Repository layout

```
meteorpay/
├─ meteorpay-api/     Express API, SQLite ledger, admin back office, tests
├─ meteorpay-web/     Mobile-first single-page app (served by the API at /)
└─ README.md
```

The API serves both surfaces on one origin:

| Surface | URL |
| --- | --- |
| Mobile app | `http://127.0.0.1:4000/` |
| Back office | `http://127.0.0.1:4000/admin` |
| Health check | `http://127.0.0.1:4000/api/health` |

## Quick start

```bash
cd meteorpay-api
npm install
npm run init
npm run admin:create -- --phone 9123456789 --password "a long unique password" --name "Owner"
npm start
```

A new database starts empty: no customers and no staff. Create the owner account with
`admin:create`, then register customers from the app's sign-up screen.

## Documentation

- `meteorpay-api/README.md` - API, ledger, roles, configuration and operations
- `meteorpay-api/DEPLOY.md` - Docker, VPS, HTTPS, backups and the go-live checklist
- `meteorpay-web/README.md` - screens, structure and how the app talks to the API

## Important

- Payments are not wired to a real PSP. Buy/sell/withdraw orders are settled by a human
  in the back office (or by the optional auto-settle worker). Treat a deployment without
  real rails as staging, not a place to take real money.
- Never commit `meteorpay-api/data/`, `.env` files or database backups. They are ignored
  by `.gitignore`.
- Before going public: set a random `APP_SECRET`, use HTTPS, keep
  `AUTO_SETTLE_SECONDS=0`, and provision every staff account yourself.
