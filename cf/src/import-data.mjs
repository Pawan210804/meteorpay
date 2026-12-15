/**
 * One-time data import. The payload is produced by scripts/dump.mjs from the
 * Node SQLite file; rows are only accepted while the remote database is empty.
 */
export const TABLE_ORDER = [
  "users",
  "kyc_documents",
  "sessions",
  "user_notes",
  "password_resets",
  "accounts",
  "journals",
  "postings",
  "orders",
  "order_proofs",
  "commissions",
  "cards",
  "notifications",
  "reward_claims",
  "support_tickets",
  "support_messages",
  "settings",
  "audit_log",
  "adjustments",
  "idempotency",
  "user_settings",
];

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function importTables(sql, payload) {
  const tables = payload && payload.tables;
  if (!tables || typeof tables !== "object") throw new Error("payload.tables is required");

  let inserted = 0;
  for (const table of TABLE_ORDER) {
    const rows = tables[table];
    if (!Array.isArray(rows) || rows.length === 0) continue;

    for (const row of rows) {
      const columns = Object.keys(row).filter((name) => IDENTIFIER.test(name));
      if (columns.length === 0) continue;
      const placeholders = columns.map(() => "?").join(", ");
      const statement = `INSERT OR REPLACE INTO ${table} (${columns.join(", ")}) VALUES (${placeholders})`;
      const values = columns.map((name) => {
        const value = row[name];
        return value === undefined ? null : value;
      });
      sql.exec(statement, ...values);
      inserted += 1;
    }
  }
  return inserted;
}
