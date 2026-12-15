"use strict";
/**
 * node:fs replacement for the Worker build.
 *
 * The API only reads two things from disk: an optional .env file (never present
 * on Workers) and src/schema.sql, which the build step inlines as a module.
 * Everything else the API checks with existsSync (the static asset folders) is
 * served by Workers Static Assets instead, so it is reported as absent.
 */
const schema = require("./generated-schema.js");

const FILES = new Map([["schema.sql", schema]]);

function keyFor(file) {
  const normalised = String(file).replace(/\\/g, "/");
  for (const name of FILES.keys()) {
    if (normalised === name || normalised.endsWith("/" + name)) return name;
  }
  return null;
}

module.exports = {
  existsSync(file) {
    return keyFor(file) !== null;
  },
  readFileSync(file) {
    const key = keyFor(file);
    if (key === null) {
      const err = new Error("ENOENT: no such file, open '" + String(file) + "'");
      err.code = "ENOENT";
      throw err;
    }
    return FILES.get(key);
  },
  mkdirSync() {},
  statSync(file) {
    if (keyFor(file) !== null) return { isFile: () => true, isDirectory: () => false, size: FILES.get(keyFor(file)).length };
    const err = new Error("ENOENT: no such file, stat '" + String(file) + "'");
    err.code = "ENOENT";
    throw err;
  },
  readdirSync() {
    return [];
  },
  writeFileSync() {
    throw new Error("[cf] writeFileSync is not available on Workers");
  },
};
