"use strict";
const { run, get, all } = require("../db");
const { ApiError } = require("../lib/errors");

/**
 * Double-entry ledger.
 *
 * Sign convention: debit is positive, credit is negative.
 * Every journal must sum to zero, per currency.
 *
 * User balances live in liability accounts, so their natural (credit) balance
 * is the negative of the raw posting sum.
 */

const GLOBAL = {
  psp_clearing: { code: "INR:psp_clearing", kind: "asset", currency: "INR", label: "PSP / bank clearing" },
  payout_clearing: { code: "INR:payout_clearing", kind: "liability", currency: "INR", label: "Payouts in flight" },
  fee_revenue: { code: "INR:fee_revenue", kind: "revenue", currency: "INR", label: "Fee revenue" },
  bonus_expense: { code: "INR:bonus_expense", kind: "expense", currency: "INR", label: "Purchase bonus expense" },
  rebate_expense: { code: "INR:rebate_expense", kind: "expense", currency: "INR", label: "Team rebate expense" },
  reward_expense: { code: "INR:reward_expense", kind: "expense", currency: "INR", label: "Reward expense" },
  fx_inr: { code: "INR:fx_clearing", kind: "equity", currency: "INR", label: "FX position (INR)" },
  equity_inr: { code: "INR:equity", kind: "equity", currency: "INR", label: "Opening equity (INR)" },
  treasury: { code: "USDT:treasury", kind: "asset", currency: "USDT", label: "USDT treasury" },
  fx_usdt: { code: "USDT:fx_clearing", kind: "equity", currency: "USDT", label: "FX position (USDT)" },
  equity_usdt: { code: "USDT:equity", kind: "equity", currency: "USDT", label: "Opening equity (USDT)" },
};

const CREDIT_NORMAL = new Set(["liability", "revenue", "equity"]);
const accountCache = new Map();

function ensureAccount(code, kind, currency, userId = null, label = null) {
  const cached = accountCache.get(code);
  if (cached) return cached;
  const existing = get("SELECT * FROM accounts WHERE code = ?", code);
  if (existing) {
    accountCache.set(code, existing);
    return existing;
  }
  run(
    "INSERT INTO accounts (code, kind, currency, user_id, label) VALUES (?, ?, ?, ?, ?)",
    code,
    kind,
    currency,
    userId,
    label
  );
  const row = get("SELECT * FROM accounts WHERE code = ?", code);
  accountCache.set(code, row);
  return row;
}

/** Resolve a global account by its short key, e.g. "fee_revenue". */
function global(key) {
  const def = GLOBAL[key];
  if (!def) throw new ApiError(500, "ledger", `Unknown ledger account "${key}"`);
  return ensureAccount(def.code, def.kind, def.currency, null, def.label);
}

/** Resolve (and lazily create) a user account. bucket: available | locked */
function userAccount(userId, currency, bucket = "available") {
  const code = `${currency}:${bucket}:${userId}`;
  const kind = "liability";
  return ensureAccount(code, kind, currency, userId, `${currency} ${bucket} #${userId}`);
}

function rawBalance(accountId) {
  const row = get("SELECT COALESCE(SUM(amount), 0) AS s FROM postings WHERE account_id = ?", accountId);
  return Number(row.s || 0);
}

function naturalBalance(account) {
  const raw = rawBalance(account.id);
  return CREDIT_NORMAL.has(account.kind) ? -raw : raw;
}

/** Available balance in minor units. */
function balance(userId, currency, bucket = "available") {
  return naturalBalance(userAccount(userId, currency, bucket));
}

function totalBalance(userId, currency) {
  return balance(userId, currency, "available") + balance(userId, currency, "locked");
}

/**
 * Post a balanced journal.
 * entries: [{ account: "fee_revenue" | accountRow | code, amount: signedInt }]
 */
