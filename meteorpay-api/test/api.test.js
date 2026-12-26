"use strict";
/**
 * End-to-end API tests.
 *   npm test
 *
 * Runs against a throwaway SQLite file and a real HTTP listener.
 */
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const test = require("node:test");
const assert = require("node:assert/strict");

const TMP_DB = path.join(os.tmpdir(), `meteorpay-test-${process.pid}-${Date.now()}.db`);
process.env.DB_FILE = TMP_DB;
process.env.PORT = "0";
process.env.BOOTSTRAP_ON_BOOT = "1";
process.env.AUTO_SETTLE_SECONDS = "1";
process.env.LOG_REQUESTS = "0";
process.env.NODE_ENV = "test";

const app = require("../src/server");
const { server } = app;
const { get, all } = require("../src/db");
const { buckets: rateBuckets } = require("../src/middleware/rateLimit");
const { seedTestData } = require("./fixtures");

let base;
const tokens = {};
const ctx = {};

function api(method, url, { token, body, headers } = {}) {
  return fetch(base + url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(async (res) => {
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, body: json };
  });
}

// Some flows need an admin before the dedicated admin test runs.
async function adminToken() {
  if (tokens.admin) return tokens.admin;
  const login = await api("POST", "/api/admin/login", {
    body: { phone: "9000000001", password: "Test-Admin-2026!" },
  });
  assert.equal(login.status, 200);
  tokens.admin = login.body.token;
  return tokens.admin;
}

test.before(async () => {
  if (!server.listening) {
    await new Promise((resolve) => server.once("listening", resolve));
  }
  base = `http://127.0.0.1:${server.address().port}`;
  seedTestData();
});

test.after(() => {
  server.close();
  setTimeout(() => {
    try {
      fs.rmSync(TMP_DB, { force: true });
      fs.rmSync(TMP_DB + "-wal", { force: true });
      fs.rmSync(TMP_DB + "-shm", { force: true });
    } catch {
      /* ignore */
    }
  }, 200).unref();
});

/* ---------------- health ---------------- */

test("health reports a balanced ledger", async () => {
  const res = await api("GET", "/api/health");
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.service, "meteorpay-api");
});

/* ---------------- auth ---------------- */

test("login rejects a bad password", async () => {
  const res = await api("POST", "/api/auth/login", {
    body: { phone: "9876543210", password: "wrongpass" },
  });
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, "unauthorized");
});

test("customer can sign in", async () => {
  const res = await api("POST", "/api/auth/login", {
    body: { phone: "9876543210", password: "Test-Customer-2026!" },
  });
  assert.equal(res.status, 200);
  assert.ok(res.body.token);
  tokens.user = res.body.token;
  ctx.state = res.body.state;
  assert.equal(ctx.state.user.name, "Test Customer");
  assert.ok(ctx.state.balances.rp > 0);
});

test("state requires authentication", async () => {
  const res = await api("GET", "/api/state");
  assert.equal(res.status, 401);
});

test("state matches the shape the mobile UI renders", async () => {
  const res = await api("GET", "/api/state", { token: tokens.user });
  assert.equal(res.status, 200);
  const s = res.body.state;
  for (const key of [
    "user",
    "balances",
    "stats",
    "transactions",
    "cards",
    "team",
    "ranking",
    "notifications",
    "rewards",
    "settings",
    "chat",
  ]) {
    assert.ok(key in s, `missing ${key}`);
  }
  assert.equal(s.team.total, 11);
  assert.equal(s.team.levels[1], 6);
  assert.equal(s.team.levels[2], 3);
  assert.equal(s.team.levels[3], 2);
  assert.ok(Array.isArray(s.transactions) && s.transactions.length > 0);
  assert.ok(s.ranking.daily.length > 0);
});

test("registration validates and creates an account with a welcome bonus", async () => {
  const bad = await api("POST", "/api/auth/register", {
    body: { name: "T", phone: "123", email: "bad", password: "123" },
  });
  assert.equal(bad.status, 400);

  const noEmail = await api("POST", "/api/auth/register", {
    body: { name: "No Mail", phone: "9777000177", password: "valid-pass-123" },
  });
  assert.equal(noEmail.status, 400);
  assert.match(noEmail.body.error.message, /Email/i);

  const res = await api("POST", "/api/auth/register", {
    body: { name: "Test Trader", phone: "9812345678", email: "Trader@Example.com", password: "trader123", invite: "TESTREF01" },
  });
  assert.equal(res.status, 201);
  tokens.trader = res.body.token;
  ctx.trader = res.body.state;
  assert.equal(res.body.state.balances.rp, 50);
  assert.equal(res.body.state.user.email, "trader@example.com");
  assert.equal(res.body.state.user.inviteCode.startsWith("TESTTR"), true);
});

test("duplicate phone is rejected", async () => {
  const res = await api("POST", "/api/auth/register", {
    body: { name: "Clone", phone: "9876543210", email: "clone@example.com", password: "clone-user-9876" },
  });
  assert.equal(res.status, 409);
});

test("phone numbers that start with 91 or carry a country code are handled", async () => {
  // 9123456789 is a normal 10-digit number that happens to start with "91".
  const local = await api("POST", "/api/auth/register", {
    body: { name: "Prefix User", phone: "9123456789", email: "prefix@example.com", password: "prefix1234" },
  });
  assert.equal(local.status, 201);
  assert.equal(local.body.state.user.phone, "9123456789");

  const withCode = await api("POST", "/api/auth/login", {
    body: { phone: "+919123456789", password: "prefix1234" },
  });
  assert.equal(withCode.status, 200);

  const withZero = await api("POST", "/api/auth/login", {
    body: { phone: "09876543210", password: "Test-Customer-2026!" },
  });
  assert.equal(withZero.status, 200);
});

/* ---------------- buy ---------------- */

