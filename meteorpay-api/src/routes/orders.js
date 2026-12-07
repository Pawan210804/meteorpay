"use strict";
const express = require("express");
const { get, run } = require("../db");
const { errors } = require("../lib/errors");
const orders = require("../services/orders");
const snapshot = require("../services/snapshot");
const { requireAuth } = require("../middleware/auth");
const settings = require("../services/settings");

const router = express.Router();
router.use(requireAuth);

/* ---------------- idempotency ---------------- */

function idempotent(handler) {
  return (req, res, next) => {
    const key = req.headers["idempotency-key"];
    if (!key) return handler(req, res, next);
    const scoped = `${req.user.id}:${key}`;
    const hit = get("SELECT response FROM idempotency WHERE key = ?", scoped);
    if (hit) {
      try {
        return res.status(200).json(JSON.parse(hit.response));
      } catch {
        /* fall through and re-run */
      }
    }
    const json = res.json.bind(res);
    res.json = (body) => {
      try {
        run(
          "INSERT OR REPLACE INTO idempotency (key, user_id, response, created_at) VALUES (?,?,?,?)",
          scoped,
          req.user.id,
          JSON.stringify(body),
          Date.now()
        );
      } catch {
        /* non-fatal */
      }
      return json(body);
    };
    return handler(req, res, next);
  };
}

function respond(res, order, status = 201) {
  res.status(status).json({ order: orders.serialize(order), state: snapshot.build(res.req.user) });
}

/* ---------------- create ---------------- */

router.post("/buy", idempotent((req, res, next) => {
  try {
    const body = req.body || {};
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw errors.badRequest("Enter a valid amount.");
    const order = orders.createBuy(req.user, {
      amountRupees: amount,
      method: body.method === "bank" ? "bank" : "upi",
      utr: body.utr,
      note: body.note,
    });
    respond(res, order);
  } catch (err) {
    next(err);
  }
}));

router.post("/offline", idempotent((req, res, next) => {
  try {
    const body = req.body || {};
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw errors.badRequest("Enter a valid amount.");
    const order = orders.createBuy(req.user, {
      amountRupees: amount,
      method: "store",
      utr: body.utr,
      note: body.note,
      store: true,
    });
    respond(res, order);
  } catch (err) {
    next(err);
  }
}));

router.post("/sell", idempotent((req, res, next) => {
  try {
    const body = req.body || {};
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw errors.badRequest("Enter a valid amount.");
    const order = orders.createSell(req.user, {
      amountRupees: amount,
      cardId: body.cardId ? Number(body.cardId) : null,
    });
    respond(res, order);
  } catch (err) {
    next(err);
  }
}));

router.post("/recharge", idempotent((req, res, next) => {
  try {
    const body = req.body || {};
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw errors.badRequest("Enter a valid amount.");
    const order = orders.createRecharge(req.user, {
      amountUsdt: amount,
      network: body.network,
      txHash: body.txHash,
    });
    respond(res, order);
  } catch (err) {
    next(err);
  }
}));

router.post("/withdraw", idempotent((req, res, next) => {
  try {
    const body = req.body || {};
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw errors.badRequest("Enter a valid amount.");
    const order = orders.createWithdraw(req.user, {
      amountRupees: amount,
      method: body.method,
      cardId: body.cardId ? Number(body.cardId) : null,
      address: body.address,
    });
    respond(res, order);
  } catch (err) {
    next(err);
  }
}));

/* ---------------- read ---------------- */

router.get("/", (req, res) => {
  const rows = orders.listForUser(req.user.id, {
    type: req.query.type ? String(req.query.type) : undefined,
    status: req.query.status ? String(req.query.status) : undefined,
    limit: Number(req.query.limit) || 50,
  });
  res.json({ orders: rows.map(orders.serialize) });
});

router.get("/:id", (req, res, next) => {
  try {
    const row = orders.getByPublicId(req.params.id);
    if (!row || Number(row.user_id) !== Number(req.user.id)) throw errors.notFound("Order not found.");
    res.json({ order: orders.serialize(row), rawStatus: row.status });
  } catch (err) {
    next(err);
  }
});

/**
 * "Check status" button. Payment orders are never approved here: every
 * deposit must be reviewed and approved by an authorised admin/finance user.
 */
router.post("/:id/check", (req, res, next) => {
  try {
    const row = orders.getByPublicId(req.params.id);
    if (!row || Number(row.user_id) !== Number(req.user.id)) throw errors.notFound("Order not found.");

    const s = settings.load();
    const pending = ["awaiting_payment", "under_review", "pending", "processing"].includes(row.status);
    const age = Date.now() - Number(row.created_at);
    if (row.type !== "buy" && pending && Number(s.auto_settle_seconds) > 0 && age >= Number(s.auto_settle_seconds) * 1000) {
      orders.approve(row.id, "auto-settle");
    }
    const fresh = orders.getByPublicId(req.params.id);
    res.json({ order: orders.serialize(fresh), rawStatus: fresh.status, state: snapshot.build(req.user) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
