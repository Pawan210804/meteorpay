"use strict";
const { run, get, tx } = require("../db");
const { hashPassword, verifyPassword, burnPasswordCheck, signToken } = require("../lib/crypto");
const { errors } = require("../lib/errors");
const { publicId, sessionId, inviteCode } = require("../lib/ids");
const config = require("../config");
const ledger = require("./ledger");
const notifications = require("./notifications");
const users = require("./users");
const settings = require("./settings");
const loginGuard = require("./loginGuard");

function issueSession(user, req, ttlMs = config.accessTtlMs, scope = "app") {
  const sid = sessionId();
  const now = Date.now();
  run(
    "INSERT INTO sessions (id, user_id, device, ip, created_at, expires_at) VALUES (?,?,?,?,?,?)",
    sid,
    user.id,
    String(req.headers["user-agent"] || "unknown").slice(0, 200),
    req.ip || null,
    now,
    now + ttlMs
  );
  const token = signToken({ sub: Number(user.id), sid, role: user.role, scope }, ttlMs);
  return { token, sid, expiresAt: now + ttlMs };
}

function uniqueInviteCode(name) {
  for (let i = 0; i < 12; i++) {
    const code = inviteCode(name);
    if (!get("SELECT id FROM users WHERE invite_code = ?", code)) return code;
  }
  return "MP" + String(Date.now()).slice(-8);
}

function register({ name, phone, email, password, invite }, req) {
  return tx(() => {
    const cleanPhone = String(phone);
    if (get("SELECT id FROM users WHERE phone = ?", cleanPhone)) {
      throw errors.conflict("An account with this mobile number already exists. Please sign in.");
    }

    let referrer = null;
    if (invite) {
      referrer = users.findByInviteCode(invite);
      if (!referrer) throw errors.badRequest("That invite code is not valid.");
      if (referrer.phone === cleanPhone) throw errors.badRequest("You cannot use your own invite code.");
    }

    const now = Date.now();
    const created = run(
      `INSERT INTO users (public_id, phone, email, name, password_hash, role, status, vip, invite_code, referred_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      publicId(),
      cleanPhone,
      String(email || "").trim().toLowerCase(),
      String(name),
      hashPassword(String(password)),
      "user",
      "active",
      1,
      uniqueInviteCode(name),
      referrer ? referrer.id : null,
      now
    );

    const userId = created.lastId;
    run("INSERT INTO user_settings (user_id) VALUES (?)", userId);

    const s = settings.load();
    const bonus = Number(s.signup_bonus || 0);
    if (bonus > 0) {
      ledger.creditUser(userId, "INR", bonus, {
        contra: "reward_expense",
        ref: `signup:${userId}`,
        kind: "signup_bonus",
        memo: "Signup bonus",
      });
      run(
        `INSERT INTO orders (public_id, user_id, type, status, amount, currency, credit, fee, net, rate, method, meta, created_at, updated_at, completed_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        "MP" + String(now).slice(-8),
        userId,
        "buy",
        "completed",
        bonus,
        "INR",
        bonus,
        0,
        0,
        0,
        "Bonus",
        JSON.stringify({ method: "Bonus", ref: "Signup bonus", bonus: bonus / 100, reward: true }),
        now,
        now,
        now
      );
      notifications.push(userId, "Welcome to MeteorPay 🎉", `Your ₹${bonus / 100} welcome bonus has been added to your RP balance.`, "gift");
    }

    const user = get("SELECT * FROM users WHERE id = ?", userId);
    const session = issueSession(user, req);
    return { user, session, referrer: referrer ? referrer.id : null };
  });
}

function login({ phone, password }, req) {
  loginGuard.ensureAllowed(phone, req.ip);
  const user = users.findByPhone(phone);
  if (!user) {
    burnPasswordCheck(password);
    loginGuard.recordFailure(phone, req.ip);
    throw errors.unauthorized("Incorrect mobile number or password.");
  }
  if (!verifyPassword(String(password), user.password_hash)) {
    loginGuard.recordFailure(phone, req.ip);
    throw errors.unauthorized("Incorrect mobile number or password.");
  }
  if (user.status !== "active") {
    throw errors.forbidden("Your account is on hold. Please contact support.");
  }
  loginGuard.recordSuccess(phone, req.ip);
  run("UPDATE users SET last_login_at = ? WHERE id = ?", Date.now(), user.id);
  const session = issueSession(user, req);
  return { user, session };
}

function adminLogin({ phone, password }, req) {
  loginGuard.ensureAllowed(phone, req.ip);
  const user = users.findByPhone(phone);
  if (!user) {
    burnPasswordCheck(password);
    loginGuard.recordFailure(phone, req.ip);
    throw errors.unauthorized("Incorrect credentials.");
  }
  if (!verifyPassword(String(password), user.password_hash)) {
    loginGuard.recordFailure(phone, req.ip);
    throw errors.unauthorized("Incorrect credentials.");
  }
  if (!["admin", "finance", "support"].includes(user.role)) {
    throw errors.forbidden("This account does not have back-office access.");
  }
  if (user.status !== "active") throw errors.forbidden("Account is on hold. Contact an administrator.");
  loginGuard.recordSuccess(phone, req.ip);
  run("UPDATE users SET last_login_at = ? WHERE id = ?", Date.now(), user.id);
  const session = issueSession(user, req, config.adminTtlMs, "admin");
  return { user, session };
}

function logout(sid) {
  if (!sid) return;
  run("UPDATE sessions SET revoked_at = ? WHERE id = ?", Date.now(), sid);
}

function revokeAll(userId) {
  run("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", Date.now(), userId);
}

function revokeOthers(userId, keepSid) {
  run(
    "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id != ?",
    Date.now(),
    userId,
    String(keepSid || "")
  );
}

/* The customer picks a new password. If the supplied email matches the one on
 * the account, the reset is approved automatically; otherwise it waits for an
 * admin to verify the customer. Unknown numbers and wrong emails get the same
 * pending answer. Only the hash is stored, never the plain password. */
function requestPasswordReset({ phone, email, password }) {
  const passwordHash = hashPassword(String(password));
  const user = users.findByPhone(phone);
  if (!user || user.status !== "active") return { approved: false };

  const registered = String(user.email || "").trim().toLowerCase();
  const supplied = String(email || "").trim().toLowerCase();
  if (registered && supplied === registered) {
    tx(() => {
      run("UPDATE users SET password_hash = ? WHERE id = ?", passwordHash, user.id);
      // Old pending requests must not be able to overwrite the new password later.
      run("DELETE FROM password_resets WHERE user_id = ? AND status = 'pending'", user.id);
      const now = Date.now();
      run(
        `INSERT INTO password_resets (user_id, password_hash, status, created_at, decided_at, decided_by)
         VALUES (?,?,?,?,?,?)`,
        user.id,
        passwordHash,
        "approved",
        now,
        now,
        "auto:email"
      );
      revokeAll(user.id);
    });
    notifications.push(
      user.id,
      "Password changed",
      "Your password was reset using your registered email. If this wasn't you, contact support immediately.",
      "security"
    );
    return { approved: true, userId: user.public_id };
  }

  tx(() => {
    run("DELETE FROM password_resets WHERE user_id = ? AND status = 'pending'", user.id);
    run(
      "INSERT INTO password_resets (user_id, password_hash, status, created_at) VALUES (?,?,?,?)",
      user.id,
      passwordHash,
      "pending",
      Date.now()
    );
  });
  return { approved: false };
}

module.exports = { register, login, adminLogin, logout, revokeAll, revokeOthers, issueSession, requestPasswordReset };
