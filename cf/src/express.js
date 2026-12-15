"use strict";
/**
 * Minimal Express-compatible surface for the Cloudflare Worker build.
 *
 * The API only uses a small, well-defined subset of Express:
 *   express(), Router(), .use/.get/.post/.patch/.delete,
 *   express.json/urlencoded/static, res.status/json/send/sendStatus/setHeader,
 *   req.params/query/body/path/baseUrl/headers/ip/socket/method.
 *
 * Everything else (routes, middleware, services) stays exactly the same code
 * that runs on Node.
 */

const STATUS_TEXT = {
  200: "OK",
  201: "Created",
  202: "Accepted",
  204: "No Content",
  301: "Moved Permanently",
  302: "Found",
  304: "Not Modified",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  409: "Conflict",
  413: "Payload Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Entity",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
};

/* ---------------- response ---------------- */

class ExpressResponse {
  constructor() {
    this.statusCode = 200;
    this.headers = new Map();
    this.finished = false;
    this._listeners = new Map();
    this._resolve = null;
    this.done = new Promise((resolve) => {
      this._resolve = resolve;
    });
  }

  setHeader(name, value) {
    const key = String(name);
    this.headers.set(key, Array.isArray(value) ? value.join(", ") : String(value));
    return this;
  }

  getHeader(name) {
    return this.headers.get(String(name));
  }

  removeHeader(name) {
    this.headers.delete(String(name));
  }

  set(name, value) {
    return this.setHeader(name, value);
  }

  type(value) {
    return this.setHeader("Content-Type", value);
  }

  status(code) {
    this.statusCode = Number(code) || 200;
    return this;
  }

  on(event, listener) {
    const list = this._listeners.get(event) || [];
    list.push(listener);
    this._listeners.set(event, list);
    return this;
  }

  once(event, listener) {
    const wrapped = () => {
      this.off(event, wrapped);
      listener();
    };
    return this.on(event, wrapped);
  }

  off(event, listener) {
    const list = this._listeners.get(event);
    if (list) this._listeners.set(event, list.filter((l) => l !== listener));
    return this;
  }

  json(body) {
    if (!this.headers.has("Content-Type")) {
      this.setHeader("Content-Type", "application/json; charset=utf-8");
    }
    return this.send(JSON.stringify(body));
  }

  send(body) {
    if (this.finished) return this;
    if (body === undefined || body === null) {
      this._finish(null);
      return this;
    }
    if (typeof body === "object" && !(body instanceof Uint8Array) && !(body instanceof ArrayBuffer)) {
      return this.json(body);
    }
    if (typeof body === "string" && !this.headers.has("Content-Type")) {
      this.setHeader("Content-Type", "text/html; charset=utf-8");
    }
    this._finish(body);
    return this;
  }

  end(body) {
    if (body === undefined) {
      if (!this.finished) this._finish(null);
      return this;
    }
    return this.send(body);
  }

  sendStatus(code) {
    this.status(code);
    if (code === 204 || code === 304) {
      this._finish(null);
      return this;
    }
    return this.send(STATUS_TEXT[code] || String(code));
  }

  sendFile() {
    if (!this.finished) {
      this.status(404).json({ error: { code: "not_found", message: "Static files are served separately." } });
    }
    return this;
  }

  redirect(url) {
    return this.status(302).setHeader("Location", String(url)).send("");
  }

  _finish(body) {
    if (this.finished) return;
    this.finished = true;
    for (const listener of this._listeners.get("finish") || []) {
      try {
        listener();
      } catch {
        /* logging must never break a response */
      }
    }
    const headers = new Headers();
    for (const [key, value] of this.headers) headers.set(key, value);
    const init = { status: this.statusCode, headers };
    if (this.statusCode === 204 || this.statusCode === 304) {
      this._resolve(new Response(null, init));
      return;
    }
    this._resolve(new Response(body == null ? null : body, init));
  }
}

/* ---------------- path matching ---------------- */

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

