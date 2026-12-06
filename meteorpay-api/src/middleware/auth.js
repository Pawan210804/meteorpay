"use strict";
const { verifyToken } = require("../lib/crypto");
const { errors } = require("../lib/errors");
const { get } = require("../db");

function bearer(req) {
  const h = req.headers.authorization || "";
  if (h.startsWith("Bearer ")) return h.slice(7).trim();
  if (req.headers["x-access-token"]) return String(req.headers["x-access-token"]);
  return null;
}

function loadSessionUser(req) {
  const token = bearer(req);
  if (!token) return null;
  const payload = verifyToken(token);
  if (!payload) return null;

  if (payload.sid) {
    const session = get("SELECT * FROM sessions WHERE id = ?", payload.sid);
    if (!session || session.revoked_at || Number(session.expires_at) < Date.now()) return null;
    if (Number(session.user_id) !== Number(payload.sub)) return null;
  }

  const user = get("SELECT * FROM users WHERE id = ?", Number(payload.sub));
  if (!user || user.status !== "active") return null;
  // Remember which kind of session signed this token. Back-office routes use it
  // so a customer-app token can never be replayed against /api/admin.
  user.authScope = payload.scope || "app";
  return user;
}

function requireAuth(req, res, next) {
  const user = loadSessionUser(req);
  if (!user) return next(errors.unauthorized());
  req.user = user;
  next();
}

function optionalAuth(req, res, next) {
  req.user = loadSessionUser(req) || null;
  next();
}

function requireRole(...roles) {
  return function roleGuard(req, res, next) {
    const user = req.user || loadSessionUser(req);
    if (!user) return next(errors.unauthorized());
    if (!roles.includes(user.role)) return next(errors.forbidden("Admin access required."));
    req.user = user;
    next();
  };
}

function requireScope(scope) {
  return function scopeGuard(req, res, next) {
    const user = req.user || loadSessionUser(req);
    if (!user) return next(errors.unauthorized());
    if (user.authScope !== scope) {
      return next(errors.forbidden("This session is not valid for this area."));
    }
    req.user = user;
    next();
  };
}

module.exports = {
  requireAuth,
  optionalAuth,
  requireRole,
  requireScope,
  bearer,
  loadSessionUser,
};
