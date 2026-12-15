"use strict";
/* Runtime configuration. Everything is env-overridable. */
const path = require("node:path");
const fs = require("node:fs");

const ROOT = path.resolve(__dirname, "..");

// Workers expose bindings on an injected `env` object instead of process.env.
// The Worker entry installs it on globalThis before this module loads; on Node
// it is simply absent.
function envValue(name) {
  const runtime = globalThis.__MP_ENV__;
  if (runtime && runtime[name] !== undefined && runtime[name] !== null) {
    return String(runtime[name]);
  }
  return process.env[name];
}

// Optional .env support without an extra dependency (Node >= 20.12).
const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

function int(name, fallback) {
  const v = envValue(name);
  if (v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

// Express `trust proxy`: off by default so a direct client cannot spoof its IP
// through X-Forwarded-For. Set TRUST_PROXY=1 when a single reverse proxy (Caddy,
// nginx, a PaaS router) sits in front of the API.
function trustProxyValue() {
  const v = envValue("TRUST_PROXY");
  if (v === undefined || v === "" || v === "false" || v === "0") return false;
  if (v === "true") return true;
  if (/^\d+$/.test(v)) return Number(v);
  return v; // e.g. "loopback"
}

const config = {
  root: ROOT,
  env: envValue("NODE_ENV") || "development",
  port: int("PORT", 4000),
  host: envValue("HOST") || "127.0.0.1",

  dbFile: path.resolve(ROOT, envValue("DB_FILE") || path.join("data", "meteorpay.db")),

  // Where the static frontend lives. The API serves it so there is no CORS setup.
  frontendDir: path.resolve(ROOT, envValue("FRONTEND_DIR") || path.join("..", "meteorpay-web")),

  // Auth
  secret: envValue("APP_SECRET") || "dev-only-change-me-2f8c1a4b6d9e",
  accessTtlMs: int("ACCESS_TTL_MINUTES", 720) * 60_000, // 12h
  adminTtlMs: int("ADMIN_TTL_MINUTES", 120) * 60_000, // 2h

  // Brute-force protection
  trustProxy: trustProxyValue(),
  loginMaxAttempts: int("LOGIN_MAX_ATTEMPTS", 5),
  loginWindowMs: int("LOGIN_WINDOW_MINUTES", 15) * 60_000,
  loginLockMs: int("LOGIN_LOCK_MINUTES", 15) * 60_000,

  // Money
  rateUsdtPaise: int("RATE_USDT_PAISE", 12000), // ₹120.00 per USDT

  // Behaviour
  autoSettleSeconds: int("AUTO_SETTLE_SECONDS", 10), // non-buy flows only; buy payments are always manual
  logRequests: envValue("LOG_REQUESTS") !== "0",
  // Initialise schema/settings/ledger accounts on an empty database. This never
  // creates customer or staff accounts. SEED_ON_BOOT is accepted as a legacy
  // alias so existing deployments keep working.
  bootstrapOnBoot:
    envValue("BOOTSTRAP_ON_BOOT") !== "0" && envValue("SEED_ON_BOOT") !== "0",
};

config.isProd = config.env === "production";

if (config.isProd && config.secret.startsWith("dev-only")) {
  throw new Error("APP_SECRET must be set in production");
}

module.exports = config;
