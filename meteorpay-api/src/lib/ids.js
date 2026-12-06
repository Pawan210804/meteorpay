"use strict";
const crypto = require("node:crypto");

/** MP + 8 digits, e.g. MP84930175 (same shape as the app's user ids). */
function publicId() {
  return "MP" + String(crypto.randomInt(10_000_000, 99_999_999));
}

/** Order ids look like MP24073101 in the original UI. */
function orderId() {
  const y = new Date().getFullYear().toString().slice(-2);
  const seq = String(crypto.randomInt(0, 10_000_000)).padStart(7, "0");
  return `MP${y}${seq}`;
}

function sessionId() {
  return "ses_" + crypto.randomBytes(18).toString("base64url");
}

function inviteCode(name) {
  const base = String(name || "MP")
    .replace(/[^a-zA-Z]/g, "")
    .toUpperCase()
    .slice(0, 6);
  return (base || "METEOR") + String(crypto.randomInt(10, 99));
}

module.exports = { publicId, orderId, sessionId, inviteCode };
