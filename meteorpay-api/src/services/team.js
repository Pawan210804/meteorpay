"use strict";
const { run, get, all } = require("../db");
const ledger = require("./ledger");
const notifications = require("./notifications");
const settings = require("./settings");
const { pct } = require("../lib/money");

/** Walk up the referral chain. Returns [{ userId, level }] up to `levels` deep. */
function uplineChain(userId, levels = 3) {
  const out = [];
  let current = get("SELECT referred_by FROM users WHERE id = ?", userId);
  let level = 1;
  while (current && current.referred_by && level <= levels) {
    const parentId = Number(current.referred_by);
    if (parentId === Number(userId)) break;
    out.push({ userId: parentId, level });
    current = get("SELECT referred_by FROM users WHERE id = ?", parentId);
    level++;
    if (out.length > 10) break;
  }
  return out;
}

function rebatePct(level) {
  const s = settings.load();
  return [s.rebate_l1, s.rebate_l2, s.rebate_l3][level - 1] || 0;
}

/**
 * Pay multi-level commission on a completed trade.
 * `basePaise` is the INR value of the trade.
 */
function payRebates(traderId, order, basePaise, actor = "system") {
  const s = settings.load();
  if (!s.rebate_l1 && !s.rebate_l2 && !s.rebate_l3) return [];
  const paid = [];
  for (const { userId, level } of uplineChain(traderId)) {
    const amount = pct(basePaise, rebatePct(level));
    if (amount <= 0) continue;

    const exists = get(
      "SELECT id FROM commissions WHERE order_id = ? AND user_id = ? AND level = ?",
      order.id,
      userId,
      level
    );
    if (exists) continue;

    ledger.creditUser(userId, "INR", amount, {
      contra: "rebate_expense",
      ref: `rebate:${order.public_id}:L${level}`,
      kind: "rebate",
      memo: `Level ${level} commission on ${order.public_id}`,
      orderId: order.id,
      createdBy: actor,
    });

    run(
      `INSERT INTO commissions (user_id, from_user_id, order_id, level, amount, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      userId,
      traderId,
      order.id,
      level,
      amount,
      Date.now()
    );

    notifications.push(
      userId,
      "Team commission",
      `You earned ₹${(amount / 100).toFixed(2)} from a level ${level} trade.`,
      "team"
    );
    paid.push({ userId, level, amount });
  }
  return paid;
}

function directReferralCount(userId) {
  const row = get("SELECT COUNT(*) AS c FROM users WHERE referred_by = ?", userId);
  return Number(row.c);
}

/** Size of the whole 3-level downline, matching what the app shows on Team/Invite. */
function teamSize(userId) {
  const row = get(
    `WITH RECURSIVE t(id, lvl) AS (
       SELECT id, 1 FROM users WHERE referred_by = ?
       UNION ALL
       SELECT u.id, t.lvl + 1 FROM users u JOIN t ON u.referred_by = t.id WHERE t.lvl < 3
     )
     SELECT COUNT(*) AS c FROM t`,
    userId
  );
  return Number(row.c);
}

function teamSummary(userId) {
  const levels = { 1: 0, 2: 0, 3: 0 };
  const members = [];
  let frontier = [Number(userId)];
  const seen = new Set(frontier);

  for (let level = 1; level <= 3; level++) {
    const next = [];
    for (const parent of frontier) {
      const rows = all(
        `SELECT id, name, created_at, status FROM users
          WHERE referred_by = ? ORDER BY created_at ASC`,
        parent
      );
      for (const row of rows) {
        if (seen.has(Number(row.id))) continue;
        seen.add(Number(row.id));
        next.push(Number(row.id));
        levels[level] += 1;
        const earned = get(
          "SELECT COALESCE(SUM(amount), 0) AS s FROM commissions WHERE user_id = ? AND from_user_id = ?",
          userId,
          row.id
        );
        members.push({
          name: row.name,
          level,
          joined: new Date(Number(row.created_at)).toLocaleDateString("en-IN", {
            day: "2-digit",
            month: "short",
            year: "numeric",
          }),
          earned: Number(earned.s || 0) / 100,
          active: row.status === "active",
        });
      }
    }
    frontier = next;
    if (!frontier.length) break;
  }

  const rebate = get(
    "SELECT COALESCE(SUM(amount), 0) AS s FROM commissions WHERE user_id = ?",
    userId
  );

  return {
    total: members.length,
    levels,
    rebate: Number(rebate.s || 0) / 100,
    members,
  };
}

/** Total commission earned, in paise. */
function totalRebate(userId) {
  const row = get("SELECT COALESCE(SUM(amount), 0) AS s FROM commissions WHERE user_id = ?", userId);
  return Number(row.s || 0);
}

module.exports = { uplineChain, payRebates, teamSummary, directReferralCount, teamSize, totalRebate, rebatePct };
