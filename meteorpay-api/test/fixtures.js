"use strict";
/**
 * Test fixtures only. Production provisioning never creates these accounts.
 *
 * The suite needs a customer with a team, history, rewards and payout cards so
 * it can exercise the real API end to end. Everything here is inserted through
 * the same services the application uses.
 */
const { run, get, all, tx, migrate } = require("../src/db");
const { hashPassword } = require("../src/lib/crypto");
const ledger = require("../src/services/ledger");
const settings = require("../src/services/settings");
const { publicId, inviteCode } = require("../src/lib/ids");

const HOUR = 3_600_000;
const DAY = 86_400_000;
const now = Date.now();

const TEAM = [
  ["Test Member 01", 1, 124.5],
  ["Test Member 02", 1, 98.0],
  ["Test Member 03", 1, 76.25],
  ["Test Member 04", 1, 65.0],
  ["Test Member 05", 1, 5.5],
  ["Test Member 06", 1, 8.0],
  ["Test Member 07", 2, 44.5],
  ["Test Member 08", 2, 39.75],
  ["Test Member 09", 2, 31.0],
  ["Test Member 10", 3, 18.5],
  ["Test Member 11", 3, 12.25],
];

function uniqueInvite(name) {
  for (let i = 0; i < 50; i++) {
    const code = inviteCode(name);
    if (!get("SELECT id FROM users WHERE invite_code = ?", code)) return code;
  }
  throw new Error("could not allocate a unique invite code");
}

