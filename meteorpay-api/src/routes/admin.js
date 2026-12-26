"use strict";
const express = require("express");
const crypto = require("node:crypto");
const { get, all, run, tx } = require("../db");
const v = require("../lib/validate");
const { errors } = require("../lib/errors");
const { audit } = require("../lib/audit");
const { hashPassword } = require("../lib/crypto");
const { publicId, inviteCode } = require("../lib/ids");
const auth = require("../services/auth");
const orders = require("../services/orders");
const users = require("../services/users");
const ledger = require("../services/ledger");
const settings = require("../services/settings");
const team = require("../services/team");
const notifications = require("../services/notifications");
const { requireAuth, requireRole, requireScope } = require("../middleware/auth");
const { rateLimit } = require("../middleware/rateLimit");

const router = express.Router();

const requireAdmin = requireRole("admin", "finance", "support");
const requireFinance = requireRole("admin", "finance");
const requireSuper = requireRole("admin");

/* ---------------- login ---------------- */

router.post("/login", rateLimit({ windowMs: 10 * 60_000, max: 20 }), (req, res, next) => {
  try {
    const body = req.body || {};
    const phone = v.phone(body.phone);
    const password = v.password(body.password);
    const { user, session } = auth.adminLogin({ phone, password }, req);
    audit(user.public_id, "admin.login", "self", null, req.ip);
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      admin: { id: user.public_id, name: user.name, role: user.role, phone: user.phone },
    });
  } catch (err) {
    next(err);
  }
});

// Only sessions minted by /api/admin/login may touch the endpoints below.
router.use(requireScope("admin"));

router.get("/me", requireAuth, requireAdmin, (req, res) => {
  res.json({ admin: { id: req.user.public_id, name: req.user.name, role: req.user.role } });
});

/* ---------------- overview ---------------- */

router.get("/overview", requireAuth, requireAdmin, (req, res) => {
  const dayAgo = Date.now() - 86_400_000;
  const counts = orders.counts();

  const userCount = get("SELECT COUNT(*) AS c FROM users WHERE role = 'user'");
  const frozen = get("SELECT COUNT(*) AS c FROM users WHERE status = 'frozen'");
  const kycPending = get("SELECT COUNT(*) AS c FROM users WHERE kyc_status = 'pending'");
  const volumeToday = get(
    "SELECT COALESCE(SUM(amount),0) AS s FROM orders WHERE status='completed' AND currency='INR' AND type IN ('buy','sell') AND completed_at >= ?",
    dayAgo
  );
  const feesToday = get(
    "SELECT COALESCE(SUM(fee),0) AS s FROM orders WHERE status='completed' AND fee > 0 AND completed_at >= ?",
    dayAgo
  );
  const liabilitiesRp = get(
    `SELECT COALESCE(SUM(p.amount),0) AS s FROM postings p JOIN accounts a ON a.id = p.account_id
      WHERE a.code LIKE 'INR:%:%' AND a.kind = 'liability'`
  );
  const liabilitiesUsdt = get(
    `SELECT COALESCE(SUM(p.amount),0) AS s FROM postings p JOIN accounts a ON a.id = p.account_id
      WHERE a.code LIKE 'USDT:%:%' AND a.kind = 'liability'`
  );

  res.json({
    users: { total: Number(userCount.c), frozen: Number(frozen.c), kycPending: Number(kycPending.c) },
    passwordResets: Number(get("SELECT COUNT(*) AS c FROM password_resets WHERE status = 'pending'").c),
    orders: counts,
    today: { volume: Number(volumeToday.s), fees: Number(feesToday.s) },
    liabilities: { rp: -Number(liabilitiesRp.s), usdt: -Number(liabilitiesUsdt.s) },
    ledgerImbalance: ledger.imbalance(),
    recentOrders: orders.listAdmin({ limit: 8 }).map((o) => ({
      id: o.public_id,
      type: o.type,
      status: o.status,
      amount: Number(o.amount),
      currency: o.currency,
      user: o.user_name,
      phone: o.user_phone,
      createdAt: Number(o.created_at),
    })),
    recentAudit: all("SELECT * FROM audit_log ORDER BY id DESC LIMIT 8"),
    settings: {
      autoSettleSeconds: settings.one("auto_settle_seconds"),
      maintenance: settings.one("maintenance"),
      rateUsdt: settings.one("rate_usdt"),
    },
  });
});

/* ---------------- orders ---------------- */

router.get("/orders", requireAuth, requireAdmin, (req, res) => {
  const filters = {
    type: req.query.type ? String(req.query.type) : undefined,
    status: req.query.status ? String(req.query.status) : undefined,
    search: req.query.q ? String(req.query.q) : undefined,
  };
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const rows = orders.listAdmin({ ...filters, limit, offset });
  res.json({
    total: orders.countAdmin(filters),
    limit,
    offset,
    orders: rows.map((o) => ({ ...o, meta: orders.safeJson(o.meta) })),
  });
});

