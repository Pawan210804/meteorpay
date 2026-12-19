"use strict";
const { run, get, all, tx } = require("../db");
const ledger = require("./ledger");
const notifications = require("./notifications");
const team = require("./team");
const usersService = require("./users");
const settings = require("./settings");
const ids = require("../lib/ids");
const money = require("../lib/money");
const { errors } = require("../lib/errors");

const HOUR = 3_600_000;
const DAY = 86_400_000;

const TITLES = {
  buy: "Buy RP",
  sell: "Sell RP",
  recharge: "USDT Recharge",
  withdraw: "Withdraw",
};

const STATUS_MAP = {
  completed: "success",
  rejected: "failed",
  expired: "failed",
  awaiting_payment: "pending",
  under_review: "pending",
  pending: "pending",
  processing: "pending",
};

/* ---------------- serialization ---------------- */

function serialize(o) {
  const meta = safeJson(o.meta) || {};
  let delta = 0;
  if (o.type === "buy") delta = Number(o.credit);
  else if (o.type === "sell" || o.type === "withdraw") delta = -Number(o.amount);
  else if (o.type === "recharge") delta = Number(o.amount);

  const title = TITLES[o.type] || "Order";

  return {
    id: o.public_id,
    type: o.type,
    title,
    amount: money.major(Number(o.amount), o.currency),
    currency: o.currency,
    delta: money.major(delta, o.currency),
    status: STATUS_MAP[o.status] || "pending",
    rawStatus: o.status,
    createdAt: Number(o.created_at),
    meta,
  };
}

function safeJson(v) {
  if (!v) return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

function normalizeProof(proof) {
  if (proof === undefined || proof === null || proof === "") return null;
  const s = String(proof);
  if (s.length > 2_000_000) throw errors.badRequest("Payment screenshot is too large. Choose a smaller image.");
  if (!/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s)) {
    throw errors.badRequest("Upload a valid image screenshot.");
  }
  return s;
}

function saveProof(orderId, proof) {
  if (!proof) return;
  run(
    "INSERT OR REPLACE INTO order_proofs (order_id, data_url, created_at) VALUES (?,?,?)",
    orderId,
    proof,
    Date.now()
  );
}

function getByPublicId(publicId) {
  return get("SELECT * FROM orders WHERE public_id = ?", String(publicId));
}

/* ---------------- guards ---------------- */

function assertActiveUser(user) {
  if (!user) throw errors.unauthorized();
  if (user.status === "frozen") throw errors.forbidden("Your account is on hold. Please contact support.");
}

function guardVelocity(userId) {
  const s = settings.load();
  const pending = get(
    "SELECT COUNT(*) AS c FROM orders WHERE user_id = ? AND status IN ('awaiting_payment','under_review','pending','processing')",
    userId
  );
  if (Number(pending.c) >= s.max_pending_orders) {
    throw errors.conflict(`You already have ${s.max_pending_orders} orders in progress. Please wait for them to finish.`);
  }
  const hour = get("SELECT COUNT(*) AS c FROM orders WHERE user_id = ? AND created_at >= ?", userId, Date.now() - HOUR);
  if (Number(hour.c) >= s.max_orders_per_hour) {
    throw errors.tooMany("Too many orders in the last hour. Please try again later.");
  }
}

function guardUtr(utr, userId) {
  // A rejected order keeps its UTR for the audit trail but does not reserve it:
  // the customer may resubmit the same reference after a correction.
  const existing = get(
    "SELECT user_id, public_id FROM orders WHERE utr = ? AND status <> 'rejected'",
    utr
  );
  if (existing) {
    throw errors.conflict(
      Number(existing.user_id) === Number(userId)
        ? `This UTR was already used on order ${existing.public_id}.`
        : "This UTR has already been submitted. Please check your reference number."
    );
  }
}

