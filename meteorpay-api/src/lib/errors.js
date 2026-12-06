"use strict";

class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.details = details;
    this.expose = true;
  }
}

const errors = {
  badRequest: (msg, details) => new ApiError(400, "bad_request", msg, details),
  unauthorized: (msg = "Please sign in again.") => new ApiError(401, "unauthorized", msg),
  forbidden: (msg = "You do not have access to this resource.") => new ApiError(403, "forbidden", msg),
  notFound: (msg = "Not found.") => new ApiError(404, "not_found", msg),
  conflict: (msg) => new ApiError(409, "conflict", msg),
  tooMany: (msg = "Too many attempts. Please wait a moment.") =>
    new ApiError(429, "rate_limited", msg),
  unprocessable: (msg, details) => new ApiError(422, "unprocessable", msg, details),
  internal: (msg = "Something went wrong.") => new ApiError(500, "internal", msg),
};

module.exports = { ApiError, errors };
