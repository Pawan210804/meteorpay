"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const config = require("./config");

fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });

const db = new DatabaseSync(config.dbFile);

db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA busy_timeout = 5000;");
try {
  db.exec("PRAGMA journal_mode = WAL;");
} catch {
  /* WAL not available on some filesystems — fine */
}

/* ---------------- tiny query helpers ---------------- */
const cache = new Map();
function prep(sql) {
  let stmt = cache.get(sql);
  if (!stmt) {
    stmt = db.prepare(sql);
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
  db.exec(sql);
}

let depth = 0;
/** Run fn inside a transaction. Nested calls join the outer transaction. */
function tx(fn) {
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

  // The leaderboard is now computed from completed trades. Older databases had a
  // separate seed table that is no longer read; drop it if it is still around.
  exec("DROP TABLE IF EXISTS leaderboard_seed");
}

module.exports = { db, run, get, all, exec, tx, migrate, prep };
