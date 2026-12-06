"use strict";
const { ApiError } = require("../lib/errors");
const config = require("../config");

function notFound(req, res) {
  res.status(404).json({ error: { code: "not_found", message: "Endpoint not found." } });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof ApiError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message, details: err.details },
    });
  }

  if (err && err.type === "entity.parse.failed") {
    return res.status(400).json({ error: { code: "bad_json", message: "Malformed JSON body." } });
  }

  if (err && err.type === "entity.too.large") {
    return res.status(413).json({ error: { code: "too_large", message: "Request body is too large." } });
  }

  console.error("[api] unhandled", err);
  res.status(500).json({
    error: {
      code: "internal",
      message: config.isProd ? "Something went wrong." : String(err && err.message),
    },
  });
}

module.exports = { notFound, errorHandler };
