"use strict";
const path = require("node:path");
const fs = require("node:fs");
const express = require("express");
const config = require("./config");
const { migrate, all, get } = require("./db");
const { notFound, errorHandler } = require("./middleware/error");
const { securityHeaders } = require("./middleware/security");
const { rateLimit } = require("./middleware/rateLimit");
const settings = require("./services/settings");
const orders = require("./services/orders");
const { bootstrap } = require("./bootstrap");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", config.trustProxy);

app.use(securityHeaders);

// KYC documents are sent as base64 data URLs; 4 MB covers five 375 KB files.
app.use(express.json({ limit: "4mb" }));
app.use(express.urlencoded({ extended: false, limit: "256kb" }));

// Coarse per-IP ceiling so no single client can hammer any endpoint.
app.use(
  "/api",
  rateLimit({ windowMs: 60_000, max: config.isProd ? 600 : 5000 })
);

/* ---------------- CORS ---------------- */
// A same-origin deployment (the default: this API also serves the web app) needs
// no CORS at all. Set CORS_ORIGIN=https://app.example.com (comma separated) when
// the frontend is hosted somewhere else, e.g. a static host or another domain.
const corsOrigins = (process.env.CORS_ORIGIN || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

if (!config.isProd || corsOrigins.length) {
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (config.isProd) {
      if (!origin || !corsOrigins.includes(origin)) return next();
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    } else {
      res.setHeader("Access-Control-Allow-Origin", "*");
    }
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Idempotency-Key");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Max-Age", "86400");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });
}

/* ---------------- request log ---------------- */
if (config.logRequests) {
  app.use((req, res, next) => {
    const start = Date.now();
    res.on("finish", () => {
      if (req.path.startsWith("/api")) {
        console.log(
          `${req.method} ${req.originalUrl} → ${res.statusCode} (${Date.now() - start}ms)`
        );
      }
    });
    next();
  });
}

/* ---------------- api ---------------- */
app.get("/api/health", (req, res) => {
  const row = get("SELECT COALESCE(SUM(amount), 0) AS s FROM postings");
  res.json({
    ok: Number(row.s || 0) === 0,
    service: "meteorpay-api",
    version: settings.one("version"),
    uptime: Math.round(process.uptime()),
    autoSettleSeconds: settings.one("auto_settle_seconds"),
  });
});

app.use("/api/auth", require("./routes/auth"));
app.use("/api/admin", require("./routes/admin"));
app.use("/api/orders", require("./routes/orders"));
app.use("/api", require("./routes/me"));

/* ---------------- admin panel ---------------- */
const adminDir = path.join(__dirname, "..", "admin");
if (fs.existsSync(adminDir)) {
  app.use("/admin", express.static(adminDir, { extensions: ["html"] }));
}

/* ---------------- mobile web app ---------------- */
if (fs.existsSync(config.frontendDir)) {
  app.use(express.static(config.frontendDir, { extensions: ["html"], maxAge: "1h" }));
  app.get("/", (req, res) => res.sendFile(path.join(config.frontendDir, "index.html")));
}

app.use("/api", notFound);
app.use(errorHandler);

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
