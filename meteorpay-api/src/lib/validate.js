"use strict";
const { errors } = require("./errors");

function str(value, field, { min = 1, max = 500, required = true, trim = true } = {}) {
  let v = value === undefined || value === null ? "" : String(value);
  if (trim) v = v.trim();
  if (!v) {
    if (required) throw errors.badRequest(`${field} is required.`);
    return "";
  }
  if (v.length < min) throw errors.badRequest(`${field} must be at least ${min} characters.`);
  if (v.length > max) throw errors.badRequest(`${field} must be at most ${max} characters.`);
  // Reject NUL and invisible control characters; keep normal newlines/tabs.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)) {
    throw errors.badRequest(`${field} contains invalid characters.`);
  }
  return v;
}

function phone(value) {
  let v = String(value || "").replace(/[\s()-]/g, "");
  if (v.startsWith("+")) v = v.slice(1);
  // Strip a country code or trunk prefix only when the number is longer than the
  // 10-digit national number, so 9123456789 is not mistaken for a "91" prefix.
  if (v.length === 12 && v.startsWith("91")) v = v.slice(2);
  else if (v.length === 11 && v.startsWith("0")) v = v.slice(1);
  if (!/^[6-9]\d{9}$/.test(v)) {
    throw errors.badRequest("Enter a valid 10-digit Indian mobile number.");
  }
  return v;
}

const WEAK_PASSWORDS = new Set([
  "password", "password1", "password123", "12345678", "123456789", "1234567890",
  "qwerty123", "qwertyui", "iloveyou", "admin123", "letmein1", "welcome1",
  "abc12345", "11111111", "00000000", "meteor123", "changeme", "adminadmin",
]);

function password(value, { min = 1 } = {}) {
  const v = String(value || "");
  if (v.length < min) throw errors.badRequest(`Password must be at least ${min} characters.`);
  if (v.length > 128) throw errors.badRequest("Password is too long.");
  if (/[\u0000-\u001f\u007f]/.test(v)) throw errors.badRequest("Password contains invalid characters.");
  return v;
}

/** Policy for passwords that are being chosen now (register, staff create, reset). */
function newPassword(value) {
  const v = password(value, { min: 8 });
  if (WEAK_PASSWORDS.has(v.toLowerCase())) {
    throw errors.badRequest("That password is too common. Choose something less predictable.");
  }
  if (/^(.)\1+$/.test(v)) {
    throw errors.badRequest("That password is too easy to guess. Choose something less predictable.");
  }
  return v;
}

function int(value, field, { min = -Infinity, max = Infinity } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    throw errors.badRequest(`${field} must be a whole number.`);
  }
  if (n < min) throw errors.badRequest(`${field} must be at least ${min}.`);
  if (n > max) throw errors.badRequest(`${field} must be at most ${max}.`);
  return n;
}

function oneOf(value, allowed, field) {
  const v = String(value || "");
  if (!allowed.includes(v)) {
    throw errors.badRequest(`${field} must be one of: ${allowed.join(", ")}.`);
  }
  return v;
}

function bool(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "boolean") return value;
  return value === "1" || value === "true" || value === 1;
}

function utr(value) {
  const v = String(value || "").replace(/\s/g, "");
  if (!/^[A-Za-z0-9]{8,22}$/.test(v)) {
    throw errors.badRequest("Enter a valid UTR / reference number (8–22 letters or digits).");
  }
  return v;
}

function upi(value) {
  const v = String(value || "").trim();
  if (!/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(v)) throw errors.badRequest("Enter a valid UPI ID.");
  return v;
}

function email(value, { required = false } = {}) {
  const v = String(value || "").trim();
  if (!v) {
    if (required) throw errors.badRequest("Email is required.");
    return "";
  }
  if (v.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) {
    throw errors.badRequest("Enter a valid email address.");
  }
  return v;
}

module.exports = { str, phone, password, newPassword, email, int, oneOf, bool, utr, upi };
