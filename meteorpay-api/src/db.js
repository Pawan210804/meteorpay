"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const config = require("./config");

/* The connection is opened on first use rather than at import time. That lets
 * non-Node runtimes (the Cloudflare Worker build in /cf) supply their own
 * driver through the shims and still load this module unchanged. */
let conn = null;
function connect() {
  if (conn) return conn;
  fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
  const database = new DatabaseSync(config.dbFile);

  database.exec("PRAGMA foreign_keys = ON;");
  database.exec("PRAGMA busy_timeout = 5000;");
  try {
    database.exec("PRAGMA journal_mode = WAL;");
  } catch {
    /* WAL not available on some filesystems — fine */
  }
  conn = database;
  return conn;
}

/** Same interface as the DatabaseSync instance, connected lazily. */
const db = new Proxy(
  {},
  {
    get(_target, key) {
      const c = connect();
      const value = c[key];
      return typeof value === "function" ? value.bind(c) : value;
    },
  }
);

/* ---------------- tiny query helpers ---------------- */
const cache = new Map();
function prep(sql) {
  let stmt = cache.get(sql);
  if (!stmt) {
    stmt = connect().prepare(sql);
    cache.set(sql, stmt);
  }
  return stmt;
}

function run(sql, ...params) {
  const r = prep(sql).run(...params);
  return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
}
function get(sql, ...params) {
  return prep(sql).get(...params);
}
function all(sql, ...params) {
  return prep(sql).all(...params);
}
function exec(sql) {
  connect().exec(sql);
}

let depth = 0;
/** Run fn inside a transaction. Nested calls join the outer transaction. */
function tx(fn) {
  // Runtimes whose SQL engine manages transactions itself (Cloudflare Durable
  // Objects) install this hook; the callback and nesting rules are identical.
  if (globalThis.__MP_TX__) {
    if (depth > 0) return fn();
    depth++;
    try {
      return globalThis.__MP_TX__(fn);
    } finally {
      depth--;
    }
  }

  if (depth > 0) return fn();
  depth++;
  exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    exec("COMMIT");
    return out;
  } catch (err) {
    try {
      exec("ROLLBACK");
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    depth--;
  }
}

function ensureColumn(table, column, ddl) {
  const cols = all(`PRAGMA table_info(${table})`);
  if (!cols.some((c) => c.name === column)) exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}

function migrate() {
  const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  exec(schema);

  // Additive migrations so databases created by older versions keep working.
  ensureColumn("users", "status_reason", "status_reason TEXT");
  ensureColumn("users", "limits", "limits TEXT");
  ensureColumn("cards", "account_no", "account_no TEXT");

  // The leaderboard is now computed from completed trades. Older databases had a
  // separate seed table that is no longer read; drop it if it is still around.
  exec("DROP TABLE IF EXISTS leaderboard_seed");
}

module.exports = { db, run, get, all, exec, tx, migrate, prep, connect };
