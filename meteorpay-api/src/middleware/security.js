"use strict";
const config = require("../config");

/*
 * Content-Security-Policy for the bundled web app and the back office.
 * - script-src stays on 'self' so injected inline handlers never execute.
 * - style-src needs 'unsafe-inline' because the mobile UI uses style="" heavily.
 * - Google Fonts are the only third-party resource the app loads.
 * - connect-src is 'self' (same-origin deployment); a split frontend sets its
 *   own CSP on the static host.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

// Only force HTTPS upgrades on a real HTTPS deployment; on a plain-HTTP dev
// server it would rewrite same-origin API calls to https and break them.
const CSP_PROD = CSP + "; upgrade-insecure-requests";

function securityHeaders(req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()"
  );
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Content-Security-Policy", config.isProd ? CSP_PROD : CSP);
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
  if (config.isProd) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  // Nothing under /api should ever be cached by a browser or proxy.
  if (req.path.startsWith("/api")) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
  }
  next();
}

module.exports = { securityHeaders, CSP };
