/**
 * Black-box end-to-end check of the Worker deployment.
 *
 *   node scripts/e2e.mjs --url http://127.0.0.1:8787 --token <IMPORT_TOKEN>
 *
 * Local/throwaway deployments only: it registers a customer and may create a\n * back-office account. Never point it at the live site.\n *\n * Exercises the real HTTP surface in the order a customer and an admin use it:
 * setup -> admin login -> register -> buy -> approve -> withdraw -> approve ->
 * USDT recharge -> approve -> history. Every amount asserted here is a business
 * rule from meteorpay-api (buy bonus tiers, recharge bonus, ₹500 minimum).
 */
const args = process.argv.slice(2).reduce((acc, arg, index, all) => {
  if (arg.startsWith("--")) acc[arg.slice(2)] = all[index + 1];
  return acc;
}, {});

const BASE = (args.url || process.env.MP_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
const TOKEN = args.token || process.env.IMPORT_TOKEN || "";

let passed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? " — " + detail : ""}`);
    console.log(`  FAIL ${name}${detail ? " — " + detail : ""}`);
  }
}

async function call(method, path, { body, token, headers = {} } = {}) {
  const response = await fetch(BASE + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: response.status, body: data, text };
}

const rp = (state) => Number(state.balances.rp);

async function main() {
  console.log(`\ne2e against ${BASE}\n`);

  /* ---------------- health ---------------- */
  const health = await call("GET", "/api/health");
  check("GET /api/health is 200", health.status === 200, `got ${health.status}`);
  check("health reports a balanced ledger", health.body && health.body.ok === true, JSON.stringify(health.body));

  /* ---------------- first admin ---------------- */
  const admin = { phone: args.admin || "9000000002", password: "E2e-Admin-Pass-2026!" };
  const setup = await call("POST", "/__setup", {
    body: { ...admin, name: "E2E Owner", role: "admin" },
    headers: { "x-import-token": TOKEN },
  });
  check("setup creates the first admin", setup.status === 200 && setup.body.ok === true, setup.text.slice(0, 120));

  const adminLogin = await call("POST", "/api/admin/login", { body: admin });
  check("admin can sign in", adminLogin.status === 200 && !!adminLogin.body.token, `got ${adminLogin.status}`);
  const adminToken = adminLogin.body && adminLogin.body.token;
  if (!adminToken) return;

  /* ---------------- register ---------------- */
  const phone = "9" + String(Date.now()).slice(-9);
  const email = `e2e-${phone}@example.com`;
  const register = await call("POST", "/api/auth/register", {
    body: { name: "E2E Customer", phone, email, password: "e2e-customer-pass" },
  });
  check("customer can register", register.status === 201, `got ${register.status} ${register.text.slice(0, 120)}`);
  const userToken = register.body && register.body.token;
  if (!userToken) return;
  check("new account starts with the ₹50 signup bonus", rp(register.body.state) === 50, `rp=${rp(register.body.state)}`);

  /* ---------------- buy + approval ---------------- */
  const before = rp(register.body.state);
  const proofPng =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const buy = await call("POST", "/api/orders/buy", {
    token: userToken,
    body: { amount: 5000, utr: "E2E" + Date.now(), proof: proofPng },
  });
  check("buy order accepted", buy.status === 201, `got ${buy.status} ${buy.text.slice(0, 160)}`);
  const buyId = buy.body && buy.body.order && buy.body.order.id;
  check("buy waits for approval", buy.body && buy.body.order && buy.body.order.status === "pending", buy.body && buy.body.order && buy.body.order.status);

  const buyDetail = await call("GET", `/api/admin/orders/${buyId}`, { token: adminToken });
  check(
    "admin can see the payment screenshot",
    buyDetail.status === 200 && buyDetail.body.order.proofUrl === proofPng,
    `got ${buyDetail.status}`
  );

  const buyApprove = await call("POST", `/api/admin/orders/${buyId}/approve`, { token: adminToken });
  check("admin can approve the buy", buyApprove.status === 200, `got ${buyApprove.status} ${buyApprove.text.slice(0, 160)}`);

  const afterBuy = await call("GET", "/api/state", { token: userToken });
  const buyDelta = rp(afterBuy.body.state) - before;
  check("₹5,000 buy credits 5% bonus (₹5,250 total)", buyDelta === 5250, `credited ${buyDelta}`);

  /* ---------------- admin payout ---------------- */
  const beforeWithdraw = rp(afterBuy.body.state);
  const addCard = await call("POST", "/api/cards", {
    token: userToken,
    body: { kind: "upi", holder: "E2E Customer", upi: "e2e.customer@ybl" },
  });
  check("customer can add a payout account", addCard.status === 201, `got ${addCard.status} ${addCard.text.slice(0, 160)}`);
  const cardId = addCard.body && addCard.body.card && addCard.body.card.id;
  const userId = register.body.state.user.id;

  const blocked = await call("POST", "/api/orders/withdraw", {
    token: userToken,
    body: { amount: 500, method: "upi", cardId },
  });
  check("customer cannot request a withdrawal directly", blocked.status === 403, `got ${blocked.status}`);

  const withdraw = await call("POST", `/api/admin/users/${userId}/payout`, {
    token: adminToken,
    body: { amount: 500, cardId },
  });
  check("admin payout accepted", withdraw.status === 201, `got ${withdraw.status} ${withdraw.text.slice(0, 160)}`);
  check("admin payout completes immediately", withdraw.body && withdraw.body.order && withdraw.body.order.status === "completed", withdraw.body && withdraw.body.order && withdraw.body.order.status);
  const withdrawId = withdraw.body && withdraw.body.order && withdraw.body.order.public_id;

  const afterWithdraw = await call("GET", "/api/state", { token: userToken });
  const withdrawDelta = rp(afterWithdraw.body.state) - beforeWithdraw;
  check("admin payout debits exactly ₹500", withdrawDelta === -500, `moved ${withdrawDelta}`);

  /* ---------------- USDT recharge + approval ---------------- */
  const beforeRecharge = rp(afterWithdraw.body.state);
  const recharge = await call("POST", "/api/orders/recharge", {
    token: userToken,
    body: { amount: 100, network: "TRC20", txHash: "0xe2e" + Date.now() },
  });
  check("100 USDT recharge accepted", recharge.status === 201, `got ${recharge.status} ${recharge.text.slice(0, 160)}`);
  const rechargeId = recharge.body && recharge.body.order && recharge.body.order.id;

  const rechargeApprove = await call("POST", `/api/admin/orders/${rechargeId}/approve`, { token: adminToken });
  check("admin can approve the recharge", rechargeApprove.status === 200, `got ${rechargeApprove.status} ${rechargeApprove.text.slice(0, 160)}`);

  const afterRecharge = await call("GET", "/api/state", { token: userToken });
  const rechargeDelta = rp(afterRecharge.body.state) - beforeRecharge;
  check("100 USDT deposit credits the ₹500 RP bonus only", rechargeDelta === 500, `credited ${rechargeDelta}`);
  const usdtBalance = Number(afterRecharge.body.state.balances.usdt);
  check("100 USDT lands in the USDT wallet", usdtBalance === 100, `wallet ${usdtBalance}`);

  /* ---------------- history + ledger ---------------- */
  const history = await call("GET", "/api/state", { token: userToken });
  const txCount = (history.body.state.transactions || []).length;
  check("history lists the three orders", txCount >= 3, `${txCount} entries`);

  const settled = [
    (history.body.state.transactions || []).find((t) => t.id === buyId),
    (history.body.state.transactions || []).find((t) => t.id === withdrawId),
    (history.body.state.transactions || []).find((t) => t.id === rechargeId),
  ];
  check(
    "every approved order is marked completed in history",
    settled.every((row) => row && row.status === "success"),
    JSON.stringify(settled.map((row) => row && row.status))
  );

  const healthAgain = await call("GET", "/api/health");
  check("ledger still balances after the flow", healthAgain.body && healthAgain.body.ok === true, JSON.stringify(healthAgain.body));

  const adminOrders = await call("GET", "/api/admin/orders?limit=50", { token: adminToken });
  check("admin order list renders", adminOrders.status === 200 && Array.isArray(adminOrders.body.orders), `got ${adminOrders.status}`);
  const listedBuy = adminOrders.body && adminOrders.body.orders && adminOrders.body.orders.find((o) => o.public_id === buyId);
  check("admin order list flags the screenshot", !!listedBuy && Number(listedBuy.has_proof) === 1, JSON.stringify(listedBuy && listedBuy.has_proof));

  /* ---------------- forgot password ---------------- */
  const newPass = "e2e-new-password-1";
  const forgot = await call("POST", "/api/auth/forgot", {
    body: { phone, email: "wrong@example.com", password: newPass },
  });
  check(
    "forgot password with a wrong email queues for manual approval",
    forgot.status === 200 && forgot.body.ok === true && forgot.body.approved === false,
    `got ${forgot.status} ${forgot.text.slice(0, 120)}`
  );
  const oldStill = await call("POST", "/api/auth/login", { body: { phone, password: "e2e-customer-pass" } });
  check("old password still works while the reset is pending", oldStill.status === 200, `got ${oldStill.status}`);
  const resetList = await call("GET", "/api/admin/password-resets", { token: adminToken });
  const resetReq = resetList.body && resetList.body.resets && resetList.body.resets.find((r) => r.phone === phone);
  check("admin sees the pending reset request", resetList.status === 200 && !!resetReq, `got ${resetList.status}`);
  const resetApprove = await call("POST", `/api/admin/password-resets/${resetReq && resetReq.id}/approve`, { token: adminToken });
  check("admin can approve the reset", resetApprove.status === 200, `got ${resetApprove.status} ${resetApprove.text.slice(0, 120)}`);
  const oldSession = await call("GET", "/api/state", { token: userToken });
  check("approving revokes the customer's old sessions", oldSession.status === 401, `got ${oldSession.status}`);
  const newLogin = await call("POST", "/api/auth/login", { body: { phone, password: newPass } });
  check("customer signs in with the new password", newLogin.status === 200 && !!newLogin.body.token, `got ${newLogin.status}`);

  const autoPass = "e2e-auto-password-1";
  const autoForgot = await call("POST", "/api/auth/forgot", {
    body: { phone, email: email.toUpperCase(), password: autoPass },
  });
  check(
    "matching registered email auto-approves the reset",
    autoForgot.status === 200 && autoForgot.body.ok === true && autoForgot.body.approved === true,
    `got ${autoForgot.status} ${autoForgot.text.slice(0, 120)}`
  );
  const revokedAuto = await call("GET", "/api/state", { token: newLogin.body && newLogin.body.token });
  check("auto-approval revokes the previous session", revokedAuto.status === 401, `got ${revokedAuto.status}`);
  const autoLogin = await call("POST", "/api/auth/login", { body: { phone, password: autoPass } });
  check("customer signs in with the auto-reset password", autoLogin.status === 200, `got ${autoLogin.status}`);

  /* ---------------- backup ---------------- */
  const backup = await call("GET", "/__export", { headers: { "x-import-token": TOKEN } });
  check(
    "backup exports the same tables an import expects",
    backup.status === 200 && backup.body && Array.isArray(backup.body.tables.users) && backup.body.tables.users.length >= 1,
    `got ${backup.status} ${backup.text.slice(0, 120)}`
  );
  const noToken = await call("GET", "/__export", { headers: { "x-import-token": "wrong" } });
  check("backup is closed without the token", noToken.status === 403, `got ${noToken.status}`);
}

main()
  .catch((err) => {
    failures.push("exception: " + err.message);
    console.error(err);
  })
  .finally(() => {
    console.log(`\n${passed} passed, ${failures.length} failed`);
    if (failures.length) {
      for (const failure of failures) console.log("  - " + failure);
      process.exit(1);
    }
  });
