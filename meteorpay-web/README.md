# MeteorPay - Mobile Web App

A mobile-first MeteorPay client (USDT <-> RP exchange) built as a single-page web app
using the product's image assets. The app is served by `meteorpay-api` and every account
action is backed by the real API: authentication, double-entry ledger, orders, team
rebates, rewards and support.

## Run it

```bash
cd meteorpay-api
npm install
npm run init       # create the database (no accounts are created)
npm run admin:create -- --phone 9123456789 --password "a long unique password" --name "Owner"
npm start          # http://127.0.0.1:4000
```

The API serves this frontend at `/` and the back office at `/admin`, so everything is
same-origin. Open `http://127.0.0.1:4000/` and create the first customer account from the
registration screen.

> The API must be running. If it is not reachable, the app shows a service-unavailable
> message and never falls back to local or fabricated data.

## Screens

| Area | Screens |
| --- | --- |
| Onboarding | Splash, 3-step intro, login, register |
| Core | Home, Buy RP, Sell RP, Offline recharge, Mine |
| Wallet | USDT recharge (TRC20/ERC20/BEP20 + QR), Withdraw (bank/UPI/USDT) |
| Growth | Team (3 levels), Invitation rewards, Rankings (daily/weekly/all-time), Newcomer 7-day bonus |
| Activity | Transaction records, Notifications |
| Account | Profile, Bank accounts & UPI, Security centre, Settings |
| Support | Live chat, Video tutorials with image viewer, About, Terms, Privacy |

## Features

- Animated splash -> onboarding -> authentication flow with validation
- Balance visibility toggle, live stats, banner carousel
- Buy flow with UPI/bank payment sheet, 15-minute countdown, UTR validation and success receipt
- Sell flow with fee calculation, settlement preview and pending-order processing
- USDT recharge with network switching, generated deposit QR and copy-to-clipboard
- Withdrawals to bank, UPI or TRC20 with fee breakdown and validation
- Team screen with level tabs, commission totals and share sheet
- Invitation milestones with claimable rewards
- Rankings podium with original medal artwork and period tabs
- 7-day newcomer check-in with escalating rewards
- Transaction history with category filters and detail modals
- Support chat with quick replies and automated responses
- Theme-consistent toasts, sheets and modals; full back-navigation stack
- Session restore from a server-issued token

## Structure

```
meteorpay-web/
├─ index.html
├─ manifest.webmanifest
├─ api/health            # static health stub for hosts that need one
├─ css/styles.css        # design system + all screen styles
├─ js/
│  ├─ icons.js           # inline SVG icon library
│  ├─ store.js           # in-memory state, formatting and shared helpers
│  ├─ api.js             # API adapter (token, hydrate, login, refresh)
│  ├─ screens.js         # splash, onboarding, auth, home, buy, sell, offline, mine
│  ├─ screens-extra.js   # recharge, withdraw, team, invite, ranking, award, records, tutorials
│  ├─ screens-tail.js    # notifications, settings, profile, cards, security, support, legal
│  └─ app.js             # router, events, payments, rewards, chat
└─ assets/               # original product images
```

## How the API connection works

`js/api.js` exposes `MP.remote`, `MP.api(path, opts)`, `MP.login`, `MP.logout`,
`MP.refresh` and `MP.hydrate(snapshot)`.

- The auth token is kept in `localStorage` under `mp_token`.
- `MP.hydrate` mutates the existing `MP.state` object in place, so the `const S = MP.state`
  references captured by the screen modules stay valid.
- The server is the source of truth; state is never written back to `localStorage`.
- On load the app probes `/api/health`. A split-host deployment can set `window.MP_API`
  in a script served from its own origin.

## Notes

- Payments are intentionally not integrated yet. Buy/sell/withdraw orders are settled by
  the backend (auto-settle timer or an admin in `/admin`), never by a real PSP.
- Rates, fees and limits are configurable from the admin panel and are fetched from
  `/api/config` on sign-in.
- This project is not affiliated with the original app's operators.
