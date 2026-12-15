/**
 * Export the live Node SQLite database to a JSON payload for the Worker.
 *
 *   node scripts/dump.mjs [source.db] [out.json]
 *
 * Defaults: ../meteorpay-api/data/meteorpay.db -> .data/dump.json
 */
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cfRoot = resolve(here, "..");
const repo = resolve(cfRoot, "..");

const source = resolve(process.argv[2] || join(repo, "meteorpay-api", "data", "meteorpay.db"));
const output = resolve(process.argv[3] || join(cfRoot, ".data", "dump.json"));

if (!statSync(source, { throwIfNoEntry: false })) {
  console.error(`[dump] database not found: ${source}`);
  process.exit(1);
}

const db = new DatabaseSync(source, { readOnly: true });
const tables = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
  .all()
  .map((row) => row.name);

const payload = { exportedAt: new Date().toISOString(), tables: {} };
let total = 0;
for (const table of tables) {
  const rows = db.prepare(`SELECT * FROM ${table}`).all();
  payload.tables[table] = rows;
  total += rows.length;
  console.log(`[dump] ${table.padEnd(18)} ${rows.length}`);
}
db.close();

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(payload));
console.log(`[dump] ${total} rows -> ${output} (${(statSync(output).size / 1024).toFixed(1)} KB)`);
