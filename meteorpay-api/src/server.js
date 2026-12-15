"use strict";
const config = require("./config");
const { migrate, all } = require("./db");
const { createApp } = require("./app");
const settings = require("./services/settings");
const orders = require("./services/orders");
const { bootstrap } = require("./bootstrap");

const app = createApp();

/* ---------------- background settlement ----------------
 * Buy/deposit orders are intentionally excluded: only an authorised admin or
 * finance user may approve a submitted payment. Existing non-payment flows
 * retain their configured settlement behaviour.
 */
let settleTimer = null;
function startWorker() {
  if (settleTimer) return;
  settleTimer = setInterval(() => {
    try {
      const seconds = Number(settings.one("auto_settle_seconds") || 0);
      if (seconds <= 0) return;
      const cutoff = Date.now() - seconds * 1000;
      // Only the retired sell flow may auto-settle. Buy, recharge and withdraw
      // always wait for an authorised admin/finance approval.
      const rows = all(`SELECT id FROM orders WHERE status IN ('awaiting_payment','under_review','pending','processing') AND type = 'sell' AND hold = 0 AND created_at <= ? ORDER BY created_at LIMIT 20`, cutoff);
      for (const row of rows) {
        try { orders.approve(row.id, "auto-settle"); } catch (err) { console.warn("[worker] could not settle order", row.id, err.message); }
      }
    } catch (err) { console.warn("[worker]", err.message); }
  }, 2000);
  settleTimer.unref?.();
}

/* ---------------- boot ---------------- */
migrate();
if (config.bootstrapOnBoot) {
  try {
    const result = bootstrap();
    if (result.users === 0) {
      console.log("[init] database ready - no accounts yet; create an admin with: npm run admin:create");
    } else {
      console.log(`[init] database ready (${result.users} users)`);
    }
  } catch (err) {
    console.warn("[init] skipped:", err.message);
  }
}
startWorker();

const server = app.listen(config.port, config.host, () => {
  console.log(`\n  X Pay API      →  http://${config.host}:${config.port}`);
  console.log(`  Admin panel    →  http://${config.host}:${config.port}/admin`);
  console.log(`  Mobile app     →  http://${config.host}:${config.port}/`);
  console.log(`  Auto-settle    →  ${settings.one("auto_settle_seconds")}s\n`);
});

function shutdown() {
  console.log("\nShutting down…");
  if (settleTimer) clearInterval(settleTimer);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

module.exports = app;
module.exports.server = server;
module.exports.app = app;