test("buy order credits RP with the bonus after settlement", async () => {
  const before = (await api("GET", "/api/state", { token: tokens.user })).body.state.balances.rp;
  const proofPng =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  const badProof = await api("POST", "/api/orders/buy", {
    token: tokens.user,
    body: { amount: 2000, method: "upi", utr: "PROOFBAD001", proof: "javascript:alert(1)" },
  });
  assert.equal(badProof.status, 400);

  const created = await api("POST", "/api/orders/buy", {
    token: tokens.user,
    headers: { "Idempotency-Key": "buy-test-1" },
    body: { amount: 2000, method: "upi", utr: "TESTUTR0001", proof: proofPng },
  });
  assert.equal(created.status, 201);
  const order = created.body.order;
  assert.equal(order.status, "pending");
  assert.equal(order.amount, 2000);
  // Screenshot bytes stay out of the customer payload and app state.
  assert.equal(order.proofUrl, undefined);
  assert.equal(JSON.stringify(created.body.state).includes(proofPng), false);

  const adminLoginEarly = await api("POST", "/api/admin/login", {
    body: { phone: "9000000001", password: "Test-Admin-2026!" },
  });
  const list = await api("GET", "/api/admin/orders?q=" + encodeURIComponent(order.id), {
    token: adminLoginEarly.body.token,
  });
  const listed = list.body.orders.find((o) => o.public_id === order.id);
  assert.equal(Number(listed.has_proof), 1);
  assert.equal(listed.proofUrl, undefined);
  const detail = await api("GET", "/api/admin/orders/" + order.id, { token: adminLoginEarly.body.token });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.order.proofUrl, proofPng);

  // idempotent replay returns the same order, not a second one
  const replay = await api("POST", "/api/orders/buy", {
    token: tokens.user,
    headers: { "Idempotency-Key": "buy-test-1" },
    body: { amount: 2000, method: "upi", utr: "TESTUTR0001" },
  });
  assert.equal(replay.body.order.id, order.id);

  const dup = await api("POST", "/api/orders/buy", {
    token: tokens.user,
    body: { amount: 2000, method: "upi", utr: "TESTUTR0001" },
  });
  assert.equal(dup.status, 409);

  await new Promise((r) => setTimeout(r, 1500));
  const check = await api("POST", `/api/orders/${order.id}/check`, { token: tokens.user });
  assert.equal(check.body.order.status, "pending");
  assert.equal(Math.round(check.body.state.balances.rp - before), 0);

  const adminLogin = await api("POST", "/api/admin/login", {
    body: { phone: "9000000001", password: "Test-Admin-2026!" },
  });
  const approved = await api("POST", `/api/admin/orders/${order.id}/approve`, { token: adminLogin.body.token });
  assert.ok(["success", "completed"].includes(approved.body.order.status));
  const after = (await api("GET", "/api/state", { token: tokens.user })).body.state.balances.rp;
  assert.equal(Math.round(after - before), 2060);
  ctx.rpAfterBuy = after;
});

test("buy orders apply tiered bonus rates (3% to 18%)", async () => {
  const { getBuyBonusPct } = require("../src/services/orders");
  assert.equal(getBuyBonusPct(100 * 100), 3);
  assert.equal(getBuyBonusPct(3000 * 100), 3);
  assert.equal(getBuyBonusPct(5000 * 100), 5);
  assert.equal(getBuyBonusPct(10000 * 100), 8);
  assert.equal(getBuyBonusPct(15000 * 100), 12);
  assert.equal(getBuyBonusPct(20000 * 100), 15);
  assert.equal(getBuyBonusPct(30000 * 100), 18);
});

test("a rejected order frees its UTR for a corrected resubmission", async () => {
  const utr = "REUSEUTR0001";
  const first = await api("POST", "/api/orders/buy", {
    token: tokens.user,
    body: { amount: 500, method: "upi", utr },
  });
  assert.equal(first.status, 201);

  const rejected = await api("POST", `/api/admin/orders/${first.body.order.id}/reject`, {
    token: await adminToken(),
    body: { reason: "Wrong amount" },
  });
  assert.equal(rejected.status, 200);

  const again = await api("POST", "/api/orders/buy", {
    token: tokens.user,
    body: { amount: 500, method: "upi", utr },
  });
  assert.equal(again.status, 201);
});

/* ---------------- sell ---------------- */

test("sell locks RP and settles to USDT", async () => {
  const state = (await api("GET", "/api/state", { token: tokens.user })).body.state;
  const beforeRp = state.balances.rp;
  const beforeUsdt = state.balances.usdt;
  const beforeLocked = state.balances.lockedRp;

  const res = await api("POST", "/api/orders/sell", {
    token: tokens.user,
    body: { amount: 1000, cardId: state.cards[0] && state.cards[0].id },
  });
  assert.equal(res.status, 201);
  const order = res.body.order;
  assert.equal(order.status, "pending");

  // RP is locked immediately
  const locked = res.body.state.balances;
  assert.equal(Math.round(locked.rp), Math.round(beforeRp - 1000));
  assert.equal(Math.round(locked.lockedRp - beforeLocked), 1000);

  await new Promise((r) => setTimeout(r, 1500));
  const check = await api("POST", `/api/orders/${order.id}/check`, { token: tokens.user });
  assert.equal(check.body.order.status, "success");
  const after = check.body.state.balances;
  assert.equal(Math.round(after.rp), Math.round(beforeRp - 1000));
  assert.ok(after.usdt > beforeUsdt, "USDT should increase");
  assert.ok(after.lockedRp <= beforeLocked, "the order lock must be released");
});

test("sell above balance is rejected", async () => {
  const res = await api("POST", "/api/orders/sell", {
    token: tokens.user,
    body: { amount: 99_000_000 },
  });
  assert.equal(res.status, 400);
});

/* ---------------- recharge / withdraw ---------------- */

