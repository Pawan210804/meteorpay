"use strict";
const express = require("express");
const { get, all, run } = require("../db");
const v = require("../lib/validate");
const { errors } = require("../lib/errors");
const { audit } = require("../lib/audit");
const { verifyToken } = require("../lib/crypto");
const auth = require("../services/auth");
const users = require("../services/users");
const snapshot = require("../services/snapshot");
const orders = require("../services/orders");
const rewards = require("../services/rewards");
const team = require("../services/team");
const ranking = require("../services/ranking");
const notifications = require("../services/notifications");
const settings = require("../services/settings");
const { requireAuth, bearer } = require("../middleware/auth");

const router = express.Router();

// Only the mobile-app endpoints on this router need a session. Matching on the
// path (instead of a blanket router.use) keeps /api/admin and unknown routes
// from being answered with a 401.
const OWNED = /^\/(state|me|cards|notifications|rewards|team|ranking|transactions|support|config)(\/|$)/;
router.use((req, res, next) => (OWNED.test(req.path) ? requireAuth(req, res, next) : next()));


/* ---------------- state ---------------- */

router.get("/state", (req, res) => {
  res.json({ state: snapshot.build(req.user) });
});

router.get("/me", (req, res) => {
  res.json({ user: users.publicUser(req.user), settings: users.getSettings(req.user.id) });
});

router.patch("/me", (req, res, next) => {
  try {
    const body = req.body || {};
    const name = v.str(body.name, "Name", { min: 2, max: 60 });
    const email = body.email === undefined ? undefined : v.email(body.email);
    const user = users.updateProfile(req.user.id, { name, email });
    res.json({ user: users.publicUser(user), state: snapshot.build(user) });
  } catch (err) {
    next(err);
  }
});

