"use strict";
const { run } = require("../db");

/** Append-only audit trail. Never throws — auditing must not break a request. */
function audit(actor, action, target, detail, ip) {
  try {
    run(
      `INSERT INTO audit_log (actor, action, target, detail, ip, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      actor == null ? "system" : String(actor),
      String(action),
      target == null ? null : String(target),
      detail == null ? null : typeof detail === "string" ? detail : JSON.stringify(detail),
      ip || null,
      Date.now()
    );
  } catch (e) {
    console.warn("audit failed", e.message);
  }
}

module.exports = { audit };