function createUser({ name, phone, password, role = "user", referredBy = null, invite }) {
  const r = run(
    `INSERT INTO users (public_id, phone, name, password_hash, role, status, vip, invite_code, referred_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    publicId(),
    phone,
    name,
    hashPassword(password),
    role,
    "active",
    1,
    invite || uniqueInvite(name),
    referredBy,
    now - 30 * DAY
  );
  run("INSERT INTO user_settings (user_id) VALUES (?)", r.lastId);
  return get("SELECT * FROM users WHERE id = ?", r.lastId);
}

function fund(userId, rpRupees, usdt) {
  const rp = Math.round(rpRupees * 100);
  const micro = Math.round(usdt * 1e6);
  if (rp > 0) {
    ledger.creditUser(userId, "INR", rp, {
      contra: "psp_clearing",
      ref: `test:fund:${userId}:inr`,
      kind: "opening",
      memo: "Test opening balance",
    });
  }
  if (micro > 0) {
    ledger.creditUser(userId, "USDT", micro, {
      contra: "treasury",
      ref: `test:fund:${userId}:usdt`,
      kind: "opening",
      memo: "Test opening balance",
    });
  }
}

function insertOrder(o) {
  const r = run(
    `INSERT INTO orders
       (public_id, user_id, type, status, amount, currency, credit, fee, net, rate, method, utr, payout_ref, meta, hold, created_at, updated_at, completed_at, reviewed_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    o.id,
    o.userId,
    o.type,
    o.status,
    o.amount,
    o.currency,
    o.credit || 0,
    o.fee || 0,
    o.net || 0,
    o.rate || 9000,
    o.method || null,
    o.utr || null,
    o.payoutRef || null,
    JSON.stringify(o.meta || {}),
    o.hold ? 1 : 0,
    o.createdAt,
    o.createdAt,
    o.status === "completed" ? o.createdAt + 60_000 : null,
    o.status === "completed" ? "test-fixture" : null
  );
  return r.lastId;
}

function seedTestData() {
  migrate();
  settings.load();

  const existing = get("SELECT COUNT(*) AS c FROM users");
  if (Number(existing.c) > 0) return { skipped: true, users: Number(existing.c) };

  tx(() => {
    createUser({ name: "Test Admin", phone: "9000000001", password: "Test-Admin-2026!", role: "admin", invite: "TESTADMIN1" });
    createUser({ name: "Test Finance", phone: "9000000002", password: "Test-Finance-2026!", role: "finance", invite: "TESTFIN02" });

    const customer = createUser({
      name: "Test Customer",
      phone: "9876543210",
      password: "Test-Customer-2026!",
      invite: "TESTREF01",
    });
    run("UPDATE users SET email = ?, kyc_status = 'approved' WHERE id = ?", "customer@example.com", customer.id);

    const l1 = [];
    for (let i = 0; i < 6; i++) {
      const [name] = TEAM[i];
      l1.push(createUser({ name, phone: `98110000${10 + i}`, password: "Test-Customer-2026!", referredBy: customer.id }));
    }
    const l2 = [];
    for (let i = 6; i < 9; i++) {
      const [name] = TEAM[i];
      l2.push(createUser({ name, phone: `98110000${20 + i}`, password: "Test-Customer-2026!", referredBy: l1[i - 6].id }));
    }
    for (let i = 9; i < 11; i++) {
      const [name] = TEAM[i];
      createUser({ name, phone: `98110000${30 + i}`, password: "Test-Customer-2026!", referredBy: l2[i - 9].id });
    }

    fund(customer.id, 13_950, 12.5);
    ledger.lock(customer.id, "INR", 150_000, {
      ref: "test:lock:sell",
      kind: "sell_lock",
      memo: "Lock RP for pending test sell",
    });

    const teamUsers = all("SELECT id FROM users WHERE referred_by IS NOT NULL");
    for (const u of teamUsers) {
      fund(u.id, 500 + ((u.id * 137) % 3500), ((u.id * 13) % 40) / 2);
    }

    const a = customer.id;
    insertOrder({
      id: "MP24073101", userId: a, type: "buy", status: "completed", amount: 200_000, currency: "INR",
      credit: 204_000, method: "UPI", utr: "452188903312", createdAt: now - 2 * HOUR,
      meta: { method: "UPI", ref: "4521 8890 3312", bonus: 40 },
    });
    insertOrder({
      id: "MP24073102", userId: a, type: "sell", status: "pending", amount: 150_000, currency: "INR",
      fee: 3_000, net: 147_000, method: "UPI", payoutRef: "customer@okhdfcbank", createdAt: now - 5 * HOUR, hold: 1,
      meta: { method: "UPI", ref: "customer@okhdfcbank", receive: 16.333333, fee: 30 },
    });
    insertOrder({
      id: "MP24073088", userId: a, type: "recharge", status: "completed", amount: 50 * 1e6, currency: "USDT",
      credit: 50 * 1e6, method: "TRC20", createdAt: now - DAY - 3 * HOUR,
      meta: { network: "TRC20", ref: "T9xQ…7kLm" },
    });
    insertOrder({
      id: "MP24072966", userId: a, type: "withdraw", status: "completed", amount: 300_000, currency: "INR",
      fee: 4_500, net: 295_500, method: "Bank", payoutRef: "HDFC ****4821", createdAt: now - 2 * DAY - 6 * HOUR,
      meta: { method: "Bank", ref: "HDFC ****4821", fee: 45, net: 2955 },
    });
    insertOrder({
      id: "MP24072620", userId: a, type: "buy", status: "completed", amount: 500_000, currency: "INR",
      credit: 510_000, method: "Bank", utr: "889011227744", createdAt: now - 5 * DAY,
      meta: { method: "Bank", ref: "8890 1122 7744", bonus: 100 },
    });
    insertOrder({
      id: "MP24072515", userId: a, type: "sell", status: "rejected", amount: 80_000, currency: "INR",
      fee: 1_600, net: 78_400, method: "UPI", payoutRef: "customer@okhdfcbank", createdAt: now - 6 * DAY,
      meta: { method: "UPI", ref: "customer@okhdfcbank", receive: 8.711111, fee: 16 },
    });

    const byName = new Map(all("SELECT id, name FROM users").map((u) => [u.name, u.id]));
    for (const [name, level, earned] of TEAM) {
      const from = byName.get(name);
      if (!from) continue;
      run(
        `INSERT INTO commissions (user_id, from_user_id, order_id, level, amount, created_at)
         VALUES (?,?,NULL,?,?,?)`,
        a,
        from,
        level,
        Math.round(earned * 100),
        now - (level * 2 + 1) * DAY
      );
    }

    run(
      "INSERT INTO cards (user_id, kind, bank, holder, number, ifsc, created_at) VALUES (?,?,?,?,?,?,?)",
      a, "bank", "HDFC Bank", "Test Customer", "4821", "HDFC0001234", now - 20 * DAY
    );
    run(
      "INSERT INTO cards (user_id, kind, bank, holder, upi, created_at) VALUES (?,?,?,?,?,?)",
      a, "upi", "UPI", "Test Customer", "customer@okhdfcbank", now - 18 * DAY
    );

    for (let day = 1; day <= 3; day++) {
      run(
        "INSERT INTO reward_claims (user_id, kind, slot, amount, created_at) VALUES (?,?,?,?,?)",
        a, "newcomer", day, [1000, 1500, 2000][day - 1], now - (4 - day) * DAY
      );
    }
    run(
      "INSERT INTO reward_claims (user_id, kind, slot, amount, created_at) VALUES (?,?,?,?,?)",
      a, "invite", 1, 5_000, now - 2 * DAY
    );

    const notes = [
      ["Order completed", "Your buy order MP24073101 of ₹2,000 has been completed.", "success", 90 * 60e3, 0],
      ["Newcomer bonus unlocked", "Day 4 reward is ready to claim. Grab ₹25 now!", "gift", 4 * HOUR, 0],
      ["Sell order under review", "Your sell request of ₹1,500 is being processed.", "pending", 6 * HOUR, 0],
      ["Team commission", "You earned ₹12.50 from your level 3 team.", "team", 2 * DAY, 1],
      ["Security tip", "Never share your password or OTP with anyone.", "info", 4 * DAY, 1],
    ];
    for (const [title, body, type, ago, read] of notes) {
      run(
        "INSERT INTO notifications (user_id, title, body, type, read, created_at) VALUES (?,?,?,?,?,?)",
        a, title, body, type, read, now - ago
      );
    }

    const t = run(
      "INSERT INTO support_tickets (user_id, subject, status, created_at, updated_at) VALUES (?,?,?,?,?)",
      a, "General support", "open", now - 3 * HOUR, now - 3 * HOUR
    );
    run(
      "INSERT INTO support_messages (ticket_id, sender, body, created_at) VALUES (?,?,?,?)",
      t.lastId, "bot",
      "Hi Test 👋 Welcome to MeteorPay Support. How can we help you today?",
      now - 3 * HOUR
    );
  });

  return { skipped: false };
}

module.exports = { seedTestData };
