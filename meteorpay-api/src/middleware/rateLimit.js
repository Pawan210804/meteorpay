"use strict";
const { errors } = require("../lib/errors");

/**
 * Small in-memory fixed-window limiter. Good enough for a single node process;
 * swap for Redis when you run more than one instance.
 */
const buckets = new Map();
let lastSweep = Date.now();

function sweep(now) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt < now) buckets.delete(key);
  }
}

function rateLimit({ windowMs = 60_000, max = 60, keyFn } = {}) {
  return function limiter(req, res, next) {
    const now = Date.now();
    sweep(now);
    const identity = keyFn ? keyFn(req) : req.ip || req.socket.remoteAddress || "unknown";
    const key = `${req.method} ${req.baseUrl}${req.path} ${identity}`;
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt < now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, max - bucket.count)));
    if (bucket.count > max) {
      res.setHeader("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
      return next(errors.tooMany());
    }
    next();
  };
}

module.exports = { rateLimit, buckets };