function createOrder(fields) {
  const now = Date.now();
  const publicId = ids.orderId();
  const r = run(
    `INSERT INTO orders
       (public_id, user_id, type, status, amount, currency, credit, fee, net, rate,
        method, utr, payout_ref, note, meta, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    publicId,
    fields.userId,
    fields.type,
    fields.status,
    fields.amount,
    fields.currency,
    fields.credit || 0,
    fields.fee || 0,
    fields.net || 0,
    fields.rate || 0,
    fields.method || null,
    fields.utr || null,
    fields.payoutRef || null,
    fields.note || null,
    JSON.stringify(fields.meta || {}),
    now,
    now
  );
  return get("SELECT * FROM orders WHERE id = ?", r.lastId);
}

/* ---------------- create flows ---------------- */

function getBuyBonusPct(amountPaise) {
  const rs = amountPaise / 100;
  if (rs >= 30000) return 18;
  if (rs >= 20000) return 15;
  if (rs >= 15000) return 12;
  if (rs >= 10000) return 8;
  if (rs >= 5000) return 5;
  if (rs >= 100) return 3;
  return 0;
}

function createBuy(user, { amountRupees, method, utr, note, store, proof }) {
  assertActiveUser(user);
  const proofUrl = normalizeProof(proof);
  const s = settings.load();
  const amount = money.toPaise(amountRupees);

  if (amount < s.min_buy) throw errors.badRequest(`Minimum purchase is ₹${s.min_buy / 100}.`);
  if (amount > s.max_buy) throw errors.badRequest(`Maximum purchase is ₹${s.max_buy / 100} per order.`);

  const utrValue = String(utr || "").replace(/\s/g, "");
  if (!/^[A-Za-z0-9]{8,22}$/.test(utrValue)) {
    throw errors.badRequest("Enter a valid UTR / reference number (8–22 letters or digits).");
  }

  return tx(() => {
    guardVelocity(user.id);
    guardUtr(utrValue, user.id);

    const bonusPct = getBuyBonusPct(amount);
    const bonus = money.pct(amount, bonusPct);
    const credit = amount + bonus;
    const order = createOrder({
      userId: user.id,
      type: "buy",
      status: "under_review",
      amount,
      currency: "INR",
      credit,
      rate: s.rate_usdt,
      method: store ? "Partner store" : method === "upi" ? "UPI" : "Bank",
      utr: utrValue,
      note: note || null,
      meta: { method: store ? "Partner store" : method === "upi" ? "UPI" : "Bank", ref: utrValue, bonus: bonus / 100, bonusPct, store: !!store },
    });
    saveProof(order.id, proofUrl);

    notifications.push(
      user.id,
      store ? "Offline deposit submitted" : "Order created",
      store
        ? `Your store deposit of ₹${money.fmtInr(amount, 0)} is being verified.`
        : `Your buy order of ₹${money.fmtInr(amount, 0)} is being verified.`,
      "pending"
    );
    return order;
  });
}

function createSell(user, { amountRupees, cardId }) {
  assertActiveUser(user);
  const s = settings.load();
  const amount = money.toPaise(amountRupees);

  if (amount < s.min_sell) throw errors.badRequest(`Minimum sell amount is ₹${s.min_sell / 100}.`);

  return tx(() => {
    guardVelocity(user.id);
    const available = ledger.balance(user.id, "INR", "available");
    if (amount > available) throw errors.badRequest("Amount exceeds your RP balance.");

    const fee = money.pct(amount, s.sell_fee_pct);
    const net = amount - fee;
    const usdtOut = money.paiseToUsdt(net, s.rate_usdt);

    let card = null;
    if (cardId) {
      card = get("SELECT * FROM cards WHERE id = ? AND user_id = ?", cardId, user.id);
    }
    const payoutRef = card
      ? card.kind === "upi"
        ? card.upi
        : `${card.bank} ****${card.number}`
      : "USDT wallet";

    const order = createOrder({
      userId: user.id,
      type: "sell",
      status: "pending",
      amount,
      currency: "INR",
      fee,
      net,
      rate: s.rate_usdt,
      method: card ? (card.kind === "upi" ? "UPI" : "Bank") : "USDT",
      payoutRef,
      meta: {
        method: card ? (card.kind === "upi" ? "UPI" : "Bank") : "USDT",
        ref: payoutRef,
        receive: money.fromMicro(usdtOut),
        fee: fee / 100,
      },
    });

    ledger.lock(user.id, "INR", amount, {
      ref: `sell:lock:${order.public_id}`,
      kind: "sell_lock",
      memo: `Lock RP for ${order.public_id}`,
      orderId: order.id,
    });

    notifications.push(user.id, "Sell order placed", `Your sell order of ₹${money.fmtInr(amount, 0)} is being processed.`, "pending");
    return order;
  });
}

function createRecharge(user, { amountUsdt, network, txHash, proof }) {
  assertActiveUser(user);
  const proofUrl = normalizeProof(proof);
  const s = settings.load();
  const amount = money.toMicro(amountUsdt);
  if (amount < s.min_recharge) throw errors.badRequest(`Minimum deposit is ${s.min_recharge / 1e6} USDT.`);

  const net = ["TRC20", "ERC20", "BEP20", "BINANCE"].includes(network) ? network : "TRC20";
  if (txHash) {
    const clean = String(txHash).replace(/\s/g, "");
    if (!/^[A-Za-z0-9]{10,90}$/.test(clean)) throw errors.badRequest("Enter a valid transaction hash.");
  }

  return tx(() => {
    guardVelocity(user.id);
    const amountUsdt = Number(amount) / 1e6;
    const bonusRp = amountUsdt >= 500 ? 5000_00 : amountUsdt >= 300 ? 2000_00 : amountUsdt >= 100 ? 500_00 : 0;
    const order = createOrder({
      userId: user.id,
      type: "recharge",
      status: "pending",
      amount,
      currency: "USDT",
      credit: amount,
      method: net,
      utr: txHash ? String(txHash).replace(/\s/g, "") : null,
      meta: { network: net, ref: txHash ? String(txHash).slice(0, 10) + "…" : "—", bonusRp: bonusRp / 100, bonusRpMinor: bonusRp },
    });
    saveProof(order.id, proofUrl);
    notifications.push(user.id, "Deposit processing", `${money.fmtUsdt(amount)} USDT deposit on ${net} is awaiting admin approval. Any eligible RP bonus will be credited only after approval.`, "pending");
    return order;
  });
}

function createWithdraw(user, { amountRupees, method, cardId, address }) {
  assertActiveUser(user);
  const s = settings.load();
  const amount = money.toPaise(amountRupees);

  if (amount < s.min_withdraw) throw errors.badRequest(`Minimum withdrawal is ₹${s.min_withdraw / 100}.`);
  const kind = ["bank", "upi", "usdt"].includes(method) ? method : "bank";

  return tx(() => {
    guardVelocity(user.id);
    const available = ledger.balance(user.id, "INR", "available");
    if (amount > available) throw errors.badRequest("Amount exceeds your available balance.");

    const lastDay = get(
      "SELECT COALESCE(SUM(amount), 0) AS s FROM orders WHERE user_id = ? AND type = 'withdraw' AND created_at >= ? AND status != 'rejected'",
      user.id,
      Date.now() - DAY
    );
    const limits = usersService.userLimits(user);
    const dailyLimit =
      limits.withdrawDailyLimit === undefined ? s.withdrawal_daily_limit : Number(limits.withdrawDailyLimit);
    if (Number(lastDay.s) + amount > dailyLimit) {
      throw errors.conflict(`Daily withdrawal limit is ₹${(dailyLimit / 100).toLocaleString("en-IN")}.`);
    }

    let card = null;
    let payoutRef;
    if (kind === "usdt") {
      const addr = String(address || "").trim();
      if (addr.length < 20) throw errors.badRequest("Enter a valid TRC20 wallet address.");
      // The admin pays this one by hand, so the address must survive to the
      // approval screen (payout_ref / meta.ref).
      payoutRef = addr;
    } else {
      if (cardId) card = get("SELECT * FROM cards WHERE id = ? AND user_id = ?", cardId, user.id);
      if (!card) throw errors.badRequest("Add a payout account first.");
      // Admins pay by hand, so the full account details must reach the approval screen.
      payoutRef =
        card.kind === "upi"
          ? `${card.holder} · ${card.upi}`
          : `${card.holder} · ${card.bank} A/c ${card.account_no || "****" + card.number} · IFSC ${card.ifsc}`;
    }

    const fee = 0;
    const net = amount;

    const order = createOrder({
      userId: user.id,
      type: "withdraw",
      status: "pending",
      amount,
      currency: "INR",
      fee,
      net,
      rate: s.rate_usdt,
      method: kind === "usdt" ? "USDT" : kind === "upi" ? "UPI" : "Bank",
      payoutRef,
      meta: {
        method: kind === "usdt" ? "USDT" : kind === "upi" ? "UPI" : "Bank",
        ref: payoutRef,
        fee: fee / 100,
        net: net / 100,
      },
    });

    ledger.lock(user.id, "INR", amount, {
      ref: `withdraw:lock:${order.public_id}`,
      kind: "withdraw_lock",
      memo: `Lock RP for ${order.public_id}`,
      orderId: order.id,
    });

    notifications.push(user.id, "Withdrawal requested", `Your withdrawal of ₹${money.fmtInr(amount, 0)} is under review.`, "pending");
    return order;
  });
}

/* ---------------- settle ---------------- */

function approve(orderId, actor = "system") {
  return tx(() => {
    const order = typeof orderId === "object" ? orderId : get("SELECT * FROM orders WHERE id = ?", orderId);
    if (!order) throw errors.notFound("Order not found.");
    if (order.status === "completed") return order;
    if (["rejected", "expired"].includes(order.status)) {
      throw errors.conflict("This order was already rejected.");
    }

    const userId = Number(order.user_id);
    const amount = Number(order.amount);
    const fee = Number(order.fee);
    const net = Number(order.net);
    const credit = Number(order.credit);
    const s = settings.load();

    if (order.type === "buy") {
      ledger.post({
        ref: `buy:${order.public_id}`,
        kind: "buy",
        memo: `Buy RP ${order.public_id}`,
        orderId: order.id,
        createdBy: actor,
        entries: [
          { account: "psp_clearing", amount },
          { account: "bonus_expense", amount: Math.max(0, credit - amount) },
          { account: ledger.userAccount(userId, "INR", "available"), amount: -credit },
        ],
      });
    } else if (order.type === "sell") {
      const usdtOut = money.paiseToUsdt(net, Number(order.rate) || s.rate_usdt);
      ledger.post({
        ref: `sell:${order.public_id}`,
        kind: "sell",
        memo: `Sell RP ${order.public_id}`,
        orderId: order.id,
        createdBy: actor,
        entries: [
          { account: ledger.userAccount(userId, "INR", "locked"), amount },
          { account: "fee_revenue", amount: -fee },
          { account: "fx_inr", amount: -net },
          { account: "treasury", amount: usdtOut },
          { account: ledger.userAccount(userId, "USDT", "available"), amount: -usdtOut },
        ],
      });
    } else if (order.type === "recharge") {
      ledger.post({
        ref: `recharge:${order.public_id}`,
        kind: "recharge",
        memo: `USDT deposit ${order.public_id}`,
        orderId: order.id,
        createdBy: actor,
        entries: [
          { account: "treasury", amount },
          { account: ledger.userAccount(userId, "USDT", "available"), amount: -amount },
        ],
      });
      const rechargeMeta = safeJson(order.meta) || {};
      const bonusRp = Number(rechargeMeta.bonusRpMinor || 0);
      if (bonusRp > 0) {
        ledger.post({
          ref: `recharge-bonus:${order.public_id}`,
          kind: "recharge_bonus",
          memo: `USDT deposit bonus ${order.public_id}`,
          orderId: order.id,
          createdBy: actor,
          entries: [
            { account: "bonus_expense", amount: bonusRp },
            { account: ledger.userAccount(userId, "INR", "available"), amount: -bonusRp },
          ],
        });
      }
    } else if (order.type === "withdraw") {
      ledger.post({
        ref: `withdraw:${order.public_id}`,
        kind: "withdraw",
        memo: `Withdrawal ${order.public_id}`,
        orderId: order.id,
        createdBy: actor,
        entries: [
          { account: ledger.userAccount(userId, "INR", "locked"), amount },
          { account: "fee_revenue", amount: -fee },
          { account: "psp_clearing", amount: -net },
        ],
      });
    } else {
      throw errors.badRequest("Unknown order type.");
    }

    run(
      "UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ?, reviewed_by = ? WHERE id = ?",
      Date.now(),
      Date.now(),
      actor,
      order.id
    );

    const titles = {
      buy: "RP credited",
      sell: "Sell order completed",
      recharge: "USDT deposit credited",
      withdraw: "Withdrawal sent",
    };
    notifications.push(
      userId,
      titles[order.type] || "Order completed",
      `${TITLES[order.type]} · ${
        order.currency === "USDT"
          ? money.fmtUsdt(amount) + " USDT"
          : "₹" + money.fmtInr(amount, 0)
      } has been processed.`,
      "success"
    );

    if (order.type === "buy" || order.type === "sell") {
      team.payRebates(userId, order, amount, actor);
    }

    return get("SELECT * FROM orders WHERE id = ?", order.id);
  });
}

function reject(orderId, actor = "system", reason = "") {
  return tx(() => {
    const order = typeof orderId === "object" ? orderId : get("SELECT * FROM orders WHERE id = ?", orderId);
    if (!order) throw errors.notFound("Order not found.");
    if (order.status === "completed") throw errors.conflict("Completed orders cannot be rejected.");
    if (order.status === "rejected") return order;

    if (order.type === "sell" || order.type === "withdraw") {
      ledger.unlock(Number(order.user_id), "INR", Number(order.amount), {
        ref: `unlock:${order.public_id}`,
        kind: `${order.type}_unlock`,
        memo: `Release RP for rejected ${order.public_id}`,
        orderId: order.id,
      });
    }

    run(
      "UPDATE orders SET status = 'rejected', note = ?, updated_at = ?, reviewed_by = ? WHERE id = ?",
      reason || order.note,
      Date.now(),
      actor,
      order.id
    );

    notifications.push(
      order.user_id,
      "Order rejected",
      `${TITLES[order.type]} ${order.public_id} was not approved.${reason ? " " + reason : ""} Any locked RP has been returned.`,
      "pending"
    );

    return get("SELECT * FROM orders WHERE id = ?", order.id);
  });
}

/* ---------------- queries ---------------- */

function listForUser(userId, { type, status, limit = 50 } = {}) {
  let sql = "SELECT * FROM orders WHERE user_id = ?";
  const params = [userId];
  if (type) {
    sql += " AND type = ?";
    params.push(type);
  }
  if (status) {
    sql += " AND status = ?";
    params.push(status);
  }
  sql += " ORDER BY created_at DESC, id DESC LIMIT ?";
  params.push(Number(limit));
  return all(sql, ...params);
}

function adminWhere({ type, status, search } = {}) {
  let sql = " FROM orders o JOIN users u ON u.id = o.user_id LEFT JOIN order_proofs p ON p.order_id = o.id WHERE 1=1";
  const params = [];
  if (type) {
    sql += " AND o.type = ?";
    params.push(type);
  }
  if (status) {
    sql += " AND o.status = ?";
    params.push(status);
  }
  if (search) {
    sql += " AND (o.public_id LIKE ? OR o.utr LIKE ? OR u.phone LIKE ? OR u.name LIKE ?)";
    const q = `%${search}%`;
    params.push(q, q, q, q);
  }
  return { sql, params };
}

function listAdmin({ type, status, search, limit = 100, offset = 0 } = {}) {
  const { sql, params } = adminWhere({ type, status, search });
  return all(
    `SELECT o.*, u.name AS user_name, u.phone AS user_phone, u.public_id AS user_public_id,
            CASE WHEN p.order_id IS NOT NULL THEN 1 ELSE 0 END AS has_proof${sql}
      ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`,
    ...params,
    Math.min(Math.max(Number(limit) || 100, 1), 500),
    Math.max(Number(offset) || 0, 0)
  );
}

function countAdmin({ type, status, search } = {}) {
  const { sql, params } = adminWhere({ type, status, search });
  return Number(get(`SELECT COUNT(*) AS c${sql}`, ...params).c);
}

function counts() {
  const rows = all("SELECT type, status, COUNT(*) AS c, COALESCE(SUM(amount),0) AS total FROM orders GROUP BY type, status");
  const out = { byStatus: {}, byType: {}, pending: 0 };
  for (const r of rows) {
    out.byStatus[r.status] = (out.byStatus[r.status] || 0) + Number(r.c);
    out.byType[r.type] = (out.byType[r.type] || 0) + Number(r.c);
    if (["awaiting_payment", "under_review", "pending", "processing"].includes(r.status)) {
      out.pending += Number(r.c);
    }
  }
  return out;
}

module.exports = {
  getBuyBonusPct,
  serialize,
  getByPublicId,
  createBuy,
  createSell,
  createRecharge,
  createWithdraw,
  approve,
  reject,
  listForUser,
  listAdmin,
  countAdmin,
  counts,
  TITLES,
  safeJson,
};
