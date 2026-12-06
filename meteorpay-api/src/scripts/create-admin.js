"use strict";
/**
 * Manage back-office accounts on any database, including an empty production one.
 *
 *   node src/scripts/create-admin.js --phone 9123456789 --password "a long secret" --name "Owner"
 *   node src/scripts/create-admin.js --phone 9123456789 --password "..." --role finance
 *   node src/scripts/create-admin.js --list
 *
 * The password can also come from ADMIN_PASSWORD so it never lands in shell history.
 * Uses whatever DB_FILE the server is configured with, so run it from the API folder.
 */
const { run, get, all, migrate } = require("../db");
const { hashPassword } = require("../lib/crypto");
const { publicId, inviteCode } = require("../lib/ids");

const ROLES = ["admin", "finance", "support"];

function flags(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      out._.push(a);
      continue;
    }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

function fail(message) {
  console.error("Error: " + message);
  process.exit(1);
}

function listStaff() {
  const rows = all(
    `SELECT phone, name, role, status, created_at
       FROM users WHERE role IN ('admin','finance','support')
      ORDER BY role, id`
  );
  if (!rows.length) {
    console.log("No back-office accounts yet. Create one with --phone/--password.");
    return;
  }
  console.log("Phone        Role     Status   Name");
  for (const r of rows) {
    console.log(`${r.phone.padEnd(12)} ${String(r.role).padEnd(8)} ${String(r.status).padEnd(8)} ${r.name}`);
  }
}

function main() {
  const args = flags(process.argv.slice(2));
  migrate();

  if (args.list) {
    listStaff();
    return;
  }

  const phone = String(args.phone || "").trim();
  const password = String(args.password || process.env.ADMIN_PASSWORD || "");
  const name = String(args.name || "Back Office").trim();
  const role = String(args.role || "admin").trim();

  if (!/^\d{10}$/.test(phone)) fail("--phone must be a 10 digit mobile number.");
  if (!ROLES.includes(role)) fail(`--role must be one of: ${ROLES.join(", ")}.`);
  if (password.length < 10) fail("--password must be at least 10 characters.");

  const existing = get("SELECT * FROM users WHERE phone = ?", phone);
  if (existing) {
    run(
      "UPDATE users SET name = ?, password_hash = ?, role = ?, status = 'active' WHERE id = ?",
      name || existing.name,
      hashPassword(password),
      role,
      existing.id
    );
    run("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", Date.now(), existing.id);
    if (!get("SELECT 1 AS ok FROM user_settings WHERE user_id = ?", existing.id)) {
      run("INSERT INTO user_settings (user_id) VALUES (?)", existing.id);
    }
    console.log(`Updated ${phone} (${role}) - existing sessions were signed out.`);
    return;
  }

  const created = run(
    `INSERT INTO users (public_id, phone, name, password_hash, role, status, vip, invite_code, referred_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    publicId(),
    phone,
    name,
    hashPassword(password),
    role,
    "active",
    1,
    inviteCode(name),
    null,
    Date.now()
  );
  run("INSERT INTO user_settings (user_id) VALUES (?)", created.lastId);
  console.log(`Created ${phone} (${role}). Sign in at /admin.`);
}

main();
