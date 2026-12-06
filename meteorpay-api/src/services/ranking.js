"use strict";
const { all } = require("../db");

const DAY = 86_400_000;

function maskName(name) {
  const parts = String(name || "MeteorPay User").trim().split(/\s+/);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

function volumeSince(sinceTs) {
  return all(
    `SELECT u.id, u.name, COALESCE(SUM(o.amount), 0) AS volume
       FROM orders o
       JOIN users u ON u.id = o.user_id
      WHERE o.status = 'completed'
        AND o.type IN ('buy', 'sell')
        AND o.currency = 'INR'
        AND o.created_at >= ?
      GROUP BY u.id
      ORDER BY volume DESC
      LIMIT 10`,
    sinceTs
  ).map((r) => ({ name: maskName(r.name), amount: Number(r.volume) / 100 }));
}

function boards() {
  const now = Date.now();
  return {
    daily: volumeSince(now - DAY),
    weekly: volumeSince(now - 7 * DAY),
    all: volumeSince(0),
  };
}

module.exports = { boards };
