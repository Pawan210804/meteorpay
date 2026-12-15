/* ============================================================
   X Pay — API adapter
   ------------------------------------------------------------
   Every account action goes to meteorpay-api: authentication,
   the double-entry ledger, orders, rewards and support. The app
   has no offline account store; if the API cannot be reached it
   shows a service-unavailable message instead of inventing data.
   ============================================================ */
(function () {
  const MP = (window.MP = window.MP || {});
  const TOKEN_KEY = "mp_token";
  const params = new URLSearchParams(location.search);

  MP.remote = false;
  MP.offline = false;
  // A ?api= override is a developer convenience only. Honouring it on a real
  // deployed origin would let a crafted link point the app (and the user's
  // token / credentials) at an attacker's server, so it is limited to pages
  // opened from file:// or localhost. Split-host deployments should set
  // window.MP_API in a script served from their own origin instead.
  const localPage =
    location.protocol === "file:" ||
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1";
  MP.apiBase = ((window.MP_API || (localPage ? params.get("api") : "")) || "").replace(/\/$/, "");
  MP.token = localStorage.getItem(TOKEN_KEY) || "";
  MP.health = null;

  function url(path) {
    return MP.apiBase + "/api" + path;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function timeoutSignal(ms) {
    if (typeof AbortController === "undefined") return { signal: undefined, done: () => {} };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    return { signal: controller.signal, done: () => clearTimeout(timer) };
  }

  async function request(path, opts) {
    const headers = { "Content-Type": "application/json" };
    if (MP.token) headers.Authorization = "Bearer " + MP.token;
    if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

    const t = timeoutSignal(25000);
    try {
      const res = await fetch(url(path), {
        method: opts.method || "GET",
        headers,
        signal: t.signal,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
      let json = null;
      try {
        json = await res.json();
      } catch (e) {
        json = null;
      }
      return { res, json };
    } finally {
      t.done();
    }
  }

  MP.api = async function (path, opts) {
    opts = opts || {};
    const method = String(opts.method || "GET").toUpperCase();

    let out = null;
    try {
      out = await request(path, opts);
    } catch (e) {
      // Mobile networks drop packets often. Reads are safe to retry once.
      if (method === "GET") {
        try {
          out = await request(path, opts);
        } catch (e2) {
          out = null;
        }
      }
    }
    if (!out) {
      MP.offline = true;
      throw new Error("Cannot reach the server at " + (MP.apiBase || location.origin) + ". Check that the API is running.");
    }

    MP.offline = false;
    const { res, json } = out;
    // A dead tunnel usually shows up as a Netlify/proxy 502-504, not a network
    // error. Treat those as "offline" so the recovery watcher keeps probing.
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      MP.offline = true;
      throw new Error("Cannot reach the server at " + (MP.apiBase || location.origin) + ". Check that the API is running.");
    }
    if (res.status === 401) {
      MP.clearToken();
    }
    if (!res.ok) {
      const err = new Error((json && json.error && json.error.message) || "Request failed (" + res.status + ")");
      err.code = json && json.error && json.error.code;
      err.status = res.status;
      throw err;
    }
    return json;
  };

  MP.setToken = function (token) {
    MP.token = token || "";
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  };
  MP.clearToken = function () {
    MP.token = "";
    localStorage.removeItem(TOKEN_KEY);
  };

  /** Replace the in-memory state without breaking the `const S` references in the screens. */
  MP.hydrate = function (snapshot) {
    if (!snapshot) return MP.state;
    const S = MP.state;
    Object.keys(S).forEach(function (k) {
      delete S[k];
    });
    Object.assign(S, snapshot);
    S.loggedIn = true;
    S.seenOnboarding = true;
    if (snapshot.config && snapshot.config.rate_usdt) {
      MP.RATE_USDT = snapshot.config.rate_usdt / 100;
    }
    return S;
  };

  MP.refresh = async function () {
    const r = await MP.api("/state");
    MP.hydrate(r.state);
    return MP.state;
  };

  MP.login = async function (payload) {
    const registering = payload.mode === "register";
    const body = registering
      ? {
          name: payload.name,
          phone: payload.phone,
          email: payload.email || "",
          password: payload.password,
          invite: payload.invite || "",
        }
      : { phone: payload.phone, password: payload.password };
    const r = await MP.api(registering ? "/auth/register" : "/auth/login", { method: "POST", body });
    MP.setToken(r.token);
    MP.hydrate(r.state);
    return r;
  };

  MP.logout = async function () {
    try {
      await MP.api("/auth/logout", { method: "POST" });
    } catch (e) {
      /* token may already be invalid */
    }
    MP.reset();
  };

  /* ---------------- probe + auto recovery ---------------- */
  async function probe() {
    // Same origin when the app is served by the API. When it is opened as a
    // file://, a relative /api can never resolve, so try the local API first.
    const bases = MP.apiBase
      ? [MP.apiBase]
      : location.protocol === "file:"
        ? ["http://127.0.0.1:4000", "http://localhost:4000"]
        : [""];

    for (const base of bases) {
      const t = timeoutSignal(8000);
      try {
        const res = await fetch(base + "/api/health", { cache: "no-store", signal: t.signal });
        if (!res.ok) continue;
        const json = await res.json();
        if (!json || json.service !== "meteorpay-api") continue;
        MP.apiBase = base;
        MP.health = json;
        MP.remote = true;
        return true;
      } catch (e) {
        /* try the next candidate */
      } finally {
        t.done();
      }
    }
    return false;
  }

  let recoveryTimer = null;
  function startRecoveryWatch() {
    if (recoveryTimer) return;
    recoveryTimer = setInterval(async () => {
      if (!MP.offline) return;
      if (!(await probe())) return;
      MP.offline = false;
      let restored = false;
      if (MP.token) {
        try {
          await MP.refresh();
          restored = true;
        } catch (e) {
          MP.clearToken();
        }
      }
      try {
        if (restored && typeof MP.go === "function" && MP.state.loggedIn && (!MP.ui || !MP.ui.stack || !MP.ui.stack.length)) {
          MP.ui.stack = ["home"];
          MP.go("home");
        } else if (typeof MP.render === "function") {
          MP.render(true);
        }
        if (typeof MP.toast === "function") MP.toast("Connection restored");
      } catch (e) {
        /* UI not ready yet */
      }
    }, 12000);
  }

  MP.ready = (async function () {
    for (let attempt = 0; attempt < 5; attempt++) {
      if (await probe()) {
        MP.offline = false;
        if (MP.token) {
          try {
            await MP.refresh();
          } catch (e) {
            MP.clearToken();
          }
        }
        startRecoveryWatch();
        return true;
      }
      if (attempt < 4) await sleep(1000 + attempt * 1000);
    }
    MP.offline = true;
    startRecoveryWatch();
    return false;
  })();

  /* ---------------- small helpers used by the screens ---------------- */
  MP.pendingCount = function () {
    return (MP.state.transactions || []).filter(function (t) {
      return t.status === "pending";
    }).length;
  };
})();
