#!/usr/bin/env node
"use strict";
/**
 * Assemble the Netlify deploy:
 *
 *   dist/            mobile web app (meteorpay-web)
 *   dist/admin/      back-office SPA (meteorpay-api/admin)
 *   dist/_redirects  proxy /api/* to the API server
 *
 * Usage:
 *   node deploy/build-netlify.js
 *   netlify deploy --prod --dir=dist
 *
 * The API origin comes from meteorpay-web/_redirects, which you can rewrite with
 *   node deploy/set-api-origin.js https://api.example.com
 */
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const web = path.join(root, "meteorpay-web");
const admin = path.join(root, "meteorpay-api", "admin");
const dist = path.join(root, "dist");

if (!fs.existsSync(path.join(web, "index.html"))) {
  console.error("meteorpay-web/index.html is missing");
  process.exit(1);
}
if (!fs.existsSync(path.join(admin, "index.html"))) {
  console.error("meteorpay-api/admin/index.html is missing");
  process.exit(1);
}

const redirects = path.join(web, "_redirects");
if (!fs.existsSync(redirects)) {
  console.error("meteorpay-web/_redirects is missing; run deploy/set-api-origin.js first");
  process.exit(1);
}

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

// Copy the mobile app, minus the static health stub (the real API answers /api).
fs.cpSync(web, dist, {
  recursive: true,
  filter(src) {
    return src !== path.join(web, "api");
  },
});

// The back office is a static SPA too. Serving it from the same origin removes
// the need to proxy /admin and keeps relative asset URLs working.
fs.cpSync(admin, path.join(dist, "admin"), { recursive: true });

const rule = fs.readFileSync(redirects, "utf8");
const proxy = rule.split(/\r?\n/).find((line) => line.trim().startsWith("/api/"));
if (!proxy) {
  console.error("meteorpay-web/_redirects has no /api/ rule");
  process.exit(1);
}
console.log("API proxy:", proxy.trim());

// Netlify does not serve _redirects itself; it processes it at deploy time.
console.log(`Built ${path.relative(process.cwd(), dist)} (app + admin + proxy)`);
