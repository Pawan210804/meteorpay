"use strict";
const crypto = require("node:crypto");
const config = require("../config");

/* ---------------- passwords ---------------- */
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
  });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

function verifyPassword(password, stored) {
  try {
    const [scheme, N, r, p, saltB64, hashB64] = String(stored).split("$");
    if (scheme !== "scrypt") return false;
    const salt = Buffer.from(saltB64, "base64");
    const expected = Buffer.from(hashB64, "base64");
    const actual = crypto.scryptSync(String(password), salt, expected.length, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
    });
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

// A real hash of a throwaway value. Verifying against it when the account does
// not exist keeps a failed login's response time close to a real one, so the
// API does not reveal which phone numbers are registered.
//
// Built on first use rather than at import time: Workers forbid randomness in
// global scope, and the value is only ever needed while handling a login.
let dummyHash = null;
function burnPasswordCheck(password) {
  if (dummyHash === null) {
    dummyHash = hashPassword("meteorpay-dummy-password-" + crypto.randomBytes(8).toString("hex"));
  }
  verifyPassword(String(password || ""), dummyHash);
}

/* ---------------- stateless tokens (JWT-shaped) ---------------- */
const b64u = (buf) => Buffer.from(buf).toString("base64url");

function signToken(payload, ttlMs, secret = config.secret) {
  const body = { ...payload, iat: Date.now(), exp: Date.now() + ttlMs };
  const data = b64u(JSON.stringify(body));
  const sig = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  return `v1.${data}.${sig}`;
}

function verifyToken(token, secret = config.secret) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const [, data, sig] = parts;
  const expected = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let body;
  try {
    body = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!body || typeof body.exp !== "number" || body.exp < Date.now()) return null;
  return body;
}

/* ---------------- misc ---------------- */
const randomHex = (bytes = 16) => crypto.randomBytes(bytes).toString("hex");
const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

module.exports = {
  hashPassword,
  verifyPassword,
  burnPasswordCheck,
  signToken,
  verifyToken,
  randomHex,
  sha256,
};
