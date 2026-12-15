"use strict";
/**
 * Process uptime in whole seconds.
 *
 * Node exposes process.uptime(); non-Node runtimes (the Cloudflare Worker
 * build) fall back to the time this isolate has been alive.
 */
const startedAt = Date.now();

function uptime() {
  if (typeof process !== "undefined" && typeof process.uptime === "function") {
    try {
      return Math.round(process.uptime());
    } catch {
      /* fall through */
    }
  }
  return Math.round((Date.now() - startedAt) / 1000);
}

module.exports = { uptime };
