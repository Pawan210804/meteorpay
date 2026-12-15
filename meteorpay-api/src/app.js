"use strict";
/**
 * Express application factory.
 *
 * Kept separate from server.js so other runtimes (the Cloudflare Worker build
 * in /cf) can mount the exact same routes, middleware and handlers without
 * starting a Node HTTP listener.
 */
const path = require("node:path");
const fs = require("node:fs");
const express = require("express");
const config = require("./config");
const { get } = require("./db");
const { notFound, errorHandler } = require("./middleware/error");
const { securityHeaders } = require("./middleware/security");
const { rateLimit } = require("./middleware/rateLimit");
const settings = require("./services/settings");
const { uptime } = require("./lib/uptime");

function createApp() {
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
      uptime: uptime(),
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

  return app;
}

module.exports = { createApp };