function post({ ref, kind, memo, orderId = null, createdBy = "system", entries }) {
  if (!Array.isArray(entries) || entries.length < 2) {
    throw new ApiError(500, "ledger", "A journal needs at least two postings");
  }

  const resolved = entries
    .map((e) => {
      const acc =
        typeof e.account === "string"
          ? GLOBAL[e.account]
            ? global(e.account)
            : get("SELECT * FROM accounts WHERE code = ?", e.account)
          : e.account;
      if (!acc) throw new ApiError(500, "ledger", `Unknown account ${e.account}`);
      return { acc, amount: Math.round(Number(e.amount)) };
    })
    .filter((e) => e.amount !== 0);

  const totals = new Map();
  for (const { acc, amount } of resolved) {
    if (!Number.isFinite(amount)) throw new ApiError(500, "ledger", "Non-numeric posting amount");
    totals.set(acc.currency, (totals.get(acc.currency) || 0) + amount);
  }
  for (const [currency, sum] of totals) {
    if (sum !== 0) {
      throw new ApiError(
        500,
        "ledger",
        `Unbalanced journal (${currency}): ${sum}. Ref: ${ref}`
      );
    }
  }

  const j = run(
    `INSERT INTO journals (ref, kind, memo, order_id, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    ref,
    kind,
    memo || null,
    orderId,
    createdBy,
    Date.now()
  );
  for (const { acc, amount } of resolved) {
    run(
      "INSERT INTO postings (journal_id, account_id, amount, currency) VALUES (?, ?, ?, ?)",
      j.lastId,
      acc.id,
      amount,
      acc.currency
    );
  }
  return j.lastId;
}

/** Credit a user's available wallet, debiting a platform account. */
function creditUser(userId, currency, amount, { contra, ref, kind, memo, orderId, createdBy } = {}) {
  if (amount <= 0) return null;
  return post({
    ref,
    kind,
    memo,
    orderId,
    createdBy,
    entries: [
      { account: contra, amount },
      { account: userAccount(userId, currency, "available"), amount: -amount },
    ],
  });
}

/** Move funds between a user's available and locked buckets. */
function lock(userId, currency, amount, { ref, kind, memo, orderId }) {
  if (amount <= 0) return null;
  return post({
    ref,
    kind: kind || "lock",
    memo,
    orderId,
    entries: [
      { account: userAccount(userId, currency, "available"), amount },
      { account: userAccount(userId, currency, "locked"), amount: -amount },
    ],
  });
}

function unlock(userId, currency, amount, { ref, kind, memo, orderId }) {
  if (amount <= 0) return null;
  return post({
    ref,
    kind: kind || "unlock",
    memo,
    orderId,
    entries: [
      { account: userAccount(userId, currency, "locked"), amount },
      { account: userAccount(userId, currency, "available"), amount: -amount },
    ],
  });
}

/** Spend from the locked bucket. `entries` are the credit legs (fees, payouts…). */
function spendLocked(userId, currency, amount, creditEntries, { ref, kind, memo, orderId } = {}) {
  const credits = creditEntries.map((e) => ({
    account: typeof e.account === "string" && GLOBAL[e.account] ? global(e.account) : e.account,
    amount: -e.amount,
  }));
  const sum = credits.reduce((s, e) => s + e.amount, 0);
  if (sum + amount !== 0) {
    throw new ApiError(500, "ledger", "spendLocked legs do not balance");
  }
  return post({
    ref,
    kind,
    memo,
    orderId,
    entries: [{ account: userAccount(userId, currency, "locked"), amount }, ...credits],
  });
}

function trialBalance() {
  return all(
    `SELECT a.code, a.kind, a.currency, a.label,
            COALESCE(SUM(p.amount), 0) AS raw
       FROM accounts a
       LEFT JOIN postings p ON p.account_id = a.id
      GROUP BY a.id
      ORDER BY a.currency, a.kind, a.code`
  ).map((r) => {
    const raw = Number(r.raw);
    return {
      code: r.code,
      kind: r.kind,
      currency: r.currency,
      label: r.label,
      balance: CREDIT_NORMAL.has(r.kind) ? -raw : raw,
    };
  });
}

/** Sum of all postings — must always be zero. Used by the health check. */
function imbalance() {
  const row = get("SELECT COALESCE(SUM(amount), 0) AS s FROM postings");
  return Number(row.s || 0);
}

module.exports = {
  GLOBAL,
  global,
  userAccount,
  ensureAccount,
  rawBalance,
  naturalBalance,
  balance,
  totalBalance,
  post,
  creditUser,
  lock,
  unlock,
  spendLocked,
  trialBalance,
  imbalance,
};
