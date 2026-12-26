"use strict";
const express = require("express");
const v = require("../lib/validate");
const { audit } = require("../lib/audit");
const auth = require("../services/auth");
const users = require("../services/users");
const snapshot = require("../services/snapshot");
const { requireAuth } = require("../middleware/auth");
const { rateLimit } = require("../middleware/rateLimit");

const router = express.Router();

const authLimiter = rateLimit({ windowMs: 10 * 60_000, max: 30 });

router.post("/register", authLimiter, (req, res, next) => {
  try {
    const body = req.body || {};
    const name = v.str(body.name, "Full name", { min: 2, max: 60 });
    const phone = v.phone(body.phone);
    const email = v.email(body.email, { required: true });
    const password = v.newPassword(body.password);
    const invite = v.str(body.invite, "Invite code", { required: false, max: 20 }).toUpperCase();

    const { user, session } = auth.register({ name, phone, email, password, invite }, req);
    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      state: snapshot.build(user),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/login", authLimiter, (req, res, next) => {
  try {
    const body = req.body || {};
    const phone = v.phone(body.phone);
    const password = v.password(body.password);
    const { user, session } = auth.login({ phone, password }, req);
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      state: snapshot.build(user),
    });
  } catch (err) {
    next(err);
  }
});

// Forgot password: with auto-approve ON the reset applies immediately; with it
// OFF the request waits in the back office for admin approval or rejection.
router.post("/forgot", authLimiter, (req, res, next) => {
  try {
    const body = req.body || {};
    const phone = v.phone(body.phone);
    v.email(body.email, { required: true });
    const password = v.newPassword(body.password);
    const result = auth.requestPasswordReset({ phone, password });
    if (result.approved) {
      audit("system", "user.password_reset_auto", result.userId, { via: result.via || "setting" }, req.ip);
    }
    res.json({ ok: true, approved: result.approved });
  } catch (err) {
    next(err);
  }
});

router.post("/logout", requireAuth, (req, res) => {
  const token = (req.headers.authorization || "").replace("Bearer ", "");
  const { verifyToken } = require("../lib/crypto");
  const payload = verifyToken(token);
  auth.logout(payload && payload.sid);
  res.json({ ok: true });
});

router.get("/session", requireAuth, (req, res) => {
  res.json({ user: users.publicUser(req.user), state: snapshot.build(req.user) });
});

module.exports = router;
