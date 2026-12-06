"use strict";
const config = require("../config");
const { errors } = require("../lib/errors");

/*
 * Failed-login tracking.
 *
 * Two counters are kept per phone number:
 *   - account: failures from any IP (stops a distributed brute force)
 *   - pair:    failures from one IP for that account (normal typo protection)
 *
 * Both live in memory. They reset on process restart and are not shared between
 * instances; run a single API process or move this to Redis before scaling out.
 */
const MAX_PAIR = config.loginMaxAttempts;
const MAX_ACCOUNT = Math.max(config.loginMaxAttempts * 4, 10);

const account = new Map();
const pair = new Map();
let lastSweep = Date.now();

function sweep(now) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const map of [account, pair]) {
    for (const [key, rec] of map) {
      if (rec.lockedUntil < now && now - rec.firstAt > config.loginWindowMs) map.delete(key);
    }
  }
}

function bump(map, key, max, now) {
  let rec = map.get(key);
  if (!rec || now - rec.firstAt > config.loginWindowMs) {
    rec = { count: 0, firstAt: now, lockedUntil: 0 };
    map.set(key, rec);
  }
  rec.count += 1;
  if (rec.count >= max) {
    rec.lockedUntil = now + config.loginLockMs;
    rec.count = 0;
    rec.firstAt = now;
  }
}

function remaining(rec) {
  return rec && rec.lockedUntil > Date.now()
    ? Math.max(1, Math.ceil((rec.lockedUntil - Date.now()) / 1000))
    : 0;
}

function ensureAllowed(phone, ip) {
  const now = Date.now();
  sweep(now);
  const a = account.get(String(phone));
  const p = pair.get(`${phone}|${ip || "unknown"}`);
  const wait = Math.max(remaining(a), remaining(p));
  if (wait) {
    throw errors.tooMany(
      `Too many failed sign-in attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`
    );
  }
}

function recordFailure(phone, ip) {
  const now = Date.now();
  bump(pair, `${phone}|${ip || "unknown"}`, MAX_PAIR, now);
  bump(account, String(phone), MAX_ACCOUNT, now);
}

function recordSuccess(phone, ip) {
  pair.delete(`${phone}|${ip || "unknown"}`);
  account.delete(String(phone));
}

module.exports = { ensureAllowed, recordFailure, recordSuccess };