test("USDT deposits below 100 USDT are rejected", async () => {
  const proofPng =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const res = await api("POST", "/api/orders/recharge", {
    token: tokens.user,
    body: { amount: 99, network: "BINANCE", proof: proofPng },
  });
  assert.equal(res.status, 400);
  assert.match(res.body.error.message, /Minimum deposit is 100 USDT/);
});

test("USDT recharge waits for admin approval, then credits the wallet and RP bonus", async () => {
  const before = (await api("GET", "/api/state", { token: tokens.user })).body.state.balances;
  const proofPng =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const res = await api("POST", "/api/orders/recharge", {
    token: tokens.user,
    body: { amount: 100, network: "BINANCE", txHash: "abc123def456", proof: proofPng },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.order.status, "pending");
  assert.equal(res.body.order.meta.network, "BINANCE");
  const rechargeDetail = await api("GET", "/api/admin/orders/" + res.body.order.id, { token: await adminToken() });
  assert.equal(rechargeDetail.body.order.proofUrl, proofPng);

  // Deposits are manual: the auto-settle worker must leave them alone.
  await new Promise((r) => setTimeout(r, 1500));
  const check = await api("POST", `/api/orders/${res.body.order.id}/check`, { token: tokens.user });
  assert.equal(check.body.order.status, "pending");
  assert.ok(check.body.state.balances.usdt <= before.usdt + 0.001);
  assert.equal(Math.round(check.body.state.balances.rp), Math.round(before.rp));

  const approved = await api("POST", `/api/admin/orders/${res.body.order.id}/approve`, {
    token: await adminToken(),
  });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.order.status, "completed");

  const after = (await api("GET", "/api/state", { token: tokens.user })).body.state.balances;
  assert.ok(after.usdt >= before.usdt + 100 - 0.001);
  // 100 USDT earns the ₹500 recharge bonus.
  assert.equal(Math.round(after.rp - before.rp), 500);
});

test("customer withdrawal requests are disabled", async () => {
  const state = (await api("GET", "/api/state", { token: tokens.user })).body.state;
  const res = await api("POST", "/api/orders/withdraw", {
    token: tokens.user,
    body: { amount: 1000, method: "upi", cardId: state.cards[0].id },
  });
  assert.equal(res.status, 403);
  assert.match(res.body.error.message, /admin/i);
});

test("admin payout validates amount, balance and payout account", async () => {
  const state = (await api("GET", "/api/state", { token: tokens.user })).body.state;
  const admin = await adminToken();

  const noCard = await api("POST", `/api/admin/users/${state.user.id}/payout`, {
    token: admin,
    body: { amount: 500, cardId: 999999 },
  });
  assert.equal(noCard.status, 400);
  assert.match(noCard.body.error.message, /payout account/i);

  const tooMuch = await api("POST", `/api/admin/users/${state.user.id}/payout`, {
    token: admin,
    body: { amount: Math.ceil(state.balances.rp) + 10_000, cardId: state.cards[0].id },
  });
  assert.equal(tooMuch.status, 400);
  assert.match(tooMuch.body.error.message, /balance/i);

  const badAmount = await api("POST", `/api/admin/users/${state.user.id}/payout`, {
    token: admin,
    body: { amount: 0, cardId: state.cards[0].id },
  });
  assert.equal(badAmount.status, 400);
});

test("admin payout has no fee, debits RP and shows full payout account details", async () => {
  const added = await api("POST", "/api/cards", {
    token: tokens.user,
    body: {
      kind: "bank",
      bank: "HDFC Bank",
      holder: "Test Customer",
      number: "123456789012",
      ifsc: "HDFC0001234",
    },
  });
  assert.equal(added.status, 201);
  assert.equal(added.body.card.number, "9012");

  const upi = await api("POST", "/api/cards", {
    token: tokens.user,
    body: { kind: "upi", holder: "Test Customer", upi: "test.customer@ybl" },
  });
  assert.equal(upi.status, 201);

  const me = (await api("GET", "/api/state", { token: tokens.user })).body.state;
  assert.ok(me.cards.filter((c) => c.kind === "bank").length >= 1);
  assert.ok(me.cards.filter((c) => c.kind === "upi").length >= 2, "customer can keep several accounts");

  const admin = await adminToken();
  const adminDetail = await api("GET", `/api/admin/users/${me.user.id}`, { token: admin });
  assert.equal(adminDetail.status, 200);
  const adminBank = adminDetail.body.cards.find((c) => c.kind === "bank" && c.account_no === "123456789012");
  assert.ok(adminBank, "admin sees the full account number");
  assert.equal(adminBank.ifsc, "HDFC0001234");
  assert.equal(adminBank.holder, "Test Customer");

  const rpBefore = me.balances.rp;
  const lockedBefore = me.balances.lockedRp;
  const payout = await api("POST", `/api/admin/users/${me.user.id}/payout`, {
    token: admin,
    body: { amount: 500, cardId: added.body.card.id },
  });
  assert.equal(payout.status, 201);
  assert.equal(payout.body.order.status, "completed");
  assert.equal(payout.body.order.meta.fee, 0);
  assert.equal(payout.body.order.meta.net, 500);
  assert.match(payout.body.order.meta.ref, /123456789012/);
  assert.match(payout.body.order.meta.ref, /HDFC0001234/);
  assert.match(payout.body.order.meta.ref, /Test Customer/);

  const after = (await api("GET", "/api/state", { token: tokens.user })).body.state;
  assert.equal(Math.round(rpBefore - after.balances.rp), 500);
  assert.equal(Math.round(after.balances.lockedRp), Math.round(lockedBefore));
  const orderPublicId = payout.body.order.public_id;
  const historyRow = after.transactions.find((t) => t.id === orderPublicId);
  assert.ok(historyRow, "payout appears in customer history");
  assert.equal(historyRow.status, "success");

  const detailAfter = await api("GET", `/api/admin/users/${me.user.id}`, { token: admin });
  assert.ok(detailAfter.body.orders.some((o) => o.id === orderPublicId && o.status === "success"));
});