router.get("/orders/:id", requireAuth, requireAdmin, (req, res, next) => {
  try {
    const id = String(req.params.id);
    const row = orders.listAdmin({ search: id, limit: 20 }).find((o) => o.public_id === id);
    if (!row) throw errors.notFound("Order not found.");
    const proof = get("SELECT data_url FROM order_proofs WHERE order_id = ?", row.id);
    res.json({ order: { ...row, meta: orders.safeJson(row.meta), proofUrl: proof ? proof.data_url : null } });
  } catch (err) {
    next(err);
  }
});

router.post("/orders/:id/approve", requireAuth, requireFinance, (req, res, next) => {
  try {
    const row = get("SELECT * FROM orders WHERE public_id = ?", String(req.params.id));
    if (!row) throw errors.notFound("Order not found.");
    const updated = orders.approve(row.id, req.user.public_id);
    audit(req.user.public_id, "order.approve", row.public_id, { type: row.type, amount: row.amount }, req.ip);
    res.json({ order: { ...updated, meta: orders.safeJson(updated.meta) } });
  } catch (err) {
    next(err);
  }
});

router.post("/orders/:id/reject", requireAuth, requireFinance, (req, res, next) => {
  try {
    const row = get("SELECT * FROM orders WHERE public_id = ?", String(req.params.id));
    if (!row) throw errors.notFound("Order not found.");
    const reason = v.str(req.body && req.body.reason, "Reason", { required: false, max: 300 });
    const updated = orders.reject(row.id, req.user.public_id, reason);
    audit(req.user.public_id, "order.reject", row.public_id, { reason }, req.ip);
    res.json({ order: { ...updated, meta: orders.safeJson(updated.meta) } });
  } catch (err) {
    next(err);
  }
});

/* ---------------- users ---------------- */

router.post("/users/:id/payout", requireAuth, requireFinance, (req, res, next) => {
  try {
    const user = get("SELECT * FROM users WHERE public_id = ?", String(req.params.id));
    if (!user) throw errors.notFound("User not found.");
    const body = req.body || {};
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw errors.badRequest("Enter a valid payout amount.");
    const cardId = Number(body.cardId);
    if (!Number.isInteger(cardId) || cardId <= 0) throw errors.badRequest("Choose a payout account.");
    const order = orders.payoutByAdmin(user, { amountRupees: amount, cardId }, req.user.public_id);
    audit(
      req.user.public_id,
      "user.payout",
      user.public_id,
      { order: order.public_id, amount: order.amount, cardId },
      req.ip
    );
    res.status(201).json({ order: { ...order, meta: orders.safeJson(order.meta) } });
  } catch (err) {
    next(err);
  }
});

router.get("/users", requireAuth, requireAdmin, (req, res) => {
  const filters = {
    search: req.query.q ? String(req.query.q) : undefined,
    role: req.query.role ? String(req.query.role) : undefined,
    status: req.query.status ? String(req.query.status) : undefined,
    kyc: req.query.kyc ? String(req.query.kyc) : undefined,
  };
  const limit = Math.min(Number(req.query.limit) || 50, 500);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const rows = users.listAdmin({
    ...filters,
    sort: req.query.sort ? String(req.query.sort) : "newest",
    limit,
    offset,
  });

  res.json({
    total: users.countAdmin(filters),
    limit,
    offset,
    counts: {
      active: users.countAdmin({ status: "active" }),
      frozen: users.countAdmin({ status: "frozen" }),
      closed: users.countAdmin({ status: "closed" }),
      kycPending: users.countAdmin({ kyc: "pending" }),
      staff: users.countAdmin({ role: "admin" }) + users.countAdmin({ role: "finance" }) + users.countAdmin({ role: "support" }),
    },
    users: rows.map((u) => ({
      ...users.publicUser(u),
      rp: ledger.balance(u.id, "INR") / 100,
      usdt: ledger.balance(u.id, "USDT") / 1e6,
      lockedRp: ledger.balance(u.id, "INR", "locked") / 100,
      referrals: team.directReferralCount(u.id),
      teamSize: team.teamSize(u.id),
      statusReason: u.status_reason || null,
      limits: users.userLimits(u),
      lastLoginAt: u.last_login_at || null,
    })),
  });
});

