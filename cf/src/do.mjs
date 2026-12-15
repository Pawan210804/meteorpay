/**
 * The whole X Pay API runs inside one Durable Object.
 *
 * Why a Durable Object instead of D1: the API's data layer is synchronous
 * (node:sqlite). Durable Object SQL is also synchronous, so every route,
 * service and business rule is reused byte for byte. A single named instance
 * also gives the same "one process, one database" behaviour the Node server has.
 */
import { DurableObject } from "cloudflare:workers";

import { createApp } from "../../meteorpay-api/src/app.js";
import { migrate, all } from "../../meteorpay-api/src/db.js";
import { bootstrap } from "../../meteorpay-api/src/bootstrap.js";
import settings from "../../meteorpay-api/src/services/settings.js";
import orders from "../../meteorpay-api/src/services/orders.js";

import { handleApiRequest } from "./handler.mjs";
import { importTables, TABLE_ORDER } from "./import-data.mjs";
import { createStaff, listStaff } from "./staff.mjs";

// Bump when meteorpay-api/src/schema.sql changes so the DO re-runs migrate().
const SCHEMA_VERSION = 3;

let app = null;
function getApp() {
  if (!app) app = createApp();
  return app;
}

export class AppServer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    globalThis.__MP_SQL__ = ctx.storage.sql;
    globalThis.__MP_TX__ = (fn) => ctx.storage.transactionSync(fn);
    globalThis.__MP_ENV__ = env;
    this.ctx = ctx;
    this.env = env;
  }

  async ensureSchema() {
    if (await this.ctx.storage.get("mp_schema_version") === SCHEMA_VERSION) return;
    migrate();
    if (this.env.BOOTSTRAP_ON_BOOT !== "0") {
      try {
        bootstrap();
      } catch (err) {
        console.warn("[cf] bootstrap skipped:", err.message);
      }
    }
    await this.ctx.storage.put("mp_schema_version", SCHEMA_VERSION);
  }

  async fetch(request) {
    await this.ensureSchema();

    const url = new URL(request.url);
    if (url.pathname === "/__settle") return this.settle(request);
    if (url.pathname === "/__import") return this.importData(request);
    if (url.pathname === "/__export") return this.exportData(request);
    if (url.pathname === "/__setup") return this.setup(request);

    return handleApiRequest(request, getApp());
  }

  /* First back-office account. Guarded by IMPORT_TOKEN because it can create
   * staff — run it once after deploying, then rotate the token. */
  async setup(request) {
    const token = this.env.IMPORT_TOKEN || "";
    if (!token || request.headers.get("x-import-token") !== token) {
      return new Response("Forbidden", { status: 403 });
    }
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    try {
      const body = await request.json();
      const result = createStaff(body);
      return Response.json({ ok: true, ...result, staff: listStaff() });
    } catch (err) {
      return Response.json(
        { ok: false, error: err.message },
        { status: err.status || 500 }
      );
    }
  }

  /* Mirrors startWorker() in meteorpay-api/src/server.js. Only the retired sell
   * flow may auto-settle; buy, recharge and withdraw always wait for an admin. */
  async settle(request) {
    const token = this.env.CRON_TOKEN || "";
    if (!token || request.headers.get("x-mp-cron") !== token) {
      return new Response("Forbidden", { status: 403 });
    }

    try {
      const seconds = Number(settings.one("auto_settle_seconds") || 0);
      if (seconds > 0) {
        const cutoff = Date.now() - seconds * 1000;
        const rows = all(
          `SELECT id FROM orders WHERE status IN ('awaiting_payment','under_review','pending','processing') AND type = 'sell' AND hold = 0 AND created_at <= ? ORDER BY created_at LIMIT 20`,
          cutoff
        );
        for (const row of rows) {
          try {
            orders.approve(row.id, "auto-settle");
          } catch (err) {
            console.warn("[cf] could not settle order", row.id, err.message);
          }
        }
      }
    } catch (err) {
      console.warn("[cf] settle", err.message);
    }

    return new Response("ok");
  }

  async importData(request) {
    const token = this.env.IMPORT_TOKEN || "";
    if (!token || request.headers.get("x-import-token") !== token) {
      return new Response("Forbidden", { status: 403 });
    }
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    const existing = Number(
      this.ctx.storage.sql.exec("SELECT COUNT(*) AS c FROM users").toArray()[0].c
    );
    if (existing > 0) {
      return Response.json({ ok: false, error: "database is not empty", users: existing }, { status: 409 });
    }

    const payload = await request.json();
    const rows = this.ctx.storage.transactionSync(() => importTables(this.ctx.storage.sql, payload));
    return Response.json({ ok: true, rows });
  }

  /* Backup: the same JSON shape scripts/dump.mjs produces, so the file can be
   * restored with scripts/import.mjs into an empty deployment. */
  async exportData(request) {
    const token = this.env.IMPORT_TOKEN || "";
    if (!token || request.headers.get("x-import-token") !== token) {
      return new Response("Forbidden", { status: 403 });
    }

    const tables = {};
    let rows = 0;
    for (const table of TABLE_ORDER) {
      const data = this.ctx.storage.sql.exec(`SELECT * FROM ${table}`).toArray();
      tables[table] = data;
      rows += data.length;
    }
    return Response.json({ exportedAt: new Date().toISOString(), rows, tables });
  }
}
