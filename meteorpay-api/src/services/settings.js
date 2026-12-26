"use strict";
const { all, run, get } = require("../db");
const config = require("../config");

/** Platform defaults. Values are integers in minor units unless the name says pct. */
const DEFAULTS = {
  rate_usdt: config.rateUsdtPaise, // paise per USDT
  buy_bonus_pct: 3,
  sell_fee_pct: 2,

  min_buy: 10_000, // ₹100
  max_buy: 10_000_000, // ₹1,00,000
  min_sell: 10_000,
  min_withdraw: 50_000, // ₹500

  signup_bonus: 5_000, // ₹50

  rebate_l1: 5,
  rebate_l2: 3,
  rebate_l3: 2,

  daily_rewards: [1_000, 1_500, 2_000, 2_500, 3_000, 4_000, 8_000],
  invite_milestones: [
    { count: 3, amount: 5_000 },
    { count: 10, amount: 20_000 },
    { count: 30, amount: 80_000 },
  ],

  auto_settle_seconds: config.autoSettleSeconds,
  withdrawal_daily_limit: 5_000_000, // ₹50,000 / day
  max_pending_orders: 5,
  max_orders_per_hour: 10,

  maintenance: false,
  auto_approve_password_resets: false,
  support_email: "support@xpay.app",
  upi_id: "paytm.s2yxmys@pty",
  // Must match the account holder name registered on upi_id: UPI apps and
  // NPCI check the payee name sent in an intent, and a wrong name fails payment.
  upi_name: "Vishal",
  // Account holder's own UPI QR image (data URL), uploaded from the admin
  // panel. Empty = auto-generate a payee-only QR from upi_id + upi_name.
  buy_qr: "",
  brand: "X Pay",
  version: "1.0.0",
};

let cache = null;
let cacheAt = 0;
const TTL = 1000;

function load() {
  const now = Date.now();
  if (cache && now - cacheAt < TTL) return cache;
  const out = { ...DEFAULTS };
  for (const row of all("SELECT key, value FROM settings")) {
    try {
      out[row.key] = JSON.parse(row.value);
    } catch {
      out[row.key] = row.value;
    }
  }
  cache = out;
  cacheAt = now;
  return out;
}

function invalidate() {
  cache = null;
}

function setMany(patch) {
  const allowed = Object.keys(DEFAULTS);
  for (const [key, value] of Object.entries(patch || {})) {
    if (!allowed.includes(key)) continue;
    run(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key,
      JSON.stringify(value)
    );
  }
  invalidate();
}

function one(key) {
  return load()[key];
}

/** Only what the mobile app needs to render prices and limits. */
function publicSettings() {
  const s = load();
  return {
    rate_usdt: s.rate_usdt,
    buy_bonus_pct: s.buy_bonus_pct,
    sell_fee_pct: s.sell_fee_pct,
    min_buy: s.min_buy,
    max_buy: s.max_buy,
    min_sell: s.min_sell,
    min_withdraw: s.min_withdraw,
    min_offline: s.min_offline,
    daily_rewards: s.daily_rewards,
    invite_milestones: s.invite_milestones,
    rebate: { 1: s.rebate_l1, 2: s.rebate_l2, 3: s.rebate_l3 },
    maintenance: s.maintenance,
    support_email: s.support_email,
    upi_id: s.upi_id,
    upi_name: s.upi_name,
    buy_qr: s.buy_qr || "",
    version: s.version,
  };
}

module.exports = { DEFAULTS, load, one, setMany, invalidate, publicSettings };
