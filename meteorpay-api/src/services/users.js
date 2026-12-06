"use strict";
const { run, get, all } = require("../db");
const { hashPassword, verifyPassword } = require("../lib/crypto");
const { errors } = require("../lib/errors");

function findById(id) {
  return get("SELECT * FROM users WHERE id = ?", Number(id));
}

function findByPhone(phone) {
  return get("SELECT * FROM users WHERE phone = ?", String(phone));
}

function findByInviteCode(code) {
  return get("SELECT * FROM users WHERE invite_code = ?", String(code || "").toUpperCase());
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.public_id,
    name: user.name,
    phone: user.phone,
    email: user.email || "",
    vip: Number(user.vip),
    role: user.role,
    status: user.status,
    inviteCode: user.invite_code,
    kycStatus: user.kyc_status,
    joined: new Date(Number(user.created_at)).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }),
    createdAt: Number(user.created_at),
  };
}

const DEFAULT_SETTINGS = {
  notifications: 1,
  promo: 1,
  hide_balance: 0,
  biometric: 0,
  language: "English",
};

function getSettings(userId) {
  let row = get("SELECT * FROM user_settings WHERE user_id = ?", userId);
  if (!row) {
    run("INSERT INTO user_settings (user_id) VALUES (?)", userId);
    row = get("SELECT * FROM user_settings WHERE user_id = ?", userId);
  }
  return {
    notifications: !!row.notifications,
    promo: !!row.promo,
    hideBalance: !!row.hide_balance,
    biometric: !!row.biometric,
    language: row.language,
  };
}

function updateSettings(userId, patch = {}) {
  const current = getSettings(userId);
  const next = {
    notifications: patch.notifications === undefined ? current.notifications : !!patch.notifications,
    promo: patch.promo === undefined ? current.promo : !!patch.promo,
    hideBalance: patch.hideBalance === undefined ? current.hideBalance : !!patch.hideBalance,
    biometric: patch.biometric === undefined ? current.biometric : !!patch.biometric,
    language: typeof patch.language === "string" && patch.language ? patch.language : current.language,
  };
  run(
    `UPDATE user_settings SET notifications = ?, promo = ?, hide_balance = ?, biometric = ?, language = ?
      WHERE user_id = ?`,
    next.notifications ? 1 : 0,
    next.promo ? 1 : 0,
    next.hideBalance ? 1 : 0,
    next.biometric ? 1 : 0,
    next.language,
    userId
  );
  return next;
}

function updateProfile(userId, { name, email }) {
  const user = findById(userId);
  if (!user) throw errors.notFound("User not found.");
  const nextName = String(name || user.name).replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (nextName.length < 2) throw errors.badRequest("Enter a valid name.");
  if (nextName.length > 60) throw errors.badRequest("Name must be at most 60 characters.");
  const nextEmail = email === undefined ? user.email : String(email || "").trim();
  if (nextEmail && (nextEmail.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(nextEmail))) {
    throw errors.badRequest("Enter a valid email address.");
  }
  run("UPDATE users SET name = ?, email = ? WHERE id = ?", nextName, nextEmail || null, userId);
  return findById(userId);
}

function changePassword(userId, { current, next }) {
  const user = findById(userId);
  if (!user) throw errors.notFound("User not found.");
  if (!verifyPassword(String(current || ""), user.password_hash)) {
    throw errors.badRequest("Your current password is incorrect.");
  }
  if (String(next || "").length < 8) {
    throw errors.badRequest("New password must be at least 8 characters.");
  }
  run("UPDATE users SET password_hash = ? WHERE id = ?", hashPassword(String(next)), userId);
}

const KYC_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "application/pdf",
]);
const KYC_MAX_BYTES = 500_000;

function submitKyc(userId, docs) {
  if (!Array.isArray(docs) || !docs.length) throw errors.badRequest("Upload at least one document.");
  if (docs.length > 5) throw errors.badRequest("Upload at most 5 documents.");
  const clean = docs.map((doc) => {
    const dataUrl = String((doc && doc.dataUrl) || "");
    const match = /^data:([a-z0-9.+/-]+);base64,/i.exec(dataUrl);
    if (!match || !KYC_MIME.has(match[1].toLowerCase())) {
      throw errors.badRequest("Documents must be PNG, JPEG, WebP or PDF files.");
    }
    if (dataUrl.length > KYC_MAX_BYTES) {
      throw errors.badRequest("Each document must be under 375 KB.");
    }
    return {
      kind: String((doc && doc.kind) || "document").slice(0, 30),
      fileName: String((doc && doc.fileName) || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").slice(0, 200),
      dataUrl,
    };
  });
  run("UPDATE users SET kyc_status = 'pending', kyc_note = NULL WHERE id = ?", userId);
  for (const doc of clean) {
    run(
      "INSERT INTO kyc_documents (user_id, kind, file_name, data_url, status, created_at) VALUES (?,?,?,?,?,?)",
      userId,
      doc.kind,
      doc.fileName,
      doc.dataUrl,
      "pending",
      Date.now()
    );
  }
  return get("SELECT kyc_status FROM users WHERE id = ?", userId);
}

function adminFilters({ search, role, status, kyc } = {}) {
  let where = " WHERE 1=1";
  const params = [];
  if (role) {
    where += " AND role = ?";
    params.push(role);
  }
  if (status) {
    where += " AND status = ?";
    params.push(status);
  }
  if (kyc) {
    where += " AND kyc_status = ?";
    params.push(kyc);
  }
  if (search) {
    where += " AND (phone LIKE ? OR name LIKE ? OR public_id LIKE ? OR invite_code LIKE ?)";
    const q = `%${search}%`;
    params.push(q, q, q, q);
  }
  return { where, params };
}

function listAdmin({ search, role, status, kyc, sort = "newest", limit = 50, offset = 0 } = {}) {
  const { where, params } = adminFilters({ search, role, status, kyc });
  const order =
    sort === "oldest" ? "created_at ASC" : sort === "name" ? "name COLLATE NOCASE ASC" : "created_at DESC";
  const take = Math.min(Math.max(Number(limit) || 50, 1), 500);
  const skip = Math.max(Number(offset) || 0, 0);
  return all(`SELECT * FROM users${where} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, take, skip);
}

function countAdmin(filters = {}) {
  const { where, params } = adminFilters(filters);
  return Number(get(`SELECT COUNT(*) AS c FROM users${where}`, ...params).c);
}

/** Per-user overrides stored as JSON. Unknown keys are ignored by callers. */
function userLimits(user) {
  try {
    return JSON.parse((user && user.limits) || "{}") || {};
  } catch {
    return {};
  }
}

module.exports = {
  findById,
  findByPhone,
  findByInviteCode,
  publicUser,
  getSettings,
  updateSettings,
  updateProfile,
  changePassword,
  submitKyc,
  listAdmin,
  countAdmin,
  userLimits,
};