/* ---------------- rewards ---------------- */

test("newcomer reward can be claimed once per day", async () => {
  const first = await api("POST", "/api/rewards/newcomer/claim", { token: tokens.user });
  assert.equal(first.status, 200);
  assert.equal(first.body.day, 4);
  assert.equal(first.body.amount, 2500);

  const second = await api("POST", "/api/rewards/newcomer/claim", { token: tokens.user });
  assert.equal(second.status, 409);
});

test("invite milestone requires enough referrals", async () => {
  // slot 2 needs 10 team members; the fixture customer has 11
  const ok = await api("POST", "/api/rewards/invite/2/claim", { token: tokens.user });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.amount, 20_000);

  const trader = await api("POST", "/api/rewards/invite/3/claim", { token: tokens.trader });
  assert.equal(trader.status, 409);
});

/* ---------------- team / ledger ---------------- */

test("team rebate is paid to the upline on a completed trade", async () => {
  const traderState = (await api("GET", "/api/state", { token: tokens.trader })).body.state;
  assert.equal(traderState.team.total, 0);

  const parentBefore = (await api("GET", "/api/state", { token: tokens.user })).body.state;

  const res = await api("POST", "/api/orders/buy", {
    token: tokens.trader,
    body: { amount: 1000, method: "upi", utr: "TRADERUTR01" },
  });
  assert.equal(res.status, 201);
  await new Promise((r) => setTimeout(r, 1500));
  const adminLogin = await api("POST", "/api/admin/login", {
    body: { phone: "9000000001", password: "Test-Admin-2026!" },
  });
  await api("POST", `/api/admin/orders/${res.body.order.id}/approve`, { token: adminLogin.body.token });

  const parentAfter = (await api("GET", "/api/state", { token: tokens.user })).body.state;
  assert.ok(parentAfter.team.rebate > parentBefore.team.rebate, "upline should earn a rebate");
  assert.ok(parentAfter.balances.rp > parentBefore.balances.rp);
});

test("ledger stays balanced", async () => {
  const res = await api("GET", "/api/health");
  assert.equal(res.body.ok, true);
  const sum = get("SELECT COALESCE(SUM(amount),0) AS s FROM postings");
  assert.equal(Number(sum.s), 0);
});

/* ---------------- admin ---------------- */

test("admin endpoints reject regular users", async () => {
  const res = await api("GET", "/api/admin/overview", { token: tokens.user });
  assert.equal(res.status, 403);
});

test("admin can sign in and see the overview", async () => {
  const login = await api("POST", "/api/admin/login", {
    body: { phone: "9000000001", password: "Test-Admin-2026!" },
  });
  assert.equal(login.status, 200);
  tokens.admin = login.body.token;

  const res = await api("GET", "/api/admin/overview", { token: tokens.admin });
  assert.equal(res.status, 200);
  assert.ok(res.body.users.total >= 13);
  assert.equal(res.body.ledgerImbalance, 0);
});

test("admin can reject a pending order and locked RP is released", async () => {
  // Freeze auto-settlement so the order is guaranteed to still be pending when
  // the admin rejects it, and so no other order moves locked balances mid-test.
  await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { auto_settle_seconds: 0 },
  });

  const state = (await api("GET", "/api/state", { token: tokens.user })).body.state;
  const before = state.balances.rp;

  const created = await api("POST", "/api/orders/sell", {
    token: tokens.user,
    body: { amount: 500, cardId: state.cards[0].id },
  });
  const id = created.body.order.id;

  const lockedDuring = (await api("GET", "/api/state", { token: tokens.user })).body.state.balances.lockedRp;

  const rejected = await api("POST", `/api/admin/orders/${id}/reject`, {
    token: tokens.admin,
    body: { reason: "Test rejection" },
  });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.order.status, "rejected");

  const after = (await api("GET", "/api/state", { token: tokens.user })).body.state.balances;
  assert.equal(Math.round(after.rp), Math.round(before));
  assert.equal(Math.round(lockedDuring - after.lockedRp), 500);

  await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { auto_settle_seconds: 1 },
  });
});

test("admin settings update is persisted and validated", async () => {
  const res = await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { buy_bonus_pct: 3, auto_settle_seconds: 1 },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.settings.buy_bonus_pct, 3);

  const bad = await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { buy_bonus_pct: "lots" },
  });
  assert.equal(bad.status, 400);

  const upi = await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { upi_id: "new.collect@pty" },
  });
  assert.equal(upi.status, 200);
  assert.equal(upi.body.settings.upi_id, "new.collect@pty");
  const cfg = await api("GET", "/api/config", { token: tokens.user });
  assert.equal(cfg.status, 200);
  assert.equal(cfg.body.upi_id, "new.collect@pty");
  const state = await api("GET", "/api/state", { token: tokens.user });
  assert.equal(state.body.state.config.upi_id, "new.collect@pty");

  const badUpi = await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { upi_id: "not-a-upi" },
  });
  assert.equal(badUpi.status, 400);

  const upiName = await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { upi_name: "Rahul" },
  });
  assert.equal(upiName.status, 200);
  assert.equal(upiName.body.settings.upi_name, "Rahul");
  const cfgName = await api("GET", "/api/config", { token: tokens.user });
  assert.equal(cfgName.body.upi_name, "Rahul");
  const badName = await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { upi_name: "" },
  });
  assert.equal(badName.status, 400);

  const tinyPng = "data:image/png;base64,iVBORw0KGgo=";
  const qr = await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { buy_qr: tinyPng },
  });
  assert.equal(qr.status, 200);
  assert.equal(qr.body.settings.buy_qr, tinyPng);
  const cfgQr = await api("GET", "/api/config", { token: tokens.user });
  assert.equal(cfgQr.body.buy_qr, tinyPng);
  const badQr = await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { buy_qr: "javascript:alert(1)" },
  });
  assert.equal(badQr.status, 400);

  const reset = await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { upi_id: "paytm.s2yxmys@pty", upi_name: "Vishal", buy_qr: "" },
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.settings.upi_id, "paytm.s2yxmys@pty");
  assert.equal(reset.body.settings.upi_name, "Vishal");
  assert.equal(reset.body.settings.buy_qr, "");
});