router.post("/me/password", (req, res, next) => {
  try {
    const { current, next: nextPassword } = req.body || {};
    users.changePassword(req.user.id, { current, next: v.newPassword(nextPassword) });
    // Keep this device signed in but drop any other session that may have been
    // stolen before the password changed.
    const payload = verifyToken(bearer(req));
    auth.revokeOthers(req.user.id, payload && payload.sid);
    audit(req.user.public_id, "password.change", "self", null, req.ip);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.patch("/me/settings", (req, res, next) => {
  try {
    const patch = req.body || {};
    const nextSettings = users.updateSettings(req.user.id, patch);
    res.json({ settings: nextSettings });
  } catch (err) {
    next(err);
  }
});

router.post("/me/kyc", (req, res, next) => {
  try {
    const docs = (req.body && req.body.documents) || [];
    const result = users.submitKyc(req.user.id, docs);
    audit(req.user.public_id, "kyc.submit", "self", { count: docs.length }, req.ip);
    res.json({ kycStatus: result.kyc_status });
  } catch (err) {
    next(err);
  }
});

/* ---------------- payout methods ---------------- */

router.get("/cards", (req, res) => {
  res.json({
    cards: all(
      "SELECT id, kind, bank, holder, number, ifsc, upi FROM cards WHERE user_id = ? AND status = 'active' ORDER BY id",
      req.user.id
    ),
  });
});

router.post("/cards", (req, res, next) => {
  try {
    const body = req.body || {};
    const kind = v.oneOf(body.kind, ["bank", "upi"], "Account type");
    const holder = v.str(body.holder, "Account holder name", { min: 2, max: 80 });

    if (kind === "bank") {
      const bank = v.str(body.bank, "Bank name", { min: 2, max: 80 });
      const number = String(body.number || "").replace(/\s/g, "");
      const ifsc = String(body.ifsc || "").trim().toUpperCase();
      if (!/^\d{6,18}$/.test(number)) throw errors.badRequest("Enter a valid account number.");
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) throw errors.badRequest("Enter a valid IFSC code.");
      const r = run(
        "INSERT INTO cards (user_id, kind, bank, holder, number, account_no, ifsc, created_at) VALUES (?,?,?,?,?,?,?,?)",
        req.user.id,
        "bank",
        bank,
        holder,
        number.slice(-4),
        number,
        ifsc,
        Date.now()
      );
      return res.status(201).json({ card: get("SELECT * FROM cards WHERE id = ?", r.lastId) });
    }

    const upi = v.upi(body.upi);
    const r = run(
      "INSERT INTO cards (user_id, kind, bank, holder, upi, created_at) VALUES (?,?,?,?,?,?)",
      req.user.id,
      "upi",
      "UPI",
      holder,
      upi,
      Date.now()
    );
    res.status(201).json({ card: get("SELECT * FROM cards WHERE id = ?", r.lastId) });
  } catch (err) {
    next(err);
  }
});

router.delete("/cards/:id", (req, res, next) => {
  try {
    const card = get("SELECT * FROM cards WHERE id = ? AND user_id = ?", Number(req.params.id), req.user.id);
    if (!card) throw errors.notFound("Payout account not found.");
    run("UPDATE cards SET status = 'removed' WHERE id = ?", card.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ---------------- notifications ---------------- */

router.get("/notifications", (req, res) => {
  res.json({
    notifications: notifications.list(req.user.id, 50),
    unread: notifications.unreadCount(req.user.id),
  });
});

router.post("/notifications/read-all", (req, res) => {
  notifications.markAllRead(req.user.id);
  res.json({ ok: true, unread: 0 });
});

router.post("/notifications/:id/read", (req, res) => {
  const raw = String(req.params.id).replace(/^n/, "");
  notifications.markRead(req.user.id, Number(raw));
  res.json({ ok: true });
});

/* ---------------- rewards & team ---------------- */

router.get("/rewards", (req, res) => {
  res.json(rewards.summary(req.user.id));
});

router.post("/rewards/newcomer/claim", (req, res, next) => {
  try {
    const result = rewards.claimNewcomer(req.user.id);
    res.json({ ...result, state: snapshot.build(req.user) });
  } catch (err) {
    next(err);
  }
});

router.post("/rewards/invite/:slot/claim", (req, res, next) => {
  try {
    const result = rewards.claimInvite(req.user.id, Number(req.params.slot));
    res.json({ ...result, state: snapshot.build(req.user) });
  } catch (err) {
    next(err);
  }
});

router.get("/team", (req, res) => {
  res.json({ team: team.teamSummary(req.user.id), upline: team.uplineChain(req.user.id) });
});

router.get("/ranking", (req, res) => {
  res.json(ranking.boards());
});

/* ---------------- transactions ---------------- */

router.get("/transactions", (req, res) => {
  const type = req.query.type ? String(req.query.type) : undefined;
  const status = req.query.status ? String(req.query.status) : undefined;
  const rows = orders.listForUser(req.user.id, { type, status, limit: Number(req.query.limit) || 50 });
  res.json({ transactions: rows.map(orders.serialize) });
});

/* ---------------- support ---------------- */

function botReply(text) {
  const t = String(text || "").toLowerCase();
  if (t.includes("deposit") || t.includes("utr") || t.includes("not credited"))
    return "I can help with that. Please share your order ID and the 12-digit UTR. Deposits are usually credited within 10 minutes after the network confirms. You can find the order in Records → Recharge.";
  if (t.includes("withdraw"))
    return "Withdrawals are reviewed for security and typically arrive within 30 minutes. Check that your payout account name matches your profile. You can track the status in Records.";
  if (t.includes("team") || t.includes("rebate"))
    return "X Pay pays 5% on level 1, 3% on level 2 and 2% on level 3 of your team's trading volume. Rebates are credited automatically after each completed trade.";
  if (t.includes("sell"))
    return "Selling RP has been retired. To cash out, open the Withdraw tab, add your bank or UPI payout account, and withdraw a minimum of ₹500.";
  if (t.includes("bonus") || t.includes("reward") || t.includes("newcomer"))
    return "You can claim your newcomer bonus once per day from Mine → Newcomer. Invitation milestone rewards are on the Invitation Rewards page.";
  if (t.includes("password") || t.includes("login"))
    return "You can reset your password from Settings → Security Centre. If you're locked out, our team can verify your account using your registered mobile number.";
  return "Thanks for reaching out! A support agent will join shortly. Meanwhile, you can check Records for order status or visit the Tutorials section for step-by-step guides.";
}

router.get("/support/messages", (req, res) => {
  res.json({ messages: snapshot.chatMessages(req.user.id) });
});

router.post("/support/messages", (req, res, next) => {
  try {
    const text = v.str(req.body && req.body.text, "Message", { min: 1, max: 1000 });
    const ticket = snapshot.ensureTicket(req.user.id);
    const now = Date.now();
    run(
      "INSERT INTO support_messages (ticket_id, sender, body, created_at) VALUES (?,?,?,?)",
      ticket.id,
      "user",
      text,
      now
    );
    const reply = botReply(text);
    run(
      "INSERT INTO support_messages (ticket_id, sender, body, created_at) VALUES (?,?,?,?)",
      ticket.id,
      "bot",
      reply,
      now + 1
    );
    run("UPDATE support_tickets SET updated_at = ? WHERE id = ?", now, ticket.id);
    res.json({ messages: snapshot.chatMessages(req.user.id) });
  } catch (err) {
    next(err);
  }
});

/* ---------------- public config ---------------- */

router.get("/config", (req, res) => {
  res.json(settings.publicSettings());
});

module.exports = router;
