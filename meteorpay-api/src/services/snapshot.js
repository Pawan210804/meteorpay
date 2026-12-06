"use strict";
const { get, all, run } = require("../db");
const ledger = require("./ledger");
const orders = require("./orders");
const team = require("./team");
const rewards = require("./rewards");
const ranking = require("./ranking");
const notifications = require("./notifications");
const users = require("./users");
const settings = require("./settings");

const DAY = 86_400_000;

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function ensureTicket(userId) {
  let ticket = get("SELECT * FROM support_tickets WHERE user_id = ? ORDER BY id DESC LIMIT 1", userId);
  if (!ticket) {
    const r = run(
      "INSERT INTO support_tickets (user_id, subject, status, created_at, updated_at) VALUES (?,?,?,?,?)",
      userId,
      "General support",
      "open",
      Date.now(),
      Date.now()
    );
    ticket = get("SELECT * FROM support_tickets WHERE id = ?", r.lastId);
    const user = users.findById(userId);
    run(
      "INSERT INTO support_messages (ticket_id, sender, body, created_at) VALUES (?,?,?,?)",
      ticket.id,
      "bot",
      `Hi ${String(user.name).split(" ")[0]} 👋 Welcome to MeteorPay Support. How can we help you today?`,
      Date.now()
    );
  }
  return ticket;
}

function chatMessages(userId) {
  const ticket = ensureTicket(userId);
  return all(
    "SELECT sender, body AS text, created_at AS time FROM support_messages WHERE ticket_id = ? ORDER BY id",
    ticket.id
  ).map((m) => ({ from: m.sender === "user" ? "user" : "bot", text: m.text, time: Number(m.time) }));
}

function stats(userId) {
  const today = startOfToday();
  const completedToday = get(
    `SELECT COUNT(*) AS c FROM orders
      WHERE user_id = ? AND status = 'completed' AND type IN ('buy','sell') AND completed_at >= ?`,
    userId,
    today
  );
  const todayCommission = get(
    "SELECT COALESCE(SUM(amount),0) AS s FROM commissions WHERE user_id = ? AND created_at >= ?",
    userId,
    today
  );
  const todayRewards = get(
    "SELECT COALESCE(SUM(amount),0) AS s FROM reward_claims WHERE user_id = ? AND created_at >= ?",
    userId,
    today
  );
  const totalBuy = get(
    "SELECT COALESCE(SUM(amount),0) AS s FROM orders WHERE user_id = ? AND type = 'buy' AND status = 'completed'",
    userId
  );
  const totalCommission = get("SELECT COALESCE(SUM(amount),0) AS s FROM commissions WHERE user_id = ?", userId);
  const totalRewards = get("SELECT COALESCE(SUM(amount),0) AS s FROM reward_claims WHERE user_id = ?", userId);

  return {
    todayOrders: Number(completedToday.c),
    todayEarnings: (Number(todayCommission.s) + Number(todayRewards.s)) / 100,
    totalBuy: Number(totalBuy.s) / 100,
    totalEarnings: (Number(totalCommission.s) + Number(totalRewards.s)) / 100,
  };
}

/** The exact state object the mobile UI renders from. */
function build(user) {
  const userId = Number(user.id);
  const reward = rewards.summary(userId);
  const txRows = orders.listForUser(userId, { limit: 50 });

  return {
    version: 1,
    seenOnboarding: true,
    loggedIn: true,
    user: {
      name: user.name,
      phone: user.phone,
      id: user.public_id,
      vip: Number(user.vip),
      joined: new Date(Number(user.created_at)).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }),
      inviteCode: user.invite_code,
      email: user.email || "",
      kycStatus: user.kyc_status,
    },
    balances: {
      rp: ledger.balance(userId, "INR", "available") / 100,
      usdt: ledger.balance(userId, "USDT", "available") / 1e6,
      lockedRp: ledger.balance(userId, "INR", "locked") / 100,
    },
    stats: stats(userId),
    transactions: txRows.map(orders.serialize),
    cards: all(
      "SELECT id, kind, bank, holder, number, ifsc, upi FROM cards WHERE user_id = ? AND status = 'active' ORDER BY id",
      userId
    ),
    team: team.teamSummary(userId),
    ranking: ranking.boards(),
    notifications: notifications.list(userId, 40).map((n) => ({
      id: "n" + n.id,
      rawId: n.id,
      title: n.title,
      body: n.body,
      time: Number(n.createdAt),
      read: !!n.read,
      type: n.type,
    })),
    rewards: {
      claimedDays: reward.claimedDays,
      inviteClaimed: reward.inviteClaimed,
      lastClaim: reward.lastClaim,
      canClaimToday: reward.canClaimToday,
      nextDay: reward.nextDay,
      streak: reward.streak,
      referrals: reward.referrals,
      milestones: reward.milestones,
    },
    settings: users.getSettings(userId),
    chat: chatMessages(userId),
    config: settings.publicSettings(),
    unread: notifications.unreadCount(userId),
  };
}

module.exports = { build, ensureTicket, chatMessages, stats };