router.get("/users/:id", requireAuth, requireAdmin, (req, res, next) => {
  try {
    const user = get("SELECT * FROM users WHERE public_id = ?", String(req.params.id));
    if (!user) throw errors.notFound("User not found.");

    const now = Date.now();
    const orderStats = get(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
              COALESCE(SUM(CASE WHEN status IN ('pending','awaiting_payment','under_review','processing') THEN 1 ELSE 0 END), 0) AS open,
              COALESCE(SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
              COALESCE(SUM(CASE WHEN status = 'completed' THEN fee ELSE 0 END), 0) AS fees
         FROM orders WHERE user_id = ?`,
      user.id
    );

    res.json({
      user: {
        ...users.publicUser(user),
        statusReason: user.status_reason || null,
        lastLoginAt: user.last_login_at || null,
      },
      balances: {
        rp: ledger.balance(user.id, "INR") / 100,
        usdt: ledger.balance(user.id, "USDT") / 1e6,
        lockedRp: ledger.balance(user.id, "INR", "locked") / 100,
      },
      limits: users.userLimits(user),
      orderStats: {
        total: Number(orderStats.total || 0),
        completed: Number(orderStats.completed || 0),
        open: Number(orderStats.open || 0),
        rejected: Number(orderStats.rejected || 0),
        fees: Number(orderStats.fees || 0) / 100,
      },
      referrals: { direct: team.directReferralCount(user.id), size: team.teamSize(user.id) },
      orders: orders.listForUser(user.id, { limit: 30 }).map(orders.serialize),
      team: team.teamSummary(user.id),
      cards: all(
        "SELECT id, kind, bank, holder, number, account_no, ifsc, upi, status FROM cards WHERE user_id = ? ORDER BY id",
        user.id
      ),
      kycDocs: all(
        "SELECT id, kind, file_name, status, created_at, CASE WHEN data_url IS NOT NULL THEN 1 ELSE 0 END AS has_file FROM kyc_documents WHERE user_id = ? ORDER BY id DESC",
        user.id
      ),
      notes: all("SELECT id, author, body, created_at FROM user_notes WHERE user_id = ? ORDER BY id DESC LIMIT 50", user.id),
      sessions: all(
        "SELECT id, device, ip, created_at, expires_at FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 20",
        user.id,
        now
      ),
      ledger: all(
        `SELECT p.id, p.amount, p.currency, a.code, a.kind, j.kind AS journal_kind, j.memo, j.ref, j.created_at
           FROM postings p
           JOIN accounts a ON a.id = p.account_id
           JOIN journals j ON j.id = p.journal_id
          WHERE a.user_id = ?
          ORDER BY p.id DESC LIMIT 40`,
        user.id
      ),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/users/:id/status", requireAuth, requireFinance, (req, res, next) => {
  try {
    const body = req.body || {};
    const status = v.oneOf(body.status, ["active", "frozen", "closed"], "Status");
    const reason = v.str(body.reason, "Reason", { required: false, max: 300 });
    const user = get("SELECT * FROM users WHERE public_id = ?", String(req.params.id));
    if (!user) throw errors.notFound("User not found.");
    if (user.id === req.user.id) throw errors.badRequest("You cannot change your own account status.");
    if (user.role === "admin" && req.user.role !== "admin") {
      throw errors.forbidden("Only an admin can change an admin account.");
    }
    if (status === "closed" && req.user.role !== "admin") {
      throw errors.forbidden("Only an admin can close an account.");
    }
    if ((status === "frozen" || status === "closed") && !String(reason || "").trim()) {
      throw errors.badRequest("A reason is required when freezing or closing an account.");
    }
    if (user.role === "admin" && status !== "active") {
      const admins = get("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND status = 'active'");
      if (Number(admins.c) <= 1) throw errors.conflict("Cannot disable the last active admin.");
    }

    run(
      "UPDATE users SET status = ?, status_reason = ? WHERE id = ?",
      status,
      status === "active" ? null : reason,
      user.id
    );
    if (status !== "active") auth.revokeAll(user.id);
    audit(req.user.public_id, "user.status", user.public_id, { status, reason }, req.ip);
    res.json({ ok: true, status, reason: status === "active" ? null : reason });
  } catch (err) {
    next(err);
  }
});

router.post("/users/:id/password", requireAuth, requireSuper, (req, res, next) => {
  try {
    const user = get("SELECT * FROM users WHERE public_id = ?", String(req.params.id));
    if (!user) throw errors.notFound("User not found.");
    if (user.id === req.user.id) throw errors.badRequest("Use your own account screen to change your password.");

    const given = String((req.body && req.body.password) || "");
    const password = given ? v.newPassword(given) : crypto.randomBytes(9).toString("base64url");

    const passwordHash = hashPassword(password);
    const now = Date.now();
    tx(() => {
      run("UPDATE users SET password_hash = ? WHERE id = ?", passwordHash, user.id);
      run(
        `INSERT INTO password_resets (user_id, password_hash, status, created_at, decided_at, decided_by)
         VALUES (?,?,?,?,?,?)`,
        user.id,
        passwordHash,
        "approved",
        now,
        now,
        req.user.public_id
      );
      auth.revokeAll(user.id);
    });
    audit(req.user.public_id, "user.password_reset", user.public_id, { generated: !given }, req.ip);
    res.json({ ok: true, generated: !given, password: given ? null : password });
  } catch (err) {
    next(err);
  }
});

/* ---------------- customer password reset requests ---------------- */

router.get("/password-resets", requireAuth, requireSuper, (req, res) => {
  const select = `SELECT r.id, r.status, r.created_at AS requestedAt, r.decided_at AS decidedAt, r.decided_by AS decidedBy,
                         u.public_id AS userId, u.name, u.phone, u.email, u.status AS userStatus
                    FROM password_resets r JOIN users u ON u.id = r.user_id`;
  const resets = all(`${select} WHERE r.status = 'pending' ORDER BY r.id DESC LIMIT 100`);
  const history = all(
    `${select} WHERE r.status != 'pending' ORDER BY COALESCE(r.decided_at, r.created_at) DESC, r.id DESC LIMIT 50`
  );
  res.json({ resets, history, autoApprove: !!settings.one("auto_approve_password_resets") });
});

router.post("/password-resets/:id/approve", requireAuth, requireSuper, (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const request = get("SELECT * FROM password_resets WHERE id = ? AND status = 'pending'", id);
    if (!request) throw errors.notFound("Reset request not found or already handled.");
    const user = get("SELECT * FROM users WHERE id = ?", request.user_id);
    if (!user) throw errors.notFound("User not found.");

    tx(() => {
      run("UPDATE users SET password_hash = ? WHERE id = ?", request.password_hash, user.id);
      run(
        "UPDATE password_resets SET status = 'approved', decided_at = ?, decided_by = ? WHERE id = ?",
        Date.now(),
        req.user.public_id,
        id
      );
      auth.revokeAll(user.id);
    });
    notifications.push(
      user.id,
      "Password changed",
      "Support approved your password reset. Sign in with the new password you chose.",
      "security"
    );
    audit(req.user.public_id, "user.password_reset_approved", user.public_id, { request: id }, req.ip);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/password-resets/:id/reject", requireAuth, requireSuper, (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const row = get("SELECT * FROM password_resets WHERE id = ? AND status = 'pending'", id);
    if (!row) throw errors.notFound("Reset request not found or already handled.");
    run(
      "UPDATE password_resets SET status = 'rejected', decided_at = ?, decided_by = ? WHERE id = ?",
      Date.now(),
      req.user.public_id,
      id
    );
    notifications.push(
      row.user_id,
      "Password reset declined",
      "Your password reset request was declined. Your old password still works. Contact support if you need help.",
      "security"
    );
    audit(req.user.public_id, "user.password_reset_rejected", null, { request: id }, req.ip);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/users/:id/vip", requireAuth, requireSuper, (req, res, next) => {
  try {
    const user = get("SELECT * FROM users WHERE public_id = ?", String(req.params.id));
    if (!user) throw errors.notFound("User not found.");
    const vip = v.int(req.body && req.body.vip, "VIP level", { min: 1, max: 10 });
    run("UPDATE users SET vip = ? WHERE id = ?", vip, user.id);
    audit(req.user.public_id, "user.vip", user.public_id, { vip }, req.ip);
    res.json({ ok: true, vip });
  } catch (err) {
    next(err);
  }
});

router.post("/users/:id/limits", requireAuth, requireSuper, (req, res, next) => {
  try {
    const user = get("SELECT * FROM users WHERE public_id = ?", String(req.params.id));
    if (!user) throw errors.notFound("User not found.");
    const limits = users.userLimits(user);
    const raw = req.body && req.body.withdrawDailyLimit;
    if (raw === null || raw === undefined || raw === "") {
      delete limits.withdrawDailyLimit;
    } else {
      limits.withdrawDailyLimit = v.int(raw, "Withdrawal limit", { min: 0, max: 100_000_000_000 });
    }
    run("UPDATE users SET limits = ? WHERE id = ?", JSON.stringify(limits), user.id);
    audit(req.user.public_id, "user.limits", user.public_id, limits, req.ip);
    res.json({ ok: true, limits });
  } catch (err) {
    next(err);
  }
});

router.post("/users/:id/notes", requireAuth, requireAdmin, (req, res, next) => {
  try {
    const user = get("SELECT * FROM users WHERE public_id = ?", String(req.params.id));
    if (!user) throw errors.notFound("User not found.");
    const body = v.str(req.body && req.body.body, "Note", { min: 2, max: 1000 });
    const r = run(
      "INSERT INTO user_notes (user_id, author, body, created_at) VALUES (?,?,?,?)",
      user.id,
      req.user.public_id,
      body,
      Date.now()
    );
    audit(req.user.public_id, "user.note", user.public_id, null, req.ip);
    res.status(201).json({ note: get("SELECT * FROM user_notes WHERE id = ?", r.lastId) });
  } catch (err) {
    next(err);
  }
});

router.post("/users/:id/profile", requireAuth, requireSuper, (req, res, next) => {
  try {
    const user = get("SELECT * FROM users WHERE public_id = ?", String(req.params.id));
    if (!user) throw errors.notFound("User not found.");
    const updated = users.updateProfile(user.id, {
      name: req.body && req.body.name,
      email: req.body && req.body.email,
    });
    audit(req.user.public_id, "user.profile", user.public_id, { name: updated.name, email: updated.email }, req.ip);
    res.json({ ok: true, user: users.publicUser(updated) });
  } catch (err) {
    next(err);
  }
});

router.post("/users/:id/notify", requireAuth, requireAdmin, (req, res, next) => {
  try {
    const user = get("SELECT * FROM users WHERE public_id = ?", String(req.params.id));
    if (!user) throw errors.notFound("User not found.");
    const title = v.str(req.body && req.body.title, "Title", { min: 2, max: 80 });
    const body = v.str(req.body && req.body.body, "Message", { min: 2, max: 500 });
    const kind = ["promo", "system", "pending", "success", "info"].includes(req.body && req.body.kind)
      ? req.body.kind
      : "system";
    notifications.push(user.id, title, body, kind);
    audit(req.user.public_id, "user.notify", user.public_id, { title, kind }, req.ip);
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.get("/kyc/:id", requireAuth, requireFinance, (req, res, next) => {
  try {
    const doc = get("SELECT * FROM kyc_documents WHERE id = ?", Number(req.params.id));
    if (!doc) throw errors.notFound("Document not found.");
    const user = get("SELECT public_id FROM users WHERE id = ?", doc.user_id);
    audit(req.user.public_id, "kyc.view", (user && user.public_id) || String(doc.user_id), { document: doc.id }, req.ip);
    res.json({
      document: {
        id: doc.id,
        kind: doc.kind,
        fileName: doc.file_name,
        status: doc.status,
        createdAt: doc.created_at,
        dataUrl: doc.data_url,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post("/users/:id/sessions/revoke", requireAuth, requireFinance, (req, res, next) => {
  try {
    const user = get("SELECT * FROM users WHERE public_id = ?", String(req.params.id));
    if (!user) throw errors.notFound("User not found.");
    const active = get(
      "SELECT COUNT(*) AS c FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?",
      user.id,
      Date.now()
    );
    auth.revokeAll(user.id);
    audit(req.user.public_id, "user.sessions_revoke", user.public_id, { sessions: Number(active.c) }, req.ip);
    res.json({ ok: true, revoked: Number(active.c) });
  } catch (err) {
    next(err);
  }
});

/* ---------------- staff accounts ---------------- */

router.get("/staff", requireAuth, requireSuper, (req, res) => {
  const rows = all(
    "SELECT * FROM users WHERE role != 'user' ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'finance' THEN 1 ELSE 2 END, created_at ASC"
  );
  res.json({
    staff: rows.map((u) => ({
      ...users.publicUser(u),
      statusReason: u.status_reason || null,
      lastLoginAt: u.last_login_at || null,
      sessions: Number(
        get(
          "SELECT COUNT(*) AS c FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?",
          u.id,
          Date.now()
        ).c
      ),
    })),
  });
});

router.post("/staff", requireAuth, requireSuper, (req, res, next) => {
  try {
    const body = req.body || {};
    const phone = v.phone(body.phone);
    const password = v.newPassword(body.password);
    const name = v.str(body.name, "Name", { min: 2, max: 60 });
    const role = v.oneOf(body.role, ["support", "finance", "admin"], "Role");
    if (password.length < 10) throw errors.badRequest("Staff passwords must be at least 10 characters.");
    if (get("SELECT id FROM users WHERE phone = ?", phone)) {
      throw errors.conflict("An account with this mobile number already exists.");
    }

    const created = run(
      `INSERT INTO users (public_id, phone, name, password_hash, role, status, vip, invite_code, referred_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      publicId(),
      phone,
      name,
      hashPassword(password),
      role,
      "active",
      1,
      inviteCode(name),
      null,
      Date.now()
    );
    run("INSERT INTO user_settings (user_id) VALUES (?)", created.lastId);
    audit(req.user.public_id, "staff.create", phone, { role }, req.ip);
    res.status(201).json({ ok: true, staff: users.publicUser(get("SELECT * FROM users WHERE id = ?", created.lastId)) });
  } catch (err) {
    next(err);
  }
});

router.post("/users/:id/role", requireAuth, requireSuper, (req, res, next) => {
  try {
    const role = v.oneOf(req.body && req.body.role, ["user", "support", "finance", "admin"], "Role");
    const user = get("SELECT * FROM users WHERE public_id = ?", String(req.params.id));
    if (!user) throw errors.notFound("User not found.");
    if (user.id === req.user.id && role !== "admin") throw errors.badRequest("You cannot remove your own admin role.");
    if (user.role === "admin" && role !== "admin") {
      const admins = get("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND status = 'active'");
      if (Number(admins.c) <= 1) throw errors.conflict("Cannot demote the last active admin.");
    }
    run("UPDATE users SET role = ? WHERE id = ?", role, user.id);
    if (role !== user.role) auth.revokeAll(user.id);
    audit(req.user.public_id, "user.role", user.public_id, { from: user.role, role }, req.ip);
    res.json({ ok: true, role });
  } catch (err) {
    next(err);
  }
});

router.post("/users/:id/kyc", requireAuth, requireFinance, (req, res, next) => {
  try {
    const status = v.oneOf(req.body && req.body.status, ["none", "pending", "approved", "rejected"], "KYC status");
    const note = v.str(req.body && req.body.note, "Note", { required: false, max: 300 });
    const user = get("SELECT * FROM users WHERE public_id = ?", String(req.params.id));
    if (!user) throw errors.notFound("User not found.");
    run("UPDATE users SET kyc_status = ?, kyc_note = ? WHERE id = ?", status, note || null, user.id);
    run("UPDATE kyc_documents SET status = ? WHERE user_id = ?", status, user.id);
    audit(req.user.public_id, "user.kyc", user.public_id, { status, note }, req.ip);
    res.json({ ok: true, kycStatus: status });
  } catch (err) {
    next(err);
  }
});

/* ---------------- ledger ---------------- */

router.get("/ledger", requireAuth, requireFinance, (req, res) => {
  res.json({
    trialBalance: ledger.trialBalance(),
    imbalance: ledger.imbalance(),
    journals: all(
      `SELECT j.id, j.ref, j.kind, j.memo, j.created_by, j.created_at,
              COALESCE(SUM(p.amount), 0) AS total
         FROM journals j LEFT JOIN postings p ON p.journal_id = j.id
        GROUP BY j.id ORDER BY j.id DESC LIMIT 60`
    ),
  });
});

router.get("/ledger/journals/:id", requireAuth, requireFinance, (req, res, next) => {
  try {
    const journal = get("SELECT * FROM journals WHERE id = ?", Number(req.params.id));
    if (!journal) throw errors.notFound("Journal not found.");
    const postings = all(
      `SELECT p.amount, p.currency, a.code, a.kind, a.label
         FROM postings p JOIN accounts a ON a.id = p.account_id
        WHERE p.journal_id = ? ORDER BY p.id`,
      journal.id
    );
    res.json({ journal, postings });
  } catch (err) {
    next(err);
  }
});

/* ---------------- manual adjustments (maker-checker) ---------------- */

router.get("/adjustments", requireAuth, requireFinance, (req, res) => {
  res.json({
    adjustments: all(
      `SELECT a.*, u.public_id AS user_public_id, u.name AS user_name
         FROM adjustments a JOIN users u ON u.id = a.user_id
        ORDER BY a.id DESC LIMIT 100`
    ),
  });
});

router.post("/adjustments", requireAuth, requireFinance, (req, res, next) => {
  try {
    const body = req.body || {};
    const user = get("SELECT * FROM users WHERE public_id = ?", String(body.userId || ""));
    if (!user) throw errors.notFound("User not found.");
    const currency = v.oneOf(body.currency, ["INR", "USDT"], "Currency");
    const amount = v.int(body.amount, "Amount", { min: -100_000_000_000, max: 100_000_000_000 });
    if (amount === 0) throw errors.badRequest("Amount cannot be zero.");
    const reason = v.str(body.reason, "Reason", { min: 4, max: 300 });

    const r = run(
      `INSERT INTO adjustments (user_id, currency, amount, reason, status, requested_by, created_at)
       VALUES (?,?,?,?, 'pending', ?, ?)`,
      user.id,
      currency,
      amount,
      reason,
      req.user.public_id,
      Date.now()
    );
    audit(req.user.public_id, "adjustment.request", user.public_id, { currency, amount, reason }, req.ip);
    res.status(201).json({ adjustment: get("SELECT * FROM adjustments WHERE id = ?", r.lastId) });
  } catch (err) {
    next(err);
  }
});

router.post("/adjustments/:id/approve", requireAuth, requireFinance, (req, res, next) => {
  try {
    const adj = get("SELECT * FROM adjustments WHERE id = ?", Number(req.params.id));
    if (!adj) throw errors.notFound("Adjustment not found.");
    if (adj.status !== "pending") throw errors.conflict("This adjustment is already decided.");
    if (adj.requested_by === req.user.public_id) {
      throw errors.forbidden("A second approver is required (maker-checker).");
    }

    tx(() => {
      const amount = Number(adj.amount);
      const contra = adj.currency === "INR" ? "equity_inr" : "equity_usdt";
      ledger.post({
        ref: `adjustment:${adj.id}`,
        kind: "adjustment",
        memo: adj.reason,
        createdBy: req.user.public_id,
        entries: [
          { account: contra, amount },
          { account: ledger.userAccount(adj.user_id, adj.currency, "available"), amount: -amount },
        ],
      });
      run(
        "UPDATE adjustments SET status = 'approved', approved_by = ?, decided_at = ? WHERE id = ?",
        req.user.public_id,
        Date.now(),
        adj.id
      );
    });

    audit(req.user.public_id, "adjustment.approve", String(adj.id), { amount: adj.amount }, req.ip);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/adjustments/:id/reject", requireAuth, requireFinance, (req, res, next) => {
  try {
    const adj = get("SELECT * FROM adjustments WHERE id = ?", Number(req.params.id));
    if (!adj) throw errors.notFound("Adjustment not found.");
    if (adj.status !== "pending") throw errors.conflict("This adjustment is already decided.");
    run(
      "UPDATE adjustments SET status = 'rejected', approved_by = ?, decided_at = ? WHERE id = ?",
      req.user.public_id,
      Date.now(),
      adj.id
    );
    audit(req.user.public_id, "adjustment.reject", String(adj.id), null, req.ip);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ---------------- reconciliation & exports ---------------- */

const SIGN = { asset: 1, expense: 1, liability: -1, revenue: -1, equity: -1 };
const KIND_KEY = { asset: "assets", expense: "expense", liability: "liabilities", revenue: "revenue", equity: "equity" };

router.get("/reconciliation", requireAuth, requireFinance, (req, res) => {
  const rows = all(
    `SELECT a.kind, p.currency, COALESCE(SUM(p.amount), 0) AS signed
       FROM postings p JOIN accounts a ON a.id = p.account_id
      GROUP BY a.kind, p.currency`
  );
  const currencies = {};
  for (const r of rows) {
    const c = (currencies[r.currency] = currencies[r.currency] || {
      currency: r.currency,
      assets: 0,
      liabilities: 0,
      revenue: 0,
      expense: 0,
      equity: 0,
      signed: 0,
    });
    c[KIND_KEY[r.kind] || r.kind] = Number(r.signed) * (SIGN[r.kind] || 1);
    c.signed += Number(r.signed);
  }

  const customerFunds = all(
    `SELECT a.currency, a.code, COALESCE(SUM(p.amount), 0) AS signed
       FROM accounts a LEFT JOIN postings p ON p.account_id = a.id
      WHERE a.user_id IS NOT NULL
      GROUP BY a.id`
  ).reduce((acc, r) => {
    const c = (acc[r.currency] = acc[r.currency] || { currency: r.currency, available: 0, locked: 0 });
    const balance = -Number(r.signed);
    if (/:locked:/.test(r.code)) c.locked += balance;
    else c.available += balance;
    return acc;
  }, {});

  const payouts = get(
    "SELECT COUNT(*) AS count, COALESCE(SUM(net),0) AS amount FROM orders WHERE type='withdraw' AND status IN ('pending','processing')"
  );
  const collections = get(
    "SELECT COUNT(*) AS count, COALESCE(SUM(amount),0) AS amount FROM orders WHERE type = 'buy' AND status IN ('awaiting_payment','under_review','pending','processing')"
  );
  const fees = get(
    "SELECT COALESCE(SUM(fee),0) AS amount FROM orders WHERE status='completed' AND completed_at >= ?",
    Date.now() - 86_400_000
  );

  const accounts = all(
    `SELECT a.code, a.kind, a.currency, a.label, COALESCE(SUM(p.amount),0) AS signed
       FROM accounts a LEFT JOIN postings p ON p.account_id = a.id
      GROUP BY a.id ORDER BY a.currency, a.kind, a.code`
  ).map((a) => ({ ...a, balance: Number(a.signed) * (SIGN[a.kind] || 1) }));

  res.json({
    generatedAt: Date.now(),
    imbalance: ledger.imbalance(),
    currencies: Object.values(currencies),
    customerFunds: Object.values(customerFunds),
    pending: {
      payouts: { count: Number(payouts.count), amount: Number(payouts.amount) / 100 },
      collections: { count: Number(collections.count), amount: Number(collections.amount) / 100 },
    },
    fees24h: Number(fees.amount) / 100,
    accounts,
  });
});

function csvCell(value) {
  let s = value === null || value === undefined ? "" : String(value);
  // Neutralise spreadsheet formula injection (=, +, -, @ and control chars).
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  s = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function sendCsv(res, filename, header, rows) {
  const body = [header.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\r\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send("\uFEFF" + body);
}

const major = (value, currency) =>
  (Number(value) / (currency === "USDT" ? 1e6 : 100)).toFixed(currency === "USDT" ? 6 : 2);

router.get("/export/orders.csv", requireAuth, requireFinance, (req, res) => {
  const rows = orders.listAdmin({
    type: req.query.type ? String(req.query.type) : undefined,
    status: req.query.status ? String(req.query.status) : undefined,
    search: req.query.q ? String(req.query.q) : undefined,
    limit: 5000,
  });
  sendCsv(
    res,
    "xpay-orders.csv",
    ["order", "created_at", "type", "status", "user", "phone", "amount", "currency", "credit", "fee", "net", "rate", "method", "utr", "payout_ref", "completed_at"],
    rows.map((o) => [
      o.public_id,
      new Date(Number(o.created_at)).toISOString(),
      o.type,
      o.status,
      o.user_name,
      o.user_phone,
      major(o.amount, o.currency),
      o.currency,
      major(o.credit, o.currency),
      major(o.fee, o.currency),
      major(o.net, o.currency),
      major(o.rate, "INR"),
      o.method,
      o.utr,
      o.payout_ref,
      o.completed_at ? new Date(Number(o.completed_at)).toISOString() : "",
    ])
  );
});

router.get("/export/users.csv", requireAuth, requireFinance, (req, res) => {
  const rows = users.listAdmin({
    search: req.query.q ? String(req.query.q) : undefined,
    role: req.query.role ? String(req.query.role) : undefined,
    status: req.query.status ? String(req.query.status) : undefined,
    kyc: req.query.kyc ? String(req.query.kyc) : undefined,
    limit: 5000,
  });
  sendCsv(
    res,
    "xpay-users.csv",
    ["user_id", "name", "phone", "role", "status", "kyc", "rp", "usdt", "locked_rp", "invite_code", "joined", "last_login"],
    rows.map((u) => [
      u.public_id,
      u.name,
      u.phone,
      u.role,
      u.status,
      u.kyc_status,
      (ledger.balance(u.id, "INR") / 100).toFixed(2),
      (ledger.balance(u.id, "USDT") / 1e6).toFixed(6),
      (ledger.balance(u.id, "INR", "locked") / 100).toFixed(2),
      u.invite_code,
      new Date(Number(u.created_at)).toISOString(),
      u.last_login_at ? new Date(Number(u.last_login_at)).toISOString() : "",
    ])
  );
});

/* ---------------- settings ---------------- */

router.get("/settings", requireAuth, requireAdmin, (req, res) => {
  res.json({ settings: settings.load(), defaults: settings.DEFAULTS });
});

router.patch("/settings", requireAuth, requireSuper, (req, res, next) => {
  try {
    const patch = req.body || {};
    const clean = {};
    for (const [key, value] of Object.entries(patch)) {
      if (!(key in settings.DEFAULTS)) continue;
      const expected = typeof settings.DEFAULTS[key];
      if (expected === "number" && !Number.isFinite(Number(value))) {
        throw errors.badRequest(`${key} must be a number.`);
      }
      if (key === "upi_id") {
        clean[key] = v.upi(value);
        continue;
      }
      if (key === "upi_name") {
        clean[key] = v.str(value, "Payee name", { min: 2, max: 60 });
        continue;
      }
      if (key === "buy_qr") {
        const qr = String(value || "");
        if (qr && !/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(qr)) {
          throw errors.badRequest("Buy QR must be a PNG, JPG or WebP image.");
        }
        if (qr.length > 1_500_000) throw errors.badRequest("Buy QR image is too large.");
        clean[key] = qr;
        continue;
      }
      if (key === "auto_approve_password_resets") {
        if (typeof value !== "boolean") throw errors.badRequest("auto_approve_password_resets must be true or false.");
        clean[key] = value;
        continue;
      }
      clean[key] = expected === "number" ? Math.round(Number(value)) : value;
    }
    if (!Object.keys(clean).length) throw errors.badRequest("No valid settings supplied.");
    settings.setMany(clean);
    if (clean.auto_approve_password_resets === true) {
      for (const request of auth.approvePendingPasswordResets("auto:setting")) {
        const user = get("SELECT public_id FROM users WHERE id = ?", request.user_id);
        audit(
          req.user.public_id,
          "user.password_reset_approved",
          user ? user.public_id : null,
          { request: request.id, via: "auto_setting" },
          req.ip
        );
      }
    }
    audit(req.user.public_id, "settings.update", "platform", clean, req.ip);
    res.json({ settings: settings.load() });
  } catch (err) {
    next(err);
  }
});

/* ---------------- audit & support ---------------- */

router.get("/audit", requireAuth, requireAdmin, (req, res) => {
  const limit = Math.min(500, Number(req.query.limit) || 100);
  res.json({ entries: all("SELECT * FROM audit_log ORDER BY id DESC LIMIT ?", limit) });
});

router.get("/support/tickets", requireAuth, requireAdmin, (req, res) => {
  res.json({
    tickets: all(
      `SELECT t.*, u.public_id AS user_public_id, u.name AS user_name, u.phone AS user_phone,
              (SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id = t.id) AS messages
         FROM support_tickets t JOIN users u ON u.id = t.user_id
        ORDER BY t.updated_at DESC LIMIT 100`
    ),
  });
});

router.get("/support/tickets/:id", requireAuth, requireAdmin, (req, res, next) => {
  try {
    const ticket = get("SELECT * FROM support_tickets WHERE id = ?", Number(req.params.id));
    if (!ticket) throw errors.notFound("Ticket not found.");
    res.json({
      ticket,
      messages: all("SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY id", ticket.id),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/support/tickets/:id/reply", requireAuth, requireAdmin, (req, res, next) => {
  try {
    const ticket = get("SELECT * FROM support_tickets WHERE id = ?", Number(req.params.id));
    if (!ticket) throw errors.notFound("Ticket not found.");
    const body = v.str(req.body && req.body.body, "Reply", { min: 1, max: 2000 });
    run(
      "INSERT INTO support_messages (ticket_id, sender, body, created_at) VALUES (?,?,?,?)",
      ticket.id,
      "agent",
      body,
      Date.now()
    );
    run("UPDATE support_tickets SET status = 'pending', updated_at = ? WHERE id = ?", Date.now(), ticket.id);
    audit(req.user.public_id, "support.reply", String(ticket.id), null, req.ip);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/support/tickets/:id/close", requireAuth, requireAdmin, (req, res, next) => {
  try {
    run("UPDATE support_tickets SET status = 'closed', updated_at = ? WHERE id = ?", Date.now(), Number(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ---------------- health ---------------- */

router.get("/health", requireAuth, requireFinance, (req, res) => {
  res.json({
    ok: ledger.imbalance() === 0,
    imbalance: ledger.imbalance(),
    accounts: ledger.trialBalance().length,
    uptime: Math.round(process.uptime()),
  });
});

module.exports = router;