test("maker-checker blocks a single admin approving their own adjustment", async () => {
  const state = (await api("GET", "/api/state", { token: tokens.user })).body.state;
  const before = state.balances.rp;
  const created = await api("POST", "/api/admin/adjustments", {
    token: tokens.admin,
    body: { userId: state.user.id, currency: "INR", amount: 10_000, reason: "Test credit" },
  });
  assert.equal(created.status, 201);
  const id = created.body.adjustment.id;

  const self = await api("POST", `/api/admin/adjustments/${id}/approve`, { token: tokens.admin });
  assert.equal(self.status, 403);

  const financeLogin = await api("POST", "/api/admin/login", {
    body: { phone: "9000000002", password: "Test-Finance-2026!" },
  });
  tokens.finance = financeLogin.body.token;

  const ok = await api("POST", `/api/admin/adjustments/${id}/approve`, { token: tokens.finance });
  assert.equal(ok.status, 200);

  const after = (await api("GET", "/api/state", { token: tokens.user })).body.state.balances.rp;
  assert.equal(Math.round((after - before) * 100), 10_000);
});

test("support chat returns a bot reply", async () => {
  const res = await api("POST", "/api/support/messages", {
    token: tokens.user,
    body: { text: "My deposit is not credited" },
  });
  assert.equal(res.status, 200);
  const last = res.body.messages[res.body.messages.length - 1];
  assert.equal(last.from, "bot");
  assert.match(last.text, /UTR|deposit/i);
});

test("payout cards can be added and removed", async () => {
  const added = await api("POST", "/api/cards", {
    token: tokens.user,
    body: { kind: "upi", upi: "test@okaxis", holder: "Test Customer" },
  });
  assert.equal(added.status, 201);

  const removed = await api("DELETE", `/api/cards/${added.body.card.id}`, { token: tokens.user });
  assert.equal(removed.status, 200);

  const list = await api("GET", "/api/cards", { token: tokens.user });
  assert.equal(list.body.cards.some((c) => c.id === added.body.card.id), false);
});

/* ---------------- admin: user administration ---------------- */

test("admin can filter, page and export users", async () => {
  const list = await api("GET", "/api/admin/users?role=user&limit=5", { token: tokens.admin });
  assert.equal(list.status, 200);
  assert.ok(list.body.total >= 10);
  assert.ok(list.body.users.length <= 5);
  assert.ok(list.body.users.every((u) => u.role === "user"));
  for (const key of ["active", "frozen", "closed", "kycPending", "staff"]) {
    assert.ok(key in list.body.counts, `missing count ${key}`);
  }

  const csv = await api("GET", "/api/admin/export/users.csv", { token: tokens.admin });
  assert.equal(csv.status, 200);
  assert.match(csv.body.raw, /user_id,name,phone,role,status/);
});

test("admin can inspect a user in detail", async () => {
  const trader = (await api("GET", "/api/state", { token: tokens.trader })).body.state.user;
  const res = await api("GET", `/api/admin/users/${trader.id}`, { token: tokens.admin });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.sessions));
  assert.ok(Array.isArray(res.body.notes));
  assert.ok(Array.isArray(res.body.ledger));
  assert.ok(res.body.orderStats.total >= 1);
  assert.equal(res.body.user.id, trader.id);
});

