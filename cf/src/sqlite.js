"use strict";
/**
 * node:sqlite replacement backed by a Durable Object's SQLite storage.
 *
 * Durable Object SQL is synchronous, which is why the API's existing
 * synchronous query helpers work unchanged. The handle is installed on
 * globalThis by the Durable Object before the app is imported.
 */

function handle() {
  const sql = globalThis.__MP_SQL__;
  if (!sql) throw new Error("[cf] SQL storage is not available in this context");
  return sql;
}

function splitStatements(text) {
  const out = [];
  let current = "";
  let quote = null;
  let lineComment = false;
  let blockComment = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (lineComment) {
      if (ch === "\n") {
        lineComment = false;
        current += ch;
      }
      continue;
    }
    if (blockComment) {
      if (ch === "*" && next === "/") {
        blockComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      current += ch;
      if (ch === quote) {
        if (next === quote) {
          current += next;
          i++;
        } else {
          quote = null;
        }
      }
      continue;
    }

    if (ch === "-" && next === "-") {
      lineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      blockComment = true;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ";") {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out.filter(Boolean);
}

function pragmaTableInfo(text) {
  const found = /pragma\s+table_info\s*\(?\s*['"`]?([A-Za-z0-9_]+)['"`]?\s*\)?/i.exec(text);
  return found ? found[1] : null;
}

class Statement {
  constructor(text) {
    this.text = String(text);
  }

  all(...params) {
    const sql = handle();
    const table = /^\s*pragma\s/i.test(this.text) ? pragmaTableInfo(this.text) : null;
    if (table) {
      try {
        return sql.exec("SELECT name FROM pragma_table_info(?)", table).toArray();
      } catch {
        return sql.exec(`SELECT name FROM pragma_table_info('${table.replace(/[^A-Za-z0-9_]/g, "")}')`).toArray();
      }
    }
    return sql.exec(this.text, ...params).toArray();
  }

  get(...params) {
    const rows = this.all(...params);
    return rows.length ? rows[0] : undefined;
  }

  run(...params) {
    const sql = handle();
    sql.exec(this.text, ...params).toArray();

    let changes = 0;
    let lastId = 0;
    try {
      changes = Number(sql.exec("SELECT changes() AS c").toArray()[0].c);
    } catch {
      changes = 0;
    }
    try {
      lastId = Number(sql.exec("SELECT last_insert_rowid() AS id").toArray()[0].id);
    } catch {
      lastId = 0;
    }
    return { changes, lastInsertRowid: lastId };
  }
}

class DatabaseSync {
  constructor() {
    /* storage lives in the Durable Object, not in a file */
  }

  prepare(text) {
    return new Statement(text);
  }

  exec(text) {
    const sql = handle();
    for (const statement of splitStatements(String(text))) {
      if (/^\s*pragma\b/i.test(statement)) continue; // WAL / foreign_keys / busy_timeout
      if (/^(begin|commit|rollback|savepoint|release)\b/i.test(statement)) continue; // transactionSync owns this
      sql.exec(statement.endsWith(";") ? statement : statement + ";");
    }
  }

  close() {}
}

module.exports = { DatabaseSync, Statement, splitStatements };
