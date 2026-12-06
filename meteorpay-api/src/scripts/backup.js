"use strict";
/**
 * Consistent online backup of the SQLite database.
 *
 *   node src/scripts/backup.js                 # -> data/backup-<timestamp>.db
 *   node src/scripts/backup.js D:\backups\mp.db
 *
 * Uses VACUUM INTO, which takes a read lock and writes a fully consistent copy
 * even while the API keeps serving traffic. Safe to run from cron / a timer.
 */
const path = require("node:path");
const config = require("../config");
const { db } = require("../db");

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const target = path.resolve(
  process.argv[2] || path.join(path.dirname(config.dbFile), `backup-${stamp}.db`)
);

// VACUUM INTO refuses to overwrite an existing file.
db.prepare("VACUUM INTO ?").run(target);

const size = require("node:fs").statSync(target).size;
console.log(`Backup written: ${target} (${(size / 1024 / 1024).toFixed(2)} MB)`);
