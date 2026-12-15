/**
 * Request adapter: turns a Workers Request into the req/res pair the Express
 * shim expects, then turns the shim's response into a Workers Response.
 */
import { ExpressResponse } from "./express.js";

const JSON_LIMIT = 4 * 1024 * 1024;
const FORM_LIMIT = 256 * 1024;

function toObject(params) {
  const out = {};
  for (const [key, value] of params) {
    if (Object.prototype.hasOwnProperty.call(out, key)) {
      out[key] = Array.isArray(out[key]) ? [...out[key], value] : [out[key], value];
    } else {
      out[key] = value;
    }
  }
  return out;
}

function bodyError(type, status) {
  const err = new Error(type);
  err.type = type;
  err.status = status;
  return err;
}

export async function handleApiRequest(request, app) {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const contentType = (request.headers.get("content-type") || "").toLowerCase();

  let body;
  let parseError = null;

  if (method !== "GET" && method !== "HEAD") {
    const text = await request.text();
    if (text) {
      if (contentType.includes("application/json")) {
        if (text.length > JSON_LIMIT) {
          parseError = bodyError("entity.too.large", 413);
        } else {
          try {
            body = JSON.parse(text);
          } catch {
            parseError = bodyError("entity.parse.failed", 400);
          }
        }
      } else if (contentType.includes("application/x-www-form-urlencoded")) {
        if (text.length > FORM_LIMIT) {
          parseError = bodyError("entity.too.large", 413);
        } else {
          body = toObject(new URLSearchParams(text));
        }
      }
    }
  }

  const headers = {};
  for (const [key, value] of request.headers) headers[key.toLowerCase()] = value;

  const ip =
    headers["cf-connecting-ip"] ||
    (headers["x-forwarded-for"] || "").split(",")[0].trim() ||
    "unknown";

  const req = {
    method,
    url: url.pathname + url.search,
    originalUrl: url.pathname + url.search,
    path: url.pathname,
    baseUrl: "",
    params: {},
    query: toObject(url.searchParams),
    headers,
    body,
    ip,
    socket: { remoteAddress: ip },
    protocol: url.protocol.replace(":", ""),
    _parseError: parseError,
    get(name) {
      return this.headers[String(name).toLowerCase()];
    },
    header(name) {
      return this.get(name);
    },
  };

  const res = new ExpressResponse();
  res.req = req;
  try {
    app.handle(req, res);
  } catch (err) {
    console.error("[cf] dispatch failed", err);
    return Response.json(
      { error: { code: "internal", message: "Something went wrong." } },
      { status: 500 }
    );
  }

  if (!res.finished) {
    // Every handler in this API answers synchronously; reaching this point means
    // a handler returned without responding.
    console.error("[cf] handler did not respond", method, url.pathname);
    return Response.json(
      { error: { code: "internal", message: "Something went wrong." } },
      { status: 500 }
    );
  }

  return await res.done;
}
