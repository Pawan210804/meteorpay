"use strict";
/**
 * Initialise a new database.
 *
 * This creates the schema, loads settings and opens the platform ledger
 * accounts. It deliberately creates no customers and no staff accounts:
 * provision the first back-office account with
 *
 *   npm run admin:create -- --phone 9123456789 --password "a long secret" --name "Owner"
 *
 * Usage:
 *   node src/bootstrap.js          # initialise an empty database
 *   node src/bootstrap.js --reset  # wipe every table, then initialise
 */
const { run, get, tx, migrate } = require("./db");
const ledger = require("./services/ledger");
const settings = require("./services/settings");

function wipe() {
  const tables = [
    "postings",
    "journals",
    "commissions",
    "orders",
    "reward_claims",
    "notifications",
    "cards",
    "support_messages",
    "support_tickets",
    "kyc_documents",
    "user_notes",
    "adjustments",
    "idempotency",
    "sessions",
    "user_settings",
    "accounts",
    "users",
    "audit_log",
    "settings",
  ];
  for (const t of tables) {
    run(`DELETE FROM ${t}`);
  }
  try {
    run("DELETE FROM sqlite_sequence");
  } catch {
    /* no sequence table yet */
  }
}

function bootstrap() {
  migrate();
  settings.load();

  // The platform ledger accounts are always present so reconciliation and the
  // back office have a complete chart of accounts from the first boot. No
  // opening balances are invented; fund the treasury through your normal
  // payment and settlement process.
  tx(() => {
    for (const key of Object.keys(ledger.GLOBAL)) ledger.global(key);
  });

  const existing = get("SELECT COUNT(*) AS c FROM users");
  return { users: Number(existing.c) };
}

if (require.main === module) {
  const reset = process.argv.includes("--reset");
  if (reset) {
    migrate();
    wipe();
    console.log("Database reset.");
  }
  const result = bootstrap();
  if (result.users > 0) {
    console.log(`Database initialised (${result.users} users).`);
  } else {
    console.log("Database initialised. No accounts were created.");
    console.log(
      'Create the first back-office account with: npm run admin:create -- --phone <10-digit> --password "<password>" --name "Owner"'
    );
  }
}

module.exports = { bootstrap, wipe };