test("admin can freeze, unfreeze and reset a password", async () => {
  const trader = (await api("GET", "/api/state", { token: tokens.trader })).body.state.user;

  const noReason = await api("POST", `/api/admin/users/${trader.id}/status`, {
    token: tokens.admin,
    body: { status: "frozen" },
  });
  assert.equal(noReason.status, 400);

  const froze = await api("POST", `/api/admin/users/${trader.id}/status`, {
    token: tokens.admin,
    body: { status: "frozen", reason: "test hold" },
  });
  assert.equal(froze.status, 200);
  assert.equal((await api("GET", "/api/state", { token: tokens.trader })).status, 401);

  const blocked = await api("POST", "/api/auth/login", {
    body: { phone: "9812345678", password: "trader123" },
  });
  assert.equal(blocked.status, 403);

  const reopened = await api("POST", `/api/admin/users/${trader.id}/status`, {
    token: tokens.admin,
    body: { status: "active" },
  });
  assert.equal(reopened.status, 200);
  const back = await api("POST", "/api/auth/login", {
    body: { phone: "9812345678", password: "trader123" },
  });
  assert.equal(back.status, 200);
  tokens.trader = back.body.token;

  const reset = await api("POST", `/api/admin/users/${trader.id}/password`, {
    token: tokens.admin,
    body: {},
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.generated, true);
  assert.ok(reset.body.password.length >= 8);
  assert.equal((await api("GET", "/api/state", { token: tokens.trader })).status, 401);
  const resetHistory = await api("GET", "/api/admin/password-resets", { token: tokens.admin });
  assert.ok(
    resetHistory.body.history.some((r) => r.phone === "9812345678" && r.status === "approved"),
    "admin reset appears in password reset history"
  );

  const newLogin = await api("POST", "/api/auth/login", {
    body: { phone: "9812345678", password: reset.body.password },
  });
  assert.equal(newLogin.status, 200);
  tokens.trader = newLogin.body.token;
});

test("admin can set VIP level, limits and private notes", async () => {
  const trader = (await api("GET", "/api/state", { token: tokens.trader })).body.state.user;

  const vip = await api("POST", `/api/admin/users/${trader.id}/vip`, {
    token: tokens.admin,
    body: { vip: 3 },
  });
  assert.equal(vip.status, 200);

  const limits = await api("POST", `/api/admin/users/${trader.id}/limits`, {
    token: tokens.admin,
    body: { withdrawDailyLimit: 100_000 },
  });
  assert.equal(limits.status, 200);
  assert.equal(limits.body.limits.withdrawDailyLimit, 100_000);

  const note = await api("POST", `/api/admin/users/${trader.id}/notes`, {
    token: tokens.admin,
    body: { body: "Called about KYC" },
  });
  assert.equal(note.status, 201);

  const detail = await api("GET", `/api/admin/users/${trader.id}`, { token: tokens.admin });
  assert.equal(detail.body.user.vip, 3);
  assert.equal(detail.body.limits.withdrawDailyLimit, 100_000);
  assert.equal(detail.body.notes[0].body, "Called about KYC");

  // clearing the override falls back to the platform default
  const cleared = await api("POST", `/api/admin/users/${trader.id}/limits`, {
    token: tokens.admin,
    body: { withdrawDailyLimit: null },
  });
  assert.equal(cleared.status, 200);
  assert.equal("withdrawDailyLimit" in cleared.body.limits, false);
});

test("admin can edit a customer profile and send them a notification", async () => {
  const trader = (await api("GET", "/api/state", { token: tokens.trader })).body.state.user;

  const bad = await api("POST", `/api/admin/users/${trader.id}/profile`, {
    token: tokens.admin,
    body: { name: "Trader Renamed", email: "not-an-email" },
  });
  assert.equal(bad.status, 400);

  const updated = await api("POST", `/api/admin/users/${trader.id}/profile`, {
    token: tokens.admin,
    body: { name: "Trader Renamed", email: "trader@example.com" },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.user.name, "Trader Renamed");

  const notify = await api("POST", `/api/admin/users/${trader.id}/notify`, {
    token: tokens.admin,
    body: { title: "Payout sent", body: "Your withdrawal is on the way." },
  });
  assert.equal(notify.status, 201);

  const inbox = await api("GET", "/api/notifications", { token: tokens.trader });
  assert.equal(inbox.status, 200);
  assert.ok(inbox.body.notifications.some((n) => n.title === "Payout sent"));
});

test("admin can open a KYC document but customers cannot", async () => {
  const trader = (await api("GET", "/api/state", { token: tokens.trader })).body.state.user;

  const submitted = await api("POST", "/api/me/kyc", {
    token: tokens.trader,
    body: {
      documents: [
        { kind: "pan", fileName: "pan.png", dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==" },
      ],
    },
  });
  assert.equal(submitted.status, 200);

  const detail = await api("GET", `/api/admin/users/${trader.id}`, { token: tokens.admin });
  const doc = detail.body.kycDocs[0];
  assert.ok(doc && doc.has_file === 1);

  const denied = await api("GET", `/api/admin/kyc/${doc.id}`, { token: tokens.trader });
  assert.equal(denied.status, 403);

  const view = await api("GET", `/api/admin/kyc/${doc.id}`, { token: tokens.admin });
  assert.equal(view.status, 200);
  assert.match(view.body.document.dataUrl, /^data:image\/png/);
});

test("staff accounts can be created by an admin and are role limited", async () => {
  const finance = await api("POST", "/api/admin/login", {
    body: { phone: "9000000002", password: "Test-Finance-2026!" },
  });
  assert.equal(finance.status, 200);
  tokens.finance = finance.body.token;

  const denied = await api("POST", "/api/admin/staff", {
    token: tokens.finance,
    body: { name: "Nope", phone: "9555000111", password: "longpassword1", role: "support" },
  });
  assert.equal(denied.status, 403);

  const created = await api("POST", "/api/admin/staff", {
    token: tokens.admin,
    body: { name: "Support Two", phone: "9555000111", password: "longpassword1", role: "support" },
  });
  assert.equal(created.status, 201);
  const id = created.body.staff.id;

  const login = await api("POST", "/api/admin/login", {
    body: { phone: "9555000111", password: "longpassword1" },
  });
  assert.equal(login.status, 200);
  const supportToken = login.body.token;

  assert.equal((await api("GET", "/api/admin/users", { token: supportToken })).status, 200);
  assert.equal((await api("GET", "/api/admin/ledger", { token: supportToken })).status, 403);
  assert.equal((await api("GET", "/api/admin/reconciliation", { token: supportToken })).status, 403);

  const closed = await api("POST", `/api/admin/users/${id}/status`, {
    token: tokens.admin,
    body: { status: "closed", reason: "test cleanup" },
  });
  assert.equal(closed.status, 200);
  assert.equal(
    (await api("POST", "/api/admin/login", { body: { phone: "9555000111", password: "longpassword1" } })).status,
    403
  );
});

test("reconciliation adds up and balances the accounting equation", async () => {
  const res = await api("GET", "/api/admin/reconciliation", { token: tokens.admin });
  assert.equal(res.status, 200);
  assert.equal(res.body.imbalance, 0);

  const currencies = res.body.currencies.map((c) => c.currency).sort();
  assert.deepEqual(currencies, ["INR", "USDT"]);
  for (const c of res.body.currencies) {
    const rhs = c.liabilities + c.equity + c.revenue - c.expense;
    assert.equal(c.assets, rhs, `${c.currency}: assets ${c.assets} vs ${rhs}`);
  }
  assert.ok(res.body.customerFunds.some((f) => f.currency === "INR"));
  assert.ok(Array.isArray(res.body.accounts) && res.body.accounts.length > 5);
});

test("new admin tools are closed to regular users", async () => {
  for (const path of ["/api/admin/reconciliation", "/api/admin/users", "/api/admin/export/orders.csv"]) {
    assert.equal((await api("GET", path, { token: tokens.user })).status, 403, path);
  }
});

test("all ledger journals balance", async () => {
  const rows = all(
    `SELECT journal_id, currency, SUM(amount) AS s
       FROM postings GROUP BY journal_id, currency
      HAVING s != 0`
  );
  assert.deepEqual(rows, []);
});

/* ---------------- security hardening ---------------- */

test("security headers are set on API and HTML responses", async () => {
  const apiRes = await fetch(base + "/api/health");
  assert.equal(apiRes.headers.get("x-content-type-options"), "nosniff");
  assert.equal(apiRes.headers.get("x-frame-options"), "DENY");
  assert.match(apiRes.headers.get("content-security-policy") || "", /script-src 'self'/);
  assert.match(apiRes.headers.get("cache-control") || "", /no-store/);

  const page = await fetch(base + "/");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy") || "", /default-src 'self'/);
});

test("weak and common passwords are rejected at registration", async () => {
  const res = await api("POST", "/api/auth/register", {
    body: { name: "Weak User", phone: "9777000101", email: "weak@example.com", password: "password123" },
  });
  assert.equal(res.status, 400);
  assert.match(res.body.error.message, /common|predictable/i);
});

test("forgot password needs admin approval and signs out old sessions", async () => {
  rateBuckets.clear();
  const phone = "9777000133";
  const oldPass = "old-password-123";
  const newPass = "new-password-456";
  const created = await api("POST", "/api/auth/register", {
    body: { name: "Reset User", phone, email: "reset@example.com", password: oldPass },
  });
  assert.equal(created.status, 201);
  const oldToken = created.body.token;

  const weak = await api("POST", "/api/auth/forgot", {
    body: { phone, email: "wrong@example.com", password: "short" },
  });
  assert.equal(weak.status, 400);

  // Same generic answer for a number that has no account.
  const unknown = await api("POST", "/api/auth/forgot", {
    body: { phone: "9777000199", email: "nobody@example.com", password: newPass },
  });
  assert.equal(unknown.status, 200);
  assert.deepEqual(unknown.body, { ok: true, approved: false });

  // A wrong email never auto-approves; it queues for manual admin approval.
  const requested = await api("POST", "/api/auth/forgot", {
    body: { phone, email: "other@example.com", password: newPass },
  });
  assert.equal(requested.status, 200);
  assert.deepEqual(requested.body, { ok: true, approved: false });

  // Nothing changes until approval.
  const stillOld = await api("POST", "/api/auth/login", { body: { phone, password: oldPass } });
  assert.equal(stillOld.status, 200);
  const tooEarly = await api("POST", "/api/auth/login", { body: { phone, password: newPass } });
  assert.equal(tooEarly.status, 401);

  // Only a full admin can see or decide requests.
  assert.equal((await api("GET", "/api/admin/password-resets", { token: tokens.finance })).status, 403);
  const listed = await api("GET", "/api/admin/password-resets", { token: tokens.admin });
  assert.equal(listed.status, 200);
  const req = listed.body.resets.find((r) => r.phone === phone);
  assert.ok(req, "pending request is listed");
  assert.equal(req.userStatus, "active");
  assert.equal(req.email, "reset@example.com");
  assert.equal((await api("POST", `/api/admin/password-resets/${req.id}/approve`, { token: tokens.finance })).status, 403);

  const approved = await api("POST", `/api/admin/password-resets/${req.id}/approve`, { token: tokens.admin });
  assert.equal(approved.status, 200);
  assert.equal((await api("POST", `/api/admin/password-resets/${req.id}/approve`, { token: tokens.admin })).status, 404);

  // Old sessions and old password are dead; only the new password works.
  assert.equal((await api("GET", "/api/state", { token: oldToken })).status, 401);
  assert.equal((await api("POST", "/api/auth/login", { body: { phone, password: oldPass } })).status, 401);
  const fresh = await api("POST", "/api/auth/login", { body: { phone, password: newPass } });
  assert.equal(fresh.status, 200);
  const notes = (await api("GET", "/api/state", { token: fresh.body.token })).body.state.notifications || [];
  assert.ok(notes.some((n) => /Password changed/.test(n.title)));
});

test("rejecting a password reset keeps the old password", async () => {
  rateBuckets.clear();
  const phone = "9777000144";
  const oldPass = "old-password-123";
  const newPass = "new-password-456";
  const created = await api("POST", "/api/auth/register", {
    body: { name: "Reject User", phone, email: "reject@example.com", password: oldPass },
  });
  assert.equal(created.status, 201);

  await api("POST", "/api/auth/forgot", { body: { phone, email: "wrong@example.com", password: newPass } });
  const listed = await api("GET", "/api/admin/password-resets", { token: tokens.admin });
  const req = listed.body.resets.find((r) => r.phone === phone);
  assert.ok(req);
  const rejected = await api("POST", `/api/admin/password-resets/${req.id}/reject`, { token: tokens.admin });
  assert.equal(rejected.status, 200);
  assert.equal((await api("POST", `/api/admin/password-resets/${req.id}/approve`, { token: tokens.admin })).status, 404);

  const after = await api("GET", "/api/admin/password-resets", { token: tokens.admin });
  assert.ok(!after.body.resets.some((r) => r.phone === phone));
  assert.equal((await api("POST", "/api/auth/login", { body: { phone, password: newPass } })).status, 401);
  assert.equal((await api("POST", "/api/auth/login", { body: { phone, password: oldPass } })).status, 200);
});

test("password reset auto-approve toggle controls whether requests need admin approval", async () => {
  rateBuckets.clear();
  const phone = "9777000155";
  const oldPass = "old-password-123";
  const firstPass = "pending-pass-789";
  const secondPass = "approved-pass-456";
  const created = await api("POST", "/api/auth/register", {
    body: { name: "Auto User", phone, email: "Auto.User@Example.com", password: oldPass },
  });
  assert.equal(created.status, 201);
  const oldToken = created.body.token;

  // Toggle is OFF by default and accepts only true/false; even a matching
  // registered email waits for the admin until auto-approve is switched on.
  const defaults = await api("GET", "/api/admin/settings", { token: tokens.admin });
  assert.equal(defaults.body.settings.auto_approve_password_resets, false);
  const badSetting = await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { auto_approve_password_resets: "yes" },
  });
  assert.equal(badSetting.status, 400);
  const forbidden = await api("PATCH", "/api/admin/settings", {
    token: tokens.finance,
    body: { auto_approve_password_resets: true },
  });
  assert.equal(forbidden.status, 403);

  const matching = await api("POST", "/api/auth/forgot", {
    body: { phone, email: "auto.user@example.com", password: firstPass },
  });
  assert.equal(matching.status, 200);
  assert.deepEqual(matching.body, { ok: true, approved: false });
  const listedOff = await api("GET", "/api/admin/password-resets", { token: tokens.admin });
  assert.equal(listedOff.body.autoApprove, false);
  const pending = listedOff.body.resets.find((r) => r.phone === phone);
  assert.ok(pending, "request waits for admin while auto-approve is OFF");
  assert.equal((await api("POST", "/api/auth/login", { body: { phone, password: oldPass } })).status, 200);
  assert.equal((await api("POST", "/api/auth/login", { body: { phone, password: firstPass } })).status, 401);

  // Another request replaces the older pending one.
  const wrong = await api("POST", "/api/auth/forgot", {
    body: { phone, email: "wrong@example.com", password: secondPass },
  });
  assert.deepEqual(wrong.body, { ok: true, approved: false });
  const afterReplace = await api("GET", "/api/admin/password-resets", { token: tokens.admin });
  assert.equal(afterReplace.body.resets.filter((r) => r.phone === phone).length, 1);

  // Turning auto-approve ON approves already waiting requests at once.
  const on = await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { auto_approve_password_resets: true },
  });
  assert.equal(on.status, 200);
  assert.equal(on.body.settings.auto_approve_password_resets, true);
  const afterOn = await api("GET", "/api/admin/password-resets", { token: tokens.admin });
  assert.equal(afterOn.body.autoApprove, true);
  assert.ok(!afterOn.body.resets.some((r) => r.phone === phone), "pending request auto-approved");
  assert.ok(
    afterOn.body.history.some(
      (r) => r.phone === phone && r.status === "approved" && r.decidedBy === "auto:setting"
    ),
    "auto-approved reset appears in password reset history"
  );
  assert.equal((await api("POST", `/api/admin/password-resets/${pending.id}/approve`, { token: tokens.admin })).status, 404);
  assert.equal((await api("GET", "/api/state", { token: oldToken })).status, 401);
  assert.equal((await api("POST", "/api/auth/login", { body: { phone, password: oldPass } })).status, 401);
  assert.equal((await api("POST", "/api/auth/login", { body: { phone, password: firstPass } })).status, 401);
  assert.equal((await api("POST", "/api/auth/login", { body: { phone, password: secondPass } })).status, 200);

  // While ON, a request with any email is approved immediately.
  const thirdPass = "instant-pass-321";
  const instant = await api("POST", "/api/auth/forgot", {
    body: { phone, email: "someone-else@example.com", password: thirdPass },
  });
  assert.equal(instant.status, 200);
  assert.deepEqual(instant.body, { ok: true, approved: true });
  const fresh = await api("POST", "/api/auth/login", { body: { phone, password: thirdPass } });
  assert.equal(fresh.status, 200);
  const notes = (await api("GET", "/api/state", { token: fresh.body.token })).body.state.notifications || [];
  assert.ok(notes.some((n) => /Password changed/.test(n.title)));

  // Turning auto-approve OFF sends requests back to the admin queue.
  const off = await api("PATCH", "/api/admin/settings", {
    token: tokens.admin,
    body: { auto_approve_password_resets: false },
  });
  assert.equal(off.status, 200);
  assert.equal(off.body.settings.auto_approve_password_resets, false);
  const fourthPass = "manual-pass-654";
  const queued = await api("POST", "/api/auth/forgot", {
    body: { phone, email: "auto.user@example.com", password: fourthPass },
  });
  assert.deepEqual(queued.body, { ok: true, approved: false });
  const listedAgain = await api("GET", "/api/admin/password-resets", { token: tokens.admin });
  assert.equal(listedAgain.body.autoApprove, false);
  assert.ok(listedAgain.body.resets.some((r) => r.phone === phone));
  assert.equal((await api("POST", "/api/auth/login", { body: { phone, password: thirdPass } })).status, 200);
  assert.equal((await api("POST", "/api/auth/login", { body: { phone, password: fourthPass } })).status, 401);
});

test("repeated failed logins lock the account temporarily", async () => {
  // The whole suite shares one IP, so clear the request limiter first; this
  // test is about the per-account login guard, not the per-IP bucket.
  rateBuckets.clear();
  const phone = "9777000122";
  const created = await api("POST", "/api/auth/register", {
    body: { name: "Lock Test", phone, email: "lock@example.com", password: "correct-horse-1" },
  });
  assert.equal(created.status, 201);

  for (let i = 0; i < 5; i++) {
    const bad = await api("POST", "/api/auth/login", {
      body: { phone, password: "definitely-wrong" },
    });
    assert.equal(bad.status, 401, `attempt ${i + 1}`);
  }
  const locked = await api("POST", "/api/auth/login", {
    body: { phone, password: "correct-horse-1" },
  });
  assert.equal(locked.status, 429);
  assert.match(locked.body.error.message, /Too many failed/i);
});
