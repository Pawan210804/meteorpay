/**
 * Back-office account provisioning for the Worker deployment.
 *
 * A fresh Durable Object has no staff accounts and `npm run admin:create` cannot
 * reach it, so the same upsert the CLI performs (meteorpay-api/src/scripts/
 * create-admin.js) is exposed to a token-guarded internal endpoint. Rules are
 * identical: 10-digit phone, one of the three roles, password >= 10 characters.
 */
import { run, get, tx } from "../../meteorpay-api/src/db.js";
import { hashPassword } from "../../meteorpay-api/src/lib/crypto.js";
import { publicId, inviteCode } from "../../meteorpay-api/src/lib/ids.js";

export const ROLES = ["admin", "finance", "support"];

export class SetupError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

export function createStaff(input) {
  const phone = String(input.phone || "").trim();
  const password = String(input.password || "");
  const name = String(input.name || "Back Office").trim();
  const role = String(input.role || "admin").trim();

  if (!/^\d{10}$/.test(phone)) throw new SetupError("phone must be a 10 digit mobile number");
  if (!ROLES.includes(role)) throw new SetupError(`role must be one of: ${ROLES.join(", ")}`);
  if (password.length < 10) throw new SetupError("password must be at least 10 characters");

  const existing = get("SELECT * FROM users WHERE phone = ?", phone);
  if (existing) {
    tx(() => {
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
    });
    return { updated: true, phone, role };
  }

  const id = tx(() => {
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
    return created.lastId;
  });

  return { updated: false, id, phone, role };
}

export function listStaff() {
  return get("SELECT COUNT(*) AS c FROM users WHERE role IN ('admin','finance','support')").c;
}