class RoutePattern {
  constructor(path) {
    this.keys = [];
    let source = "^";
    for (const part of String(path).split("/")) {
      if (!part) continue;
      if (part.startsWith(":")) {
        this.keys.push(part.slice(1));
        source += "/([^/]+)";
      } else {
        source += "/" + escapeRegExp(part);
      }
    }
    this.regex = new RegExp(source + "/?$", "i");
  }

  match(path) {
    const found = this.regex.exec(path);
    if (!found) return null;
    const params = {};
    this.keys.forEach((key, i) => {
      let value = found[i + 1];
      try {
        value = decodeURIComponent(value);
      } catch {
        /* keep the raw value, like Express */
      }
      params[key] = value;
    });
    return params;
  }
}

function normaliseMount(path) {
  const p = String(path || "/");
  if (p === "/" || p === "") return "";
  return p.endsWith("/") ? p.slice(0, -1) : p;
}

function matchMount(mount, path) {
  if (!mount) return { matched: true, rest: path };
  if (path === mount) return { matched: true, rest: "/" };
  if (path.startsWith(mount + "/")) return { matched: true, rest: path.slice(mount.length) };
  return { matched: false, rest: path };
}

const flatten = (items) => {
  const out = [];
  for (const item of items) {
    if (Array.isArray(item)) out.push(...flatten(item));
    else if (item !== undefined && item !== null) out.push(item);
  }
  return out;
};

/* ---------------- router ---------------- */

class Router {
  constructor() {
    this.stack = [];
  }

  use(...args) {
    let path = "/";
    if (typeof args[0] === "string") path = args.shift();
    const handlers = flatten(args);
    for (const handler of handlers) {
      this.stack.push({ kind: "use", mount: normaliseMount(path), handler });
    }
    return this;
  }

  _register(method, path, handlers) {
    this.stack.push({
      kind: "route",
      method,
      pattern: new RoutePattern(path),
      handlers: flatten(handlers),
    });
    return this;
  }

  get(path, ...handlers) {
    return this._register("GET", path, handlers);
  }
  post(path, ...handlers) {
    return this._register("POST", path, handlers);
  }
  put(path, ...handlers) {
    return this._register("PUT", path, handlers);
  }
  patch(path, ...handlers) {
    return this._register("PATCH", path, handlers);
  }
  delete(path, ...handlers) {
    return this._register("DELETE", path, handlers);
  }
  options(path, ...handlers) {
    return this._register("OPTIONS", path, handlers);
  }
  all(path, ...handlers) {
    return this._register("*", path, handlers);
  }

  /** Invoke a middleware, restoring req.path/baseUrl around it. */
  _invokeUse(layer, req, res, next) {
    const previousPath = req.path;
    const previousBase = req.baseUrl;
    req.baseUrl = (previousBase + layer.mount).replace(/\/$/, "") || "";
    req.path = matchMount(layer.mount, previousPath).rest || "/";

    const restore = (err) => {
      req.path = previousPath;
      req.baseUrl = previousBase;
      next(err);
    };

    const handler = layer.handler;
    if (handler instanceof Router) {
      handler.dispatch(req, res, restore);
      return;
    }
    if (typeof handler !== "function") {
      restore();
      return;
    }

    // Error handlers (4 arguments) only run in the error phase.
    if (handler.length === 4) {
      restore();
      return;
    }

    let result;
    try {
      result = handler(req, res, restore);
    } catch (err) {
      restore(err);
      return;
    }
    if (res.finished) {
      // The middleware answered (OPTIONS, notFound, ...). Put the request back
      // the way it was so request logging sees the real path.
      req.path = previousPath;
      req.baseUrl = previousBase;
      return;
    }
    if (result && typeof result.then === "function") result.catch(restore);
  }

  _runRoute(layer, params, req, res, done) {
    const previousParams = req.params;
    const previousPath = req.path;
    req.params = params;
    let index = 0;

    const step = (err) => {
      if (res.finished) {
        req.params = previousParams;
        req.path = previousPath;
        return;
      }
      if (err) {
        req.params = previousParams;
        req.path = previousPath;
        return done(err);
      }
      if (index >= layer.handlers.length) {
        req.params = previousParams;
        req.path = previousPath;
        return done();
      }
      const handler = layer.handlers[index++];
      if (typeof handler !== "function") return step();
      let result;
      try {
        result = handler(req, res, step);
      } catch (error) {
        return step(error);
      }
      if (res.finished) {
        req.params = previousParams;
        req.path = previousPath;
        return;
      }
      if (result && typeof result.then === "function") result.catch(step);
    };

    step();
  }

  dispatch(req, res, out) {
    let index = 0;
    const stack = this.stack;

    const next = (err) => {
      if (res.finished) return;
      while (index < stack.length) {
        const layer = stack[index++];

        if (err) {
          if (layer.kind !== "use") continue;
          const handler = layer.handler;
          if (typeof handler !== "function" || handler.length !== 4) continue;
          const previousPath = req.path;
          const previousBase = req.baseUrl;
          req.baseUrl = (previousBase + layer.mount).replace(/\/$/, "") || "";
          req.path = matchMount(layer.mount, previousPath).rest || "/";
          let result;
          try {
            result = handler(err, req, res, (nextErr) => {
              req.path = previousPath;
              req.baseUrl = previousBase;
              next(nextErr || err);
            });
          } catch (error) {
            req.path = previousPath;
            req.baseUrl = previousBase;
            return next(error);
          }
          if (result && typeof result.then === "function") result.catch(next);
          return;
        }

        if (layer.kind === "use") {
          if (!matchMount(layer.mount, req.path).matched) continue;
          this._invokeUse(layer, req, res, next);
          return;
        }

        const method = req.method;
        const methodOk =
          layer.method === "*" ||
          layer.method === method ||
          (method === "HEAD" && layer.method === "GET");
        if (!methodOk) continue;
        const params = layer.pattern.match(req.path);
        if (!params) continue;
        this._runRoute(layer, params, req, res, next);
        return;
      }
      return out(err);
    };

    next();
  }
}

/* ---------------- app ---------------- */

function createApplication() {
  const router = new Router();
  const app = {};

  app.use = (...args) => {
    router.use(...args);
    return app;
  };
  const route = (method) => (path, ...handlers) => {
    router[method](path, ...handlers);
    return app;
  };

  app.get = route("get");
  app.post = route("post");
  app.put = route("put");
  app.patch = route("patch");
  app.delete = route("delete");
  app.options = route("options");

  app.disable = () => app;
  app.enable = () => app;
  app.set = () => app;
  app.engine = () => app;

  app.handle = (req, res) => {
    router.dispatch(req, res, (err) => {
      if (res.finished) return;
      if (err) {
        console.error("[api] unhandled", err);
        res.status(500).json({
          error: {
            code: "internal",
            message: "Something went wrong.",
          },
        });
        return;
      }
      res.status(404).json({ error: { code: "not_found", message: "Endpoint not found." } });
    });
  };

  // Node-only entry point; the Worker never calls it.
  app.listen = () => ({
    listening: true,
    close() {},
    address: () => ({ port: 0 }),
    once() {},
    on() {},
  });

  return app;
}

/* ---------------- built-in middleware ---------------- */

function bodyReader(kind) {
  return function bodyParserShim(req, res, next) {
    if (req._parseError) return next(req._parseError);
    if (req.body === undefined) req.body = {};
    return next();
  };
}

function staticShim() {
  return function staticMiddleware(req, res, next) {
    next();
  };
}

function express() {
  return createApplication();
}

express.Router = function RouterFactory() {
  return new Router();
};
express.json = () => bodyReader("json");
express.urlencoded = () => bodyReader("urlencoded");
express.static = () => staticShim();
express.raw = () => bodyReader("raw");
express.text = () => bodyReader("text");

module.exports = express;
module.exports.default = express;
module.exports.Router = express.Router;
module.exports.ExpressResponse = ExpressResponse;
