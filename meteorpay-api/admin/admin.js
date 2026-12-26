/* X Pay back office — vanilla JS, no build step. */
(function () {
  "use strict";

  const DEFAULT_API = "/api/admin";
  const TOKEN_KEY = "mp_admin_token";
  const WHO_KEY = "mp_admin_who";

  /** Where the API lives. Same origin by default; resolved at boot. */
  let API = DEFAULT_API;

  /**
   * Find the API. Served by the API itself (the normal case) a relative path just
   * works. When the panel is opened from file:// or a separate static host (Live
   * Server, `npx serve admin`, ...) a relative path cannot reach the backend, so
   * probe the usual local addresses and use the first one that answers.
   * Override with ?api=http://host:port/api or window.MP_ADMIN_API.
   */
  async function resolveApi() {
    const params = new URLSearchParams(location.search);
    const localPage =
      location.protocol === "file:" ||
      location.hostname === "localhost" ||
      location.hostname === "127.0.0.1";
    // Only trust a ?api= override on a local/dev page; on a real origin it could
    // send an admin password and token to an attacker-chosen host. Split-host
    // deployments set window.MP_ADMIN_API in their own script instead.
    const explicit = (localPage ? params.get("api") : "") || window.MP_ADMIN_API || "";
    const bases = [];
    const push = (u) => {
      const base = String(u || "").replace(/\/+$/, "");
      if (base && !bases.includes(base)) bases.push(base);
    };

    if (explicit) push(explicit);
    if (location.protocol === "http:" || location.protocol === "https:") push("/api");
    if (localPage) push("http://127.0.0.1:4000/api", "http://localhost:4000/api");

    for (const base of bases) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 2500);
        const res = await fetch(base + "/health", { signal: ctrl.signal, cache: "no-store" });
        clearTimeout(timer);
        if (!res.ok) continue;
        const json = await res.json().catch(() => null);
        if (json && json.service === "meteorpay-api") return base + "/admin";
      } catch {
        /* try the next candidate */
      }
    }
    return DEFAULT_API;
  }

  /** Human-friendly hint about where the panel is and where it expects the API. */
  function apiHint() {
    if (/^https?:\/\//.test(API)) return API;
    return (location.origin === "null" ? "http://127.0.0.1:4000" : location.origin) + API;
  }

  function unreachable(err) {
    const where = apiHint();
    const how = location.protocol === "file:"
      ? "Open http://127.0.0.1:4000/admin instead of the file directly."
      : "Start it with `npm start` in the meteorpay-api folder.";
    return new Error(`Cannot reach the API at ${where}. ${how} (${err && err.message ? err.message : "network error"})`);
  }

  const S = {
    token: localStorage.getItem(TOKEN_KEY) || "",
    admin: JSON.parse(localStorage.getItem(WHO_KEY) || "null"),
    view: "overview",
    params: {},
    data: {},
    modal: "",
    loading: false,
    filters: { orderStatus: "", orderType: "", orderQuery: "", userQuery: "", userRole: "", userStatus: "", userKyc: "", userOffset: 0 },
    tab: "orders",
  };

  const root = document.getElementById("root");
  const toasts = document.getElementById("toasts");

  /* ---------------- helpers ---------------- */
  const esc = (v) =>
    String(v === undefined || v === null ? "" : v).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]));

  const inr = (paise, dec = 2) =>
    (Number(paise || 0) / 100).toLocaleString("en-IN", {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    });

  const usdt = (micro, dec = 2) =>
    (Number(micro || 0) / 1e6).toLocaleString("en-IN", {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    });

  const compact = (n) => {
    const v = Number(n || 0);
    if (Math.abs(v) >= 1e7) return (v / 1e7).toFixed(2) + " Cr";
    if (Math.abs(v) >= 1e5) return (v / 1e5).toFixed(2) + " L";
    if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1) + "k";
    return String(v);
  };

  const dt = (ts) => {
    if (!ts) return "—";
    const d = new Date(Number(ts));
    return d.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const initials = (name) =>
    esc(
      String(name || "MP")
        .split(" ")
        .map((s) => s[0] || "")
        .slice(0, 2)
        .join("")
        .toUpperCase()
    );

  const STATUS_CLASS = {
    completed: "success",
    success: "success",
    approved: "success",
    active: "success",
    under_review: "pending",
    awaiting_payment: "pending",
    pending: "pending",
    processing: "pending",
    open: "pending",
    rejected: "failed",
    failed: "failed",
    frozen: "failed",
    expired: "gray",
    closed: "gray",
    none: "gray",
  };

  const badge = (value, label) =>
    `<span class="badge ${STATUS_CLASS[value] || "gray"}">${esc(label || String(value).replace(/_/g, " "))}</span>`;

  const roleBadge = (role) =>
    role === "user" ? `<span class="badge gray">user</span>` : `<span class="badge admin">${esc(role)}</span>`;

  function toast(message, isError) {
    const el = document.createElement("div");
    el.className = "toast" + (isError ? " err" : "");
    el.textContent = message;
    toasts.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  /* ---------------- api ---------------- */
  async function api(path, opts = {}) {
    let res;
    try {
      res = await fetch(API + path, {
        method: opts.method || "GET",
        headers: {
          "Content-Type": "application/json",
          ...(S.token ? { Authorization: "Bearer " + S.token } : {}),
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
    } catch (err) {
      throw unreachable(err);
    }

    let json = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }

    if (res.status === 401) {
      signOut(true);
      throw new Error("Session expired. Please sign in again.");
    }
    if (!res.ok) {
      throw new Error((json && json.error && json.error.message) || "Request failed (" + res.status + ")");
    }
    return json;
  }

  /** Fetch a CSV with the auth header and hand it to the browser as a file. */
  async function download(path, filename) {
    let res;
    try {
      res = await fetch(API + path, { headers: S.token ? { Authorization: "Bearer " + S.token } : {} });
    } catch (err) {
      throw unreachable(err);
    }
    if (!res.ok) {
      let message = "Export failed (" + res.status + ")";
      try {
        const json = await res.json();
        if (json && json.error && json.error.message) message = json.error.message;
      } catch {
        /* keep the status message */
      }
      if (res.status === 401) signOut(true);
      throw new Error(message);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function signOut(silent) {
    S.token = "";
    S.admin = null;
    S.view = "overview";
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(WHO_KEY);
    if (!silent) toast("Signed out");
    render();
  }

  /* ---------------- routing ---------------- */
  async function go(view, params = {}) {
    S.view = view;
    S.params = params;
    S.modal = "";
    if (!S.token) return render();
    render(true);
    try {
      await load();
      // Keep the sidebar counters honest after acting on another screen.
      if (S.view !== "overview" && S.data.overview) S.data.overview = await api("/overview");
    } catch (err) {
      toast(err.message, true);
    }
    render();
  }

  async function load() {
    switch (S.view) {
      case "overview":
        S.data.overview = await api("/overview");
        break;
      case "orders":
        S.data.orders = await api(
          "/orders?" +
            new URLSearchParams({
              ...(S.filters.orderStatus ? { status: S.filters.orderStatus } : {}),
              ...(S.filters.orderType ? { type: S.filters.orderType } : {}),
              ...(S.filters.orderQuery ? { q: S.filters.orderQuery } : {}),
            })
        );
        break;
      case "users":
        S.data.users = await api(
          "/users?" +
            new URLSearchParams({
              ...(S.filters.userQuery ? { q: S.filters.userQuery } : {}),
              ...(S.filters.userRole ? { role: S.filters.userRole } : {}),
              ...(S.filters.userStatus ? { status: S.filters.userStatus } : {}),
              ...(S.filters.userKyc ? { kyc: S.filters.userKyc } : {}),
              limit: "50",
              offset: String(S.filters.userOffset || 0),
            })
        );
        break;
      case "user":
        S.data.user = await api("/users/" + encodeURIComponent(S.params.id));
        break;
      case "resets":
        S.data.resets = await api("/password-resets");
        break;
      case "reconciliation":
        S.data.reconciliation = await api("/reconciliation");
        break;
      case "staff":
        S.data.staff = await api("/staff");
        break;
      case "ledger":
        S.data.ledger = await api("/ledger");
        break;
      case "adjustments":
        S.data.adjustments = await api("/adjustments");
        break;
      case "settings":
        S.data.settings = await api("/settings");
        break;
      case "support":
        S.data.support = await api("/support/tickets");
        break;
      case "ticket":
        S.data.ticket = await api("/support/tickets/" + Number(S.params.id));
        break;
      case "audit":
        S.data.audit = await api("/audit");
        break;
      default:
        break;
    }
  }

  /* ---------------- shell ---------------- */
  const NAV = [
    ["overview", "◈", "Overview", ["admin", "finance", "support"]],
    ["orders", "▤", "Orders", ["admin", "finance", "support"]],
    ["users", "◉", "Users", ["admin", "finance", "support"]],
    ["resets", "⟳", "Password resets", ["admin"]],
    ["ledger", "≡", "Ledger", ["admin", "finance"]],
    ["reconciliation", "⚖", "Reconciliation", ["admin", "finance"]],
    ["adjustments", "⇄", "Adjustments", ["admin", "finance"]],
    ["staff", "⚑", "Staff", ["admin"]],
    ["support", "✉", "Support", ["admin", "support"]],
    ["settings", "⚙", "Settings", ["admin"]],
    ["audit", "☰", "Audit log", ["admin"]],
  ];

  const role = () => (S.admin && S.admin.role) || "support";
  const can = (roles) => roles.includes(role());

  function shell(content) {
    const pending = S.data.overview ? S.data.overview.orders.pending : 0;
    const resets = S.data.overview ? S.data.overview.passwordResets || 0 : 0;
    return `
      <div class="shell">
        <aside class="sidebar">
          <div class="brand">
            <div class="dot">X</div>
            <div><b>X Pay</b><span>Back office</span></div>
          </div>
          <nav class="nav">
            ${NAV.filter(([, , , roles]) => can(roles)).map(
              ([id, ico, label]) => `
              <button data-act="nav" data-view="${id}" class="${S.view === id ? "active" : ""}">
                <span class="ico">${ico}</span>${label}
                ${id === "orders" && pending ? `<span class="pill">${pending}</span>` : ""}
                ${id === "resets" && resets ? `<span class="pill">${resets}</span>` : ""}
              </button>`
            ).join("")}
          </nav>
          <div class="foot">
            Ledger must always balance.<br />
            Maker-checker is enforced on adjustments.
          </div>
        </aside>
        <div class="main">
          <header class="topbar">
            <h2>${esc(title())}</h2>
            <div class="spacer"></div>
            <div class="who">
              <span>${esc((S.admin && S.admin.name) || "Admin")}</span>
              <span class="badge admin">${esc((S.admin && S.admin.role) || "admin")}</span>
              <div class="av">${initials(S.admin && S.admin.name)}</div>
            </div>
            <button class="btn sm" data-act="logout">Sign out</button>
          </header>
          <div class="content">${content}</div>
        </div>
      </div>
      ${S.modal}`;
  }

  function title() {
    const map = {
      overview: "Overview",
      orders: "Orders & settlement",
      users: "Users",
      resets: "Password resets",
      user: "User detail",
      ledger: "Ledger",
      reconciliation: "Reconciliation",
      adjustments: "Manual adjustments",
      staff: "Staff & permissions",
      support: "Support inbox",
      ticket: "Ticket",
      settings: "Platform settings",
      audit: "Audit log",
    };
    return map[S.view] || "Back office";
  }

  /* ---------------- login ---------------- */
  function loginView() {
    return `
      <div class="login-wrap">
        <div class="login-card">
          <div class="login-logo"><div class="dot">X</div> X Pay</div>
          <h1>Back office</h1>
          <p class="sub">Operations, settlement and risk console. Sign in with your back-office account.</p>
          <form id="loginForm">
            <div class="field">
              <label>Mobile number</label>
              <input class="input" id="loginPhone" inputmode="numeric" maxlength="10" autocomplete="username" />
            </div>
            <div class="field">
              <label>Password</label>
              <input class="input" id="loginPassword" type="password" autocomplete="current-password" />
            </div>
            <button class="btn primary block mt8" type="submit">Sign in</button>
          </form>
          <div class="divider"></div>
          <div class="small muted">Accounts are provisioned by an administrator. Contact the owner if you need access.</div>
          <div class="small muted mt8">API: <span class="mono">${esc(apiHint())}</span></div>
          ${
            location.protocol === "file:"
              ? `<div class="small mt8" style="color:#b42318">Opened from a local file. Start the server and use <b>http://127.0.0.1:4000/admin</b>.</div>`
              : ""
          }
        </div>
      </div>`;
  }

  /* ---------------- overview ---------------- */
  function overviewView() {
    const d = S.data.overview;
    if (!d) return `<div class="empty">Loading…</div>`;

    const pending = d.orders.pending;
    const health = d.ledgerImbalance === 0;

    return `
      <div class="grid c4">
        <div class="card stat">
          <div class="label">Users</div>
          <div class="value">${d.users.total}</div>
          <div class="hint">${d.users.frozen} frozen · ${d.users.kycPending} KYC pending</div>
        </div>
        <div class="card stat">
          <div class="label">Pending orders</div>
          <div class="value">${pending}</div>
          <div class="hint">Awaiting review or settlement</div>
        </div>
        <div class="card stat">
          <div class="label">24h volume</div>
          <div class="value">₹${compact(d.today.volume / 100)}</div>
          <div class="hint">Fees ₹${compact(d.today.fees / 100)}</div>
        </div>
        <div class="card stat">
          <div class="label">Customer liabilities</div>
          <div class="value">₹${compact(d.liabilities.rp / 100)}</div>
          <div class="hint">${usdt(d.liabilities.usdt)} USDT held</div>
        </div>
      </div>

      <div class="grid c2 mt16">
        <div class="card pad">
          <h3>Ledger health</h3>
          <div class="row">
            <div class="grow">
              <div style="font-size:22px;font-weight:750;letter-spacing:-0.02em;color:${health ? "var(--green)" : "var(--red)"}">
                ${health ? "Balanced" : "IMBALANCE"}
              </div>
              <div class="small muted mt8">Sum of all postings: ${d.ledgerImbalance}</div>
            </div>
            <button class="btn" data-act="nav" data-view="ledger">Open ledger</button>
          </div>
          <div class="divider"></div>
          <div class="legend">
            <span><i style="background:#4b5bff"></i>Auto-settle ${d.settings.autoSettleSeconds}s</span>
            <span><i style="background:#12a150"></i>Rate ₹${inr(d.settings.rateUsdt)} / USDT</span>
            <span><i style="background:${d.settings.maintenance ? "#d92d20" : "#c9cde0"}"></i>Maintenance ${d.settings.maintenance ? "ON" : "off"}</span>
          </div>
        </div>

        <div class="card pad">
          <h3>Order pipeline</h3>
          <div class="kv"><span class="k">Under review</span><span class="v">${d.orders.byStatus.under_review || 0}</span></div>
          <div class="kv"><span class="k">Pending / processing</span><span class="v">${(d.orders.byStatus.pending || 0) + (d.orders.byStatus.processing || 0)}</span></div>
          <div class="kv"><span class="k">Completed</span><span class="v">${d.orders.byStatus.completed || 0}</span></div>
          <div class="kv"><span class="k">Rejected</span><span class="v">${d.orders.byStatus.rejected || 0}</span></div>
          <div class="divider"></div>
          <div class="row end"><button class="btn primary sm" data-act="nav" data-view="orders">Review queue</button></div>
        </div>
      </div>

      <div class="card mt16">
        <div class="row" style="padding:16px 18px 6px">
          <h3 style="margin:0">Latest orders</h3>
          <div class="grow"></div>
          <button class="btn sm" data-act="nav" data-view="orders">View all</button>
        </div>
        <table>
          <thead><tr><th>Order</th><th>User</th><th>Type</th><th class="right">Amount</th><th>Status</th><th>Created</th><th></th></tr></thead>
          <tbody>
            ${
              d.recentOrders.length
                ? d.recentOrders
                    .map(
                      (o) => `
              <tr>
                <td class="mono">${esc(o.id)}</td>
                <td>${esc(o.user)}<div class="small muted">${esc(o.phone)}</div></td>
                <td>${esc(o.type)}</td>
                <td class="right mono">${o.currency === "USDT" ? usdt(o.amount) + " USDT" : "₹" + inr(o.amount)}</td>
                <td>${badge(o.status)}</td>
                <td class="nowrap muted">${dt(o.createdAt)}</td>
                <td class="right"><button class="btn sm" data-act="nav" data-view="orders">Open</button></td>
              </tr>`
                    )
                    .join("")
                : `<tr><td colspan="7" class="empty">No orders yet</td></tr>`
            }
          </tbody>
        </table>
      </div>

      <div class="card mt16">
        <div class="row" style="padding:16px 18px 6px">
          <h3 style="margin:0">Recent activity</h3>
          <div class="grow"></div>
          <button class="btn sm" data-act="nav" data-view="audit">Audit log</button>
        </div>
        <table>
          <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th></tr></thead>
          <tbody>
            ${
              d.recentAudit.length
                ? d.recentAudit
                    .map(
                      (a) => `
              <tr>
                <td class="nowrap muted">${dt(a.created_at)}</td>
                <td class="mono">${esc(a.actor)}</td>
                <td>${esc(a.action)}</td>
                <td class="mono muted">${esc(a.target || "—")}</td>
              </tr>`
                    )
                    .join("")
                : `<tr><td colspan="4" class="empty">No activity</td></tr>`
            }
          </tbody>
        </table>
      </div>`;
  }

  /* ---------------- orders ---------------- */
  function ordersView() {
    const list = (S.data.orders && S.data.orders.orders) || [];
    const statuses = ["", "under_review", "pending", "processing", "completed", "rejected"];
    const types = ["", "buy", "sell", "recharge", "withdraw"];

    return `
      <div class="card pad">
        <form id="orderFilter" class="toolbar">
          <select class="input" id="fStatus">
            ${statuses.map((s) => `<option value="${s}" ${S.filters.orderStatus === s ? "selected" : ""}>${s ? s.replace(/_/g, " ") : "All statuses"}</option>`).join("")}
          </select>
          <select class="input" id="fType">
            ${types.map((t) => `<option value="${t}" ${S.filters.orderType === t ? "selected" : ""}>${t || "All types"}</option>`).join("")}
          </select>
          <input class="input grow" id="fQuery" placeholder="Order ID, UTR, phone or name" value="${esc(S.filters.orderQuery)}" />
          <button class="btn primary" type="submit">Filter</button>
          <button class="btn" type="button" data-act="clear-order-filters">Reset</button>
          <button class="btn" type="button" data-act="export-orders">Export CSV</button>
          <div class="grow"></div>
          <span class="small muted">${list.length} result${list.length === 1 ? "" : "s"}</span>
        </form>

        <table>
          <thead>
            <tr>
              <th>Order</th><th>User</th><th>Type</th><th class="right">Amount</th>
              <th class="right">Credit / Net</th><th>Reference</th><th>Status</th><th>Created</th><th></th>
            </tr>
          </thead>
          <tbody>
            ${
              list.length
                ? list
                    .map((o) => {
                      const pending = ["under_review", "pending", "processing", "awaiting_payment"].includes(o.status);
                      const meta = o.meta || {};
                      return `
              <tr>
                <td class="mono">${esc(o.public_id)}</td>
                <td>${
                  o.user_public_id
                    ? `<button class="link" data-act="open-user" data-id="${esc(o.user_public_id)}">${esc(o.user_name)}</button>`
                    : esc(o.user_name)
                }<div class="small muted">${esc(o.user_phone)}</div></td>
                <td>${esc(o.type)}<div class="small muted">${esc(o.method || "")}</div></td>
                <td class="right mono">${o.currency === "USDT" ? usdt(o.amount) + " USDT" : "₹" + inr(o.amount)}</td>
                <td class="right mono">${
                  o.type === "buy"
                    ? "₹" + inr(o.credit)
                    : o.fee
                    ? "fee ₹" + inr(o.fee) + "<br><span class='small muted'>net ₹" + inr(o.net) + "</span>"
                    : "—"
                }</td>
                <td class="mono small">${esc(o.utr || meta.ref || "—")}${
                  o.has_proof ? `<div class="small muted">Screenshot attached</div>` : ""
                }</td>
                <td>${badge(o.status)}</td>
                <td class="nowrap muted small">${dt(o.created_at)}</td>
                <td class="right nowrap">
                  ${
                    pending
                      ? `<button class="btn sm green" data-act="approve" data-id="${esc(o.public_id)}">Approve</button>
                         <button class="btn sm red" data-act="reject" data-id="${esc(o.public_id)}">Reject</button>`
                      : ""
                  }
                  <button class="btn sm" data-act="order-info" data-id="${esc(o.public_id)}">Details</button>
                </td>
              </tr>`;
                    })
                    .join("")
                : `<tr><td colspan="9" class="empty">No orders match these filters</td></tr>`
            }
          </tbody>
        </table>
      </div>`;
  }

  /* ---------------- users ---------------- */
  function usersView() {
    const d = S.data.users || { users: [], total: 0, counts: {}, limit: 50, offset: 0 };
    const list = d.users || [];
    const total = d.total || list.length;
    const offset = d.offset || 0;
    const counts = d.counts || {};
    const opts = (values, current, anyLabel) =>
      values
        .map((r) => `<option value="${r}" ${current === r ? "selected" : ""}>${r || anyLabel}</option>`)
        .join("");

    return `
      <div class="card pad">
        <form id="userFilter" class="toolbar">
          <input class="input grow" id="uQuery" placeholder="Search name, phone, user ID or invite code" value="${esc(S.filters.userQuery)}" />
          <select class="input" id="uRole">${opts(["", "user", "support", "finance", "admin"], S.filters.userRole, "Any role")}</select>
          <select class="input" id="uStatus">${opts(["", "active", "frozen", "closed"], S.filters.userStatus, "Any status")}</select>
          <select class="input" id="uKyc">${opts(["", "none", "pending", "approved", "rejected"], S.filters.userKyc, "Any KYC")}</select>
          <button class="btn primary" type="submit">Apply</button>
        </form>

        <div class="row between" style="margin:10px 0 6px">
          <div class="small muted">
            Showing ${list.length ? offset + 1 : 0}–${offset + list.length} of ${total}
            · ${counts.active || 0} active · ${counts.frozen || 0} frozen · ${counts.closed || 0} closed
            · ${counts.kycPending || 0} KYC pending
          </div>
          <button class="btn sm" data-act="export-users">Export CSV</button>
        </div>

        <table>
          <thead>
            <tr><th>User</th><th>Phone</th><th>Role</th><th class="right">RP</th><th class="right">USDT</th><th class="right">Locked</th><th class="right">Team</th><th>KYC</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            ${
              list.length
                ? list
                    .map(
                      (u) => `
              <tr>
                <td><b>${esc(u.name)}</b><div class="small muted mono">${esc(u.id)}</div></td>
                <td class="mono">${esc(u.phone)}</td>
                <td>${roleBadge(u.role)}</td>
                <td class="right mono">₹${inr(u.rp * 100)}</td>
                <td class="right mono">${usdt(u.usdt * 1e6)}</td>
                <td class="right mono">₹${inr(u.lockedRp * 100)}</td>
                <td class="right mono">${u.referrals}</td>
                <td>${badge(u.kycStatus)}</td>
                <td>${badge(u.status)}</td>
                <td class="right"><button class="btn sm" data-act="open-user" data-id="${esc(u.id)}">View</button></td>
              </tr>`
                    )
                    .join("")
                : `<tr><td colspan="10" class="empty">No users found</td></tr>`
            }
          </tbody>
        </table>

        <div class="row end mt12">
          <button class="btn sm" data-act="users-prev" ${offset <= 0 ? "disabled" : ""}>← Previous</button>
          <button class="btn sm" data-act="users-next" ${offset + list.length >= total ? "disabled" : ""}>Next →</button>
        </div>
      </div>`;
  }

  /* ---------------- password reset requests ---------------- */
  function resetsView() {
    const d = S.data.resets || { resets: [], history: [], autoApprove: false };
    const list = d.resets || [];
    const history = d.history || [];
    const auto = !!d.autoApprove;
    return `
      <div class="card pad" style="margin-bottom:16px">
        <div class="row wrap" style="gap:12px;align-items:center">
          <div class="grow" style="min-width:260px">
            <h3 style="margin:0">Password reset auto-approve: ${auto ? "ON" : "OFF"}</h3>
            <div class="small muted mt8" style="line-height:1.6">
              ${
                auto
                  ? "Every customer forgot-password request is approved automatically. No requests wait for you."
                  : "Every customer forgot-password request waits here until you approve or reject it. Nothing changes until you decide."
              }
            </div>
          </div>
          <button class="btn ${auto ? "red" : "green"}" data-act="toggle-reset-auto" data-next="${auto ? "false" : "true"}">
            ${auto ? "Turn OFF" : "Turn ON"}
          </button>
        </div>
      </div>
      <div class="card pad">
        <h3>Customer password reset requests</h3>
        <div class="small muted" style="margin:6px 0 12px;line-height:1.6">
          A customer who forgot their password picks a new one in the app; with auto-approve OFF the request waits here.
          Verify the person first (Telegram support chat from their registered number).
          Approving signs them out everywhere and switches them to the new password they chose.
        </div>
        <table>
          <thead><tr><th>Requested</th><th>Customer</th><th>Phone</th><th>Email</th><th>Account</th><th></th></tr></thead>
          <tbody>
            ${
              list.length
                ? list
                    .map(
                      (r) => `
              <tr>
                <td class="nowrap muted">${dt(r.requestedAt)}</td>
                <td><b>${esc(r.name)}</b><div class="small muted mono">${esc(r.userId)}</div></td>
                <td class="mono">${esc(r.phone)}</td>
                <td class="mono">${esc(r.email || "—")}</td>
                <td>${badge(r.userStatus)}</td>
                <td class="right nowrap">
                  <button class="btn sm green" data-act="reset-approve" data-id="${r.id}" data-name="${esc(r.name)}" data-phone="${esc(r.phone)}">Approve</button>
                  <button class="btn sm red" data-act="reset-reject" data-id="${r.id}">Reject</button>
                </td>
              </tr>`
                    )
                    .join("")
                : `<tr><td colspan="6" class="empty">No pending reset requests</td></tr>`
            }
          </tbody>
        </table>
      </div>
      <div class="card pad mt16">
        <h3>Recent password resets</h3>
        <div class="small muted" style="margin:6px 0 12px;line-height:1.6">
          Auto-approved customer requests, handled requests and admin-initiated resets from a user page.
        </div>
        <table>
          <thead><tr><th>Requested</th><th>Customer</th><th>Phone</th><th>Email</th><th>Status</th><th>Handled by</th><th>Decided</th></tr></thead>
          <tbody>
            ${
              history.length
                ? history
                    .map(
                      (r) => `
              <tr>
                <td class="nowrap muted">${dt(r.requestedAt)}</td>
                <td><b>${esc(r.name)}</b><div class="small muted mono">${esc(r.userId)}</div></td>
                <td class="mono">${esc(r.phone)}</td>
                <td class="mono">${esc(r.email || "—")}</td>
                <td>${badge(r.status)}</td>
                <td class="mono small">${esc(r.decidedBy === "auto:email" ? "Auto (email match)" : r.decidedBy === "auto:setting" ? "Auto (auto-approve ON)" : r.decidedBy || "—")}</td>
                <td class="nowrap muted">${dt(r.decidedAt)}</td>
              </tr>`
                    )
                    .join("")
                : `<tr><td colspan="7" class="empty">No password resets yet</td></tr>`
            }
          </tbody>
        </table>
      </div>`;
  }

  function userView() {
    const d = S.data.user;
    if (!d) return `<div class="empty">Loading…</div>`;
    const u = d.user;
    const s = d.orderStats || {};
    const admin = can(["admin"]);
    const finance = can(["admin", "finance"]);
    const sessions = d.sessions || [];
    const notes = d.notes || [];
    const postings = d.ledger || [];

    return `
      <div class="row wrap" style="margin-bottom:14px">
        <button class="btn sm" data-act="nav" data-view="users">← All users</button>
        <div class="grow"></div>
        ${
          finance && u.status === "active"
            ? `<button class="btn sm red" data-act="user-status" data-id="${esc(u.id)}" data-status="frozen">Freeze</button>`
            : ""
        }
        ${
          finance && u.status === "frozen"
            ? `<button class="btn sm green" data-act="user-status" data-id="${esc(u.id)}" data-status="active">Unfreeze</button>`
            : ""
        }
        ${
          admin && u.status !== "closed"
            ? `<button class="btn sm" data-act="user-status" data-id="${esc(u.id)}" data-status="closed">Close account</button>`
            : ""
        }
        ${admin ? `<button class="btn sm" data-act="user-password" data-id="${esc(u.id)}">Reset password</button>` : ""}
        ${admin ? `<button class="btn sm" data-act="user-profile" data-id="${esc(u.id)}">Edit profile</button>` : ""}
        ${finance ? `<button class="btn sm" data-act="user-notify" data-id="${esc(u.id)}">Notify</button>` : ""}
        ${finance ? `<button class="btn sm" data-act="user-logout" data-id="${esc(u.id)}">Force logout</button>` : ""}
      </div>

      <div class="grid c4">
        <div class="card stat"><div class="label">RP balance</div><div class="value">₹${inr(d.balances.rp * 100)}</div><div class="hint">${inr(d.balances.lockedRp * 100)} locked</div></div>
        <div class="card stat"><div class="label">USDT</div><div class="value">${usdt(d.balances.usdt * 1e6)}</div><div class="hint">on platform</div></div>
        <div class="card stat"><div class="label">Orders</div><div class="value">${s.total || 0}</div><div class="hint">${s.open || 0} open · ${s.rejected || 0} rejected</div></div>
        <div class="card stat"><div class="label">Team</div><div class="value">${d.team.total}</div><div class="hint">${d.team.levels[1]}/${d.team.levels[2]}/${d.team.levels[3]} by level</div></div>
      </div>

      <div class="grid c2 mt16">
        <div class="card pad">
          <div class="row between"><h3 style="margin:0">Profile</h3>${roleBadge(u.role)}</div>
          <div class="kv"><span class="k">Name</span><span class="v">${esc(u.name)}</span></div>
          <div class="kv"><span class="k">User ID</span><span class="v mono">${esc(u.id)}</span></div>
          <div class="kv"><span class="k">Phone</span><span class="v mono">${esc(u.phone)}</span></div>
          <div class="kv"><span class="k">Email</span><span class="v">${esc(u.email || "—")}</span></div>
          <div class="kv"><span class="k">Invite code</span><span class="v mono">${esc(u.inviteCode)}</span></div>
          <div class="kv"><span class="k">VIP</span><span class="v">Level ${esc(u.vip)}</span></div>
          <div class="kv"><span class="k">Status</span><span class="v">${badge(u.status)}</span></div>
          ${u.statusReason ? `<div class="kv"><span class="k">Status note</span><span class="v">${esc(u.statusReason)}</span></div>` : ""}
          <div class="kv"><span class="k">Joined</span><span class="v">${esc(u.joined)}</span></div>
          <div class="kv"><span class="k">Last login</span><span class="v">${u.lastLoginAt ? dt(u.lastLoginAt) : "—"}</span></div>
          <div class="kv"><span class="k">Withdraw limit</span><span class="v">${d.limits && d.limits.withdrawDailyLimit !== undefined ? "₹" + inr(d.limits.withdrawDailyLimit) : "platform default"}</span></div>
          <div class="divider"></div>
          <div class="row wrap">
            <span class="small muted grow">KYC: ${badge(u.kycStatus)}</span>
            ${
              finance
                ? `<button class="btn sm green" data-act="kyc" data-id="${esc(u.id)}" data-status="approved">Approve</button>
                   <button class="btn sm red" data-act="kyc" data-id="${esc(u.id)}" data-status="rejected">Reject</button>`
                : ""
            }
          </div>
          ${
            admin
              ? `<div class="row wrap mt8">
                   <button class="btn sm" data-act="user-role" data-id="${esc(u.id)}">Change role</button>
                   <button class="btn sm" data-act="user-vip" data-id="${esc(u.id)}">Set VIP</button>
                   <button class="btn sm" data-act="user-limits" data-id="${esc(u.id)}">Limits</button>
                 </div>`
              : ""
          }
        </div>

        <div class="card pad">
          <div class="row between">
            <h3 style="margin:0">Payout accounts</h3>
            ${
              finance && u.status !== "closed"
                ? `<button class="btn sm primary" data-act="user-payout" data-id="${esc(u.id)}">Send payout</button>`
                : ""
            }
          </div>
          ${
            d.cards.length
              ? d.cards
                  .map((c) =>
                    c.kind === "upi"
                      ? `<div class="kv"><span class="k">UPI · ${esc(c.holder || "—")}</span><span class="v mono">${esc(c.upi)}${c.status && c.status !== "active" ? " " + badge(c.status) : ""}</span></div>`
                      : `<div class="kv"><span class="k">${esc(c.bank || "Bank")} · ${esc(c.holder || "—")}</span><span class="v mono">A/c ${esc(c.account_no || "****" + (c.number || ""))}${c.status && c.status !== "active" ? " " + badge(c.status) : ""}</span></div>
                         <div class="kv"><span class="k">IFSC</span><span class="v mono">${esc(c.ifsc || "—")}</span></div>`
                  )
                  .join("")
              : `<div class="small muted">No payout accounts on file.</div>`
          }
          <div class="divider"></div>
          <h3>KYC documents</h3>
          ${
            (d.kycDocs || []).length
              ? d.kycDocs
                  .map(
                    (k) => `<div class="kv"><span class="k">${esc(k.kind)} · ${esc(k.file_name || "file")}</span><span class="v">${badge(k.status)}${
                      k.has_file ? ` <button class="btn sm" data-act="kyc-doc" data-id="${k.id}">View</button>` : ""
                    }</span></div>`
                  )
                  .join("")
              : `<div class="small muted">No documents submitted.</div>`
          }
          <div class="divider"></div>
          <h3>Team members</h3>
          ${
            d.team.members.length
              ? d.team.members
                  .slice(0, 8)
                  .map(
                    (m) => `<div class="kv"><span class="k">L${m.level} · ${esc(m.name)}</span><span class="v mono">₹${inr(m.earned * 100)}</span></div>`
                  )
                  .join("")
              : `<div class="small muted">No referrals yet.</div>`
          }
        </div>
      </div>

      <div class="grid c2 mt16">
        <div class="card pad">
          <div class="row between"><h3 style="margin:0">Active sessions</h3><span class="chip">${sessions.length}</span></div>
          <div class="small muted" style="margin:6px 0 10px">Sign-ins that can still act as this user.</div>
          ${
            sessions.length
              ? sessions
                  .map(
                    (x) => `<div class="kv"><span class="k">${esc(x.device || "device")}<div class="small muted">${esc(x.ip || "unknown IP")}</div></span><span class="v small muted">${dt(x.created_at)}</span></div>`
                  )
                  .join("")
              : `<div class="small muted">No active sessions.</div>`
          }
        </div>

        <div class="card pad">
          <h3>Internal notes</h3>
          <div class="small muted" style="margin:6px 0 10px">Visible to staff only. Never shown in the app.</div>
          <form id="noteForm" class="row" data-id="${esc(u.id)}">
            <input class="input grow" id="noteBody" placeholder="KYC call, risk review, customer request…" maxlength="1000" />
            <button class="btn primary" type="submit">Add</button>
          </form>
          <div class="mt12">
            ${
              notes.length
                ? notes
                    .map(
                      (n) => `<div class="kv"><span class="k" style="max-width:60%">${esc(n.body)}</span><span class="v small muted">${esc(n.author)}<br>${dt(n.created_at)}</span></div>`
                    )
                    .join("")
                : `<div class="small muted">No notes yet.</div>`
            }
          </div>
        </div>
      </div>

      <div class="card mt16">
        <div class="row between" style="padding:16px 18px 6px">
          <h3 style="margin:0">Account ledger</h3>
          <span class="small muted">postings that touch this user</span>
        </div>
        <table>
          <thead><tr><th>#</th><th>When</th><th>Account</th><th>Journal</th><th class="right">Amount</th></tr></thead>
          <tbody>
            ${
              postings.length
                ? postings
                    .map(
                      (l) => `
              <tr>
                <td class="mono">${l.id}</td>
                <td class="muted nowrap">${dt(l.created_at)}</td>
                <td class="mono small">${esc(l.code)}</td>
                <td>${esc(l.journal_kind)}${l.memo ? `<div class="small muted">${esc(l.memo)}</div>` : ""}</td>
                <td class="right mono" style="color:${l.amount > 0 ? "var(--green)" : "var(--red)"}">${l.currency === "USDT" ? usdt(l.amount, 6) + " USDT" : "₹" + inr(l.amount)}</td>
              </tr>`
                    )
                    .join("")
                : `<tr><td colspan="5" class="empty">No ledger entries</td></tr>`
            }
          </tbody>
        </table>
      </div>

      <div class="card mt16">
        <div class="row" style="padding:16px 18px 6px"><h3 style="margin:0">Recent orders</h3></div>
        <table>
          <thead><tr><th>Order</th><th>Type</th><th class="right">Amount</th><th>Status</th><th>Created</th></tr></thead>
          <tbody>
            ${
              d.orders.length
                ? d.orders
                    .map(
                      (o) => `
              <tr>
                <td class="mono">${esc(o.id)}</td>
                <td>${esc(o.type)}</td>
                <td class="right mono">${o.currency === "USDT" ? usdt(o.amount * 1e6) + " USDT" : "₹" + inr(o.amount * 100)}</td>
                <td>${badge(o.status)}</td>
                <td class="muted nowrap">${dt(o.createdAt)}</td>
              </tr>`
                    )
                    .join("")
                : `<tr><td colspan="5" class="empty">No orders</td></tr>`
            }
          </tbody>
        </table>
      </div>

      ${
        finance
          ? `<div class="card mt16 pad">
        <h3>Manual ledger adjustment</h3>
        <div class="small muted" style="margin-bottom:12px">
          Positive amount credits the user, negative debits. A second approver must confirm (maker-checker).
        </div>
        <form id="adjustForm" class="row" data-user="${esc(u.id)}">
          <select class="input" id="adjCurrency" style="max-width:120px">
            <option value="INR">INR</option>
            <option value="USDT">USDT</option>
          </select>
          <input class="input" id="adjAmount" placeholder="Amount in minor units (paise / micro)" style="max-width:320px" />
          <input class="input grow" id="adjReason" placeholder="Reason (required)" />
          <button class="btn primary" type="submit">Request</button>
        </form>
      </div>`
          : ""
      }`;
  }

  /* ---------------- ledger ---------------- */
  function ledgerView() {
    const d = S.data.ledger;
    if (!d) return `<div class="empty">Loading…</div>`;
    const tb = d.trialBalance;

    return `
      <div class="grid c3">
        <div class="card stat">
          <div class="label">Journal entries</div>
          <div class="value">${tb.length}</div>
          <div class="hint">accounts with postings</div>
        </div>
        <div class="card stat">
          <div class="label">Global imbalance</div>
          <div class="value" style="color:${d.imbalance === 0 ? "var(--green)" : "var(--red)"}">${d.imbalance}</div>
          <div class="hint">must always be 0</div>
        </div>
        <div class="card stat">
          <div class="label">Recent journals</div>
          <div class="value">${d.journals.length}</div>
          <div class="hint">last 60 movements</div>
        </div>
      </div>

      <div class="card mt16">
        <div class="row" style="padding:16px 18px 6px"><h3 style="margin:0">Trial balance</h3></div>
        <table>
          <thead><tr><th>Account</th><th>Kind</th><th>Currency</th><th class="right">Balance</th></tr></thead>
          <tbody>
            ${tb
              .map(
                (a) => `
              <tr>
                <td class="mono">${esc(a.code)}<div class="small muted">${esc(a.label || "")}</div></td>
                <td>${esc(a.kind)}</td>
                <td>${esc(a.currency)}</td>
                <td class="right mono">${a.currency === "USDT" ? usdt(a.balance) : "₹" + inr(a.balance)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>

      <div class="card mt16">
        <div class="row" style="padding:16px 18px 6px"><h3 style="margin:0">Latest journals</h3></div>
        <table>
          <thead><tr><th>#</th><th>Reference</th><th>Kind</th><th>Memo</th><th>By</th><th class="right">Total</th><th>When</th></tr></thead>
          <tbody>
            ${d.journals
              .map(
                (j) => `
              <tr>
                <td class="mono">${j.id}</td>
                <td class="mono small">${esc(j.ref)}</td>
                <td>${esc(j.kind)}</td>
                <td class="small muted">${esc(j.memo || "—")}</td>
                <td class="mono small">${esc(j.created_by || "system")}</td>
                <td class="right mono">${inr(Math.abs(Number(j.total)) / 2)}</td>
                <td class="nowrap muted small">${dt(j.created_at)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>`;
  }

  /* ---------------- reconciliation ---------------- */
  function reconciliationView() {
    const d = S.data.reconciliation;
    if (!d) return `<div class="empty">Loading…</div>`;

    const money = (currency, minor) =>
      currency === "USDT" ? usdt(minor) + " USDT" : "₹" + inr(minor);

    return `
      <div class="grid c4">
        <div class="card stat">
          <div class="label">Ledger imbalance</div>
          <div class="value" style="color:${d.imbalance === 0 ? "var(--green)" : "var(--red)"}">${d.imbalance}</div>
          <div class="hint">must always be 0</div>
        </div>
        <div class="card stat">
          <div class="label">Open payouts</div>
          <div class="value">${d.pending.payouts.count}</div>
          <div class="hint">₹${compact(d.pending.payouts.amount)} waiting to be sent</div>
        </div>
        <div class="card stat">
          <div class="label">Open collections</div>
          <div class="value">${d.pending.collections.count}</div>
          <div class="hint">₹${compact(d.pending.collections.amount)} not yet confirmed</div>
        </div>
        <div class="card stat">
          <div class="label">Fees · last 24h</div>
          <div class="value">₹${compact(d.fees24h)}</div>
          <div class="hint">settled orders only</div>
        </div>
      </div>

      <div class="grid c2 mt16">
        <div class="card pad">
          <h3>Accounting equation</h3>
          <div class="small muted" style="margin-bottom:10px">Assets = liabilities + equity + revenue − expense</div>
          <table>
            <thead><tr><th>Currency</th><th class="right">Assets</th><th class="right">Liabilities</th><th class="right">Equity</th><th class="right">Revenue</th><th class="right">Expense</th><th class="right">Check</th></tr></thead>
            <tbody>
              ${
                d.currencies.length
                  ? d.currencies
                      .map((c) => {
                        const rhs = c.liabilities + c.equity + c.revenue - c.expense;
                        const ok = c.assets === rhs;
                        return `
                <tr>
                  <td><b>${esc(c.currency)}</b></td>
                  <td class="right mono">${money(c.currency, c.assets)}</td>
                  <td class="right mono">${money(c.currency, c.liabilities)}</td>
                  <td class="right mono">${money(c.currency, c.equity)}</td>
                  <td class="right mono">${money(c.currency, c.revenue)}</td>
                  <td class="right mono">${money(c.currency, c.expense)}</td>
                  <td class="right">${ok ? badge("approved", "balanced") : badge("rejected", "off")}</td>
                </tr>`;
                      })
                      .join("")
                  : `<tr><td colspan="7" class="empty">No postings yet</td></tr>`
              }
            </tbody>
          </table>
        </div>

        <div class="card pad">
          <h3>Customer funds held</h3>
          <div class="small muted" style="margin-bottom:10px">What the platform owes users, split by spendable and locked.</div>
          ${
            d.customerFunds.length
              ? d.customerFunds
                  .map(
                    (f) => `
            <div class="kv"><span class="k">${esc(f.currency)} available</span><span class="v mono">${money(f.currency, f.available)}</span></div>
            <div class="kv"><span class="k">${esc(f.currency)} locked in orders</span><span class="v mono">${money(f.currency, f.locked)}</span></div>`
                  )
                  .join("")
              : `<div class="small muted">No customer balances.</div>`
          }
          <div class="divider"></div>
          <div class="row between">
            <div class="small muted">Open payout requests must be funded from platform assets.</div>
            <button class="btn sm" data-act="nav" data-view="ledger">Open ledger</button>
          </div>
        </div>
      </div>

      <div class="card mt16">
        <div class="row" style="padding:16px 18px 6px">
          <h3 style="margin:0">All accounts</h3>
          <div class="grow"></div>
          <span class="small muted">signed balances by account</span>
        </div>
        <table>
          <thead><tr><th>Account</th><th>Kind</th><th>Currency</th><th class="right">Balance</th></tr></thead>
          <tbody>
            ${d.accounts
              .map(
                (a) => `
              <tr>
                <td class="mono">${esc(a.code)}<div class="small muted">${esc(a.label || "")}</div></td>
                <td>${esc(a.kind)}</td>
                <td>${esc(a.currency)}</td>
                <td class="right mono">${money(a.currency, a.balance)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>`;
  }

  /* ---------------- staff ---------------- */
  const ROLE_HELP = {
    admin: "Full access: users, money, settings, staff and audit.",
    finance: "Settlement, ledgers, adjustments and account holds. No settings or staff edits.",
    support: "Read-only customer care: tickets, users and orders. No money movement.",
  };

  function staffView() {
    const list = (S.data.staff && S.data.staff.staff) || [];
    return `
      <div class="grid c2">
        <div class="card pad">
          <h3>Create staff account</h3>
          <div class="small muted" style="margin-bottom:12px">Use a personal number and a long password. Staff can sign in at /admin.</div>
          <form id="staffForm">
            <div class="field"><label>Full name</label><input class="input" id="staffName" placeholder="Neha Verma" maxlength="60" /></div>
            <div class="field"><label>Mobile number</label><input class="input" id="staffPhone" inputmode="numeric" maxlength="10" placeholder="9876500000" /></div>
            <div class="field"><label>Password (10+ characters)</label><input class="input" id="staffPassword" type="text" placeholder="long unique password" /></div>
            <div class="field">
              <label>Role</label>
              <select class="input" id="staffRole">
                <option value="support">Support — customer care only</option>
                <option value="finance">Finance — settlement and ledgers</option>
                <option value="admin">Admin — full access</option>
              </select>
            </div>
            <button class="btn primary block" type="submit">Create account</button>
          </form>
        </div>

        <div class="card pad">
          <h3>Permissions</h3>
          ${Object.entries(ROLE_HELP)
            .map(
              ([r, help]) => `
            <div class="kv"><span class="k">${roleBadge(r)}</span><span class="v small" style="max-width:62%;text-align:right;font-weight:500">${esc(help)}</span></div>`
            )
            .join("")}
          <div class="divider"></div>
          <div class="small muted">
            Every staff action is written to the audit log. Maker-checker means the person who requests an adjustment can never approve it.
          </div>
        </div>
      </div>

      <div class="card mt16">
        <div class="row" style="padding:16px 18px 6px">
          <h3 style="margin:0">Team</h3>
          <div class="grow"></div>
          <span class="small muted">${list.length} staff account${list.length === 1 ? "" : "s"}</span>
        </div>
        <table>
          <thead><tr><th>Name</th><th>Phone</th><th>Role</th><th>Status</th><th class="right">Sessions</th><th>Last login</th><th></th></tr></thead>
          <tbody>
            ${
              list.length
                ? list
                    .map((u) => {
                      const self = S.admin && S.admin.id === u.id;
                      return `
              <tr>
                <td><b>${esc(u.name)}</b><div class="small muted mono">${esc(u.id)}</div></td>
                <td class="mono">${esc(u.phone)}</td>
                <td>${roleBadge(u.role)}</td>
                <td>${badge(u.status)}</td>
                <td class="right mono">${u.sessions}</td>
                <td class="muted small nowrap">${u.lastLoginAt ? dt(u.lastLoginAt) : "—"}</td>
                <td class="right nowrap">
                  <button class="btn sm" data-act="open-user" data-id="${esc(u.id)}">View</button>
                  ${
                    !self && u.status === "active"
                      ? `<button class="btn sm red" data-act="user-status" data-id="${esc(u.id)}" data-status="frozen">Freeze</button>`
                      : ""
                  }
                  ${!self && u.status === "frozen" ? `<button class="btn sm green" data-act="user-status" data-id="${esc(u.id)}" data-status="active">Unfreeze</button>` : ""}
                </td>
              </tr>`;
                    })
                    .join("")
                : `<tr><td colspan="7" class="empty">No staff accounts</td></tr>`
            }
          </tbody>
        </table>
      </div>`;
  }

  /* ---------------- adjustments ---------------- */
  function adjustmentsView() {
    const list = (S.data.adjustments && S.data.adjustments.adjustments) || [];
    return `
      <div class="card pad">
        <div class="row" style="margin-bottom:12px">
          <div class="grow">
            <h3 style="margin:0">Adjustment requests</h3>
            <div class="small muted mt8">Every request needs a second finance/admin approver. Nothing is posted until then.</div>
          </div>
        </div>
        <table>
          <thead><tr><th>#</th><th>User</th><th>Currency</th><th class="right">Amount</th><th>Reason</th><th>Requested by</th><th>Status</th><th>When</th><th></th></tr></thead>
          <tbody>
            ${
              list.length
                ? list
                    .map((a) => {
                      const pending = a.status === "pending";
                      return `
              <tr>
                <td class="mono">${a.id}</td>
                <td>${esc(a.user_name)}<div class="small muted mono">${esc(a.user_public_id)}</div></td>
                <td>${esc(a.currency)}</td>
                <td class="right mono">${a.currency === "USDT" ? usdt(a.amount) : "₹" + inr(a.amount)}</td>
                <td class="small">${esc(a.reason)}</td>
                <td class="mono small">${esc(a.requested_by)}</td>
                <td>${badge(a.status)}</td>
                <td class="nowrap muted small">${dt(a.created_at)}</td>
                <td class="right nowrap">
                  ${
                    pending
                      ? `<button class="btn sm green" data-act="adj-approve" data-id="${a.id}">Approve</button>
                         <button class="btn sm red" data-act="adj-reject" data-id="${a.id}">Reject</button>`
                      : `<span class="small muted">${esc(a.approved_by || "—")}</span>`
                  }
                </td>
              </tr>`;
                    })
                    .join("")
                : `<tr><td colspan="9" class="empty">No adjustments requested</td></tr>`
            }
          </tbody>
        </table>
      </div>`;
  }

  /* ---------------- settings ---------------- */
  const SETTING_FIELDS = [
    ["upi_id", "UPI ID (buy payments)", "text"],
    ["upi_name", "Payee name (as on UPI ID)", "text"],
    ["rate_usdt", "USDT rate (paise)", "number"],
    ["buy_bonus_pct", "Buy bonus (%)", "number"],
    ["sell_fee_pct", "Sell fee (%)", "number"],
    ["min_buy", "Min buy (paise)", "number"],
    ["max_buy", "Max buy (paise)", "number"],
    ["min_sell", "Min sell (paise)", "number"],
    ["min_withdraw", "Min withdraw (paise)", "number"],
    ["signup_bonus", "Signup bonus (paise)", "number"],
    ["rebate_l1", "Level 1 rebate (%)", "number"],
    ["rebate_l2", "Level 2 rebate (%)", "number"],
    ["rebate_l3", "Level 3 rebate (%)", "number"],
    ["auto_settle_seconds", "Auto-settle (seconds, 0 = manual)", "number"],
    ["withdrawal_daily_limit", "Daily withdrawal cap (paise)", "number"],
    ["max_pending_orders", "Max pending orders / user", "number"],
    ["max_orders_per_hour", "Max orders / hour / user", "number"],
  ];

  function settingsView() {
    const d = S.data.settings;
    if (!d) return `<div class="empty">Loading…</div>`;
    const s = d.settings;

    return `
      <div class="card pad">
        <div class="row" style="margin-bottom:14px">
          <div class="grow">
            <h3 style="margin:0">Platform settings</h3>
            <div class="small muted mt8">Changes apply immediately to new orders. Only an admin can edit.</div>
          </div>
          <button class="btn primary" data-act="save-settings">Save changes</button>
        </div>

        <div class="settings-grid">
          ${SETTING_FIELDS.map(
            ([key, label, type]) => `
            <div class="field">
              <label>${esc(label)}</label>
              <input class="input" data-setting="${key}" type="${type}" value="${esc(s[key])}" />
            </div>`
          ).join("")}
        </div>

        <div class="divider"></div>
        <div class="row">
          <div class="grow">
            <div class="field" style="margin:0">
              <label>Maintenance mode</label>
              <select class="input" data-setting="maintenance" style="max-width:220px">
                <option value="false" ${!s.maintenance ? "selected" : ""}>Off</option>
                <option value="true" ${s.maintenance ? "selected" : ""}>On</option>
              </select>
            </div>
          </div>
          <div class="grow">
            <div class="field" style="margin:0">
              <label>Support email</label>
              <input class="input" data-setting="support_email" value="${esc(s.support_email)}" />
            </div>
          </div>
        </div>

        <div class="divider"></div>
        <div class="field">
          <label>Buy payment QR (account holder's own UPI QR)</label>
          <div class="row" style="gap:14px;align-items:flex-start;flex-wrap:wrap">
            <div style="width:130px;height:130px;border:1px solid #e3e6ef;border-radius:10px;display:flex;align-items:center;justify-content:center;background:#fff;overflow:hidden">
              <img id="buyQrPreview" alt="Buy QR" src="${esc(s.buy_qr || "")}" style="max-width:100%;max-height:100%;${s.buy_qr ? "" : "display:none"}" />
              <span id="buyQrEmpty" class="small muted" style="${s.buy_qr ? "display:none" : ""}">No QR uploaded</span>
            </div>
            <div class="grow" style="min-width:240px;max-width:520px">
              <input type="hidden" data-setting="buy_qr" value="${esc(s.buy_qr || "")}" />
              <input id="buyQrFile" type="file" accept="image/png,image/jpeg,image/webp" class="input" style="padding:6px" />
              <div class="small muted mt8">Upload the receiving account's own UPI QR (from Paytm/PhonePe/GPay "Receive money"). Customers scan it and enter the amount in their UPI app. If empty, the app auto-generates the QR from the UPI ID and payee name above.</div>
              <button type="button" class="btn sm mt8" data-act="clear-buy-qr">Remove uploaded QR</button>
            </div>
          </div>
        </div>

        <div class="divider"></div>
        <div class="small muted">
          Daily newcomer rewards: ₹${s.daily_rewards.map((v) => v / 100).join(" · ₹")} ·
          Invite milestones: ${s.invite_milestones.map((m) => m.count + "→₹" + m.amount / 100).join(", ")}
        </div>
      </div>`;
  }

  /* ---------------- support ---------------- */
  function supportView() {
    const list = (S.data.support && S.data.support.tickets) || [];
    return `
      <div class="card">
        <div class="row" style="padding:16px 18px 6px"><h3 style="margin:0">Support inbox</h3></div>
        <table>
          <thead><tr><th>#</th><th>User</th><th>Subject</th><th>Messages</th><th>Status</th><th>Updated</th><th></th></tr></thead>
          <tbody>
            ${
              list.length
                ? list
                    .map(
                      (t) => `
              <tr>
                <td class="mono">${t.id}</td>
                <td>${esc(t.user_name)}<div class="small muted mono">${esc(t.user_phone)}</div></td>
                <td>${esc(t.subject || "—")}</td>
                <td class="mono">${t.messages}</td>
                <td>${badge(t.status)}</td>
                <td class="nowrap muted small">${dt(t.updated_at)}</td>
                <td class="right"><button class="btn sm" data-act="open-ticket" data-id="${t.id}">Open</button></td>
              </tr>`
                    )
                    .join("")
                : `<tr><td colspan="7" class="empty">No tickets</td></tr>`
            }
          </tbody>
        </table>
      </div>`;
  }

  function ticketView() {
    const d = S.data.ticket;
    if (!d) return `<div class="empty">Loading…</div>`;
    return `
      <div class="row" style="margin-bottom:14px">
        <button class="btn sm" data-act="nav" data-view="support">← Inbox</button>
        <div class="grow"></div>
        <button class="btn sm" data-act="close-ticket" data-id="${d.ticket.id}">Close ticket</button>
      </div>
      <div class="card pad">
        <div class="row" style="margin-bottom:12px">
          <h3 style="margin:0">Ticket #${d.ticket.id}</h3>
          <div class="grow"></div>
          ${badge(d.ticket.status)}
        </div>
        <div class="thread">
          ${d.messages
            .map(
              (m) => `
            <div class="msg ${m.sender === "user" ? "user" : m.sender === "agent" ? "agent" : "bot"}">
              <div class="small muted" style="margin-bottom:3px">${esc(m.sender)} · ${dt(m.created_at)}</div>
              ${esc(m.body)}
            </div>`
            )
            .join("")}
        </div>
        <div class="divider"></div>
        <form id="replyForm" data-id="${d.ticket.id}">
          <div class="field">
            <label>Reply as agent</label>
            <textarea class="input" id="replyBody" placeholder="Type your reply…"></textarea>
          </div>
          <div class="row end"><button class="btn primary" type="submit">Send reply</button></div>
        </form>
      </div>`;
  }

  /* ---------------- audit ---------------- */
  function auditView() {
    const list = (S.data.audit && S.data.audit.entries) || [];
    return `
      <div class="card">
        <div class="row" style="padding:16px 18px 6px"><h3 style="margin:0">Audit log</h3></div>
        <table>
          <thead><tr><th>#</th><th>When</th><th>Actor</th><th>Action</th><th>Target</th><th>Detail</th><th>IP</th></tr></thead>
          <tbody>
            ${
              list.length
                ? list
                    .map(
                      (a) => `
              <tr>
                <td class="mono">${a.id}</td>
                <td class="nowrap muted small">${dt(a.created_at)}</td>
                <td class="mono">${esc(a.actor)}</td>
                <td>${esc(a.action)}</td>
                <td class="mono muted">${esc(a.target || "—")}</td>
                <td class="small muted" style="max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.detail || "—")}</td>
                <td class="mono small">${esc(a.ip || "—")}</td>
              </tr>`
                    )
                    .join("")
                : `<tr><td colspan="7" class="empty">No audit entries</td></tr>`
            }
          </tbody>
        </table>
      </div>`;
  }

  /* ---------------- modal ---------------- */
  function openModal(html) {
    S.modal = `<div class="modal-back" data-act="modal-back"><div class="modal" data-stop="1">${html}</div></div>`;
    render();
  }

  function closeModal() {
    S.modal = "";
    render();
  }

  /* ---------------- render ---------------- */
  function render(showLoading) {
    if (!S.token) {
      root.innerHTML = loginView();
      return;
    }

    let content = "";
    if (showLoading) content = `<div class="empty">Loading…</div>`;
    else {
      switch (S.view) {
        case "overview": content = overviewView(); break;
        case "orders": content = ordersView(); break;
        case "users": content = usersView(); break;
        case "resets": content = resetsView(); break;
        case "user": content = userView(); break;
        case "ledger": content = ledgerView(); break;
        case "reconciliation": content = reconciliationView(); break;
        case "adjustments": content = adjustmentsView(); break;
        case "staff": content = staffView(); break;
        case "settings": content = settingsView(); break;
        case "support": content = supportView(); break;
        case "ticket": content = ticketView(); break;
        case "audit": content = auditView(); break;
        default: content = overviewView();
      }
    }
    root.innerHTML = shell(content);
  }

  /* ---------------- actions ---------------- */
  /** Read an image file and downscale it to a QR-sized PNG data URL. */
  function qrDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\//.test(file.type || "")) {
        reject(new Error("Choose a PNG, JPG or WebP image."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read that image."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Could not read that image."));
        img.onload = () => {
          try {
            const scale = Math.min(1, 720 / Math.max(img.width, img.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const out = canvas.toDataURL("image/png");
            if (out.length > 1_400_000) reject(new Error("QR image is too large. Crop it to just the QR and try again."));
            else resolve(out);
          } catch (err) {
            reject(err);
          }
        };
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });
  }

  document.addEventListener("click", async (e) => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const act = el.dataset.act;

    if (act === "modal-back" && e.target.dataset.act === "modal-back") return closeModal();
    if (act === "logout") return signOut();

    if (act === "copy") {
      const text = el.dataset.copy || "";
      try {
        await navigator.clipboard.writeText(text);
        toast("Copied");
      } catch (err) {
        toast("Copy failed - select the text and copy it manually", true);
      }
      return;
    }

    if (act === "nav") {
      const view = el.dataset.view;
      if (view === "orders") S.data.overview = S.data.overview;
      return go(view);
    }

    if (act === "clear-order-filters") {
      S.filters.orderStatus = "";
      S.filters.orderType = "";
      S.filters.orderQuery = "";
      return go("orders");
    }

    if (act === "open-user") return go("user", { id: el.dataset.id });
    if (act === "open-ticket") return go("ticket", { id: el.dataset.id });

    if (act === "users-prev" || act === "users-next") {
      const step = act === "users-prev" ? -50 : 50;
      S.filters.userOffset = Math.max(0, (S.filters.userOffset || 0) + step);
      return go("users");
    }

    if (act === "export-users") {
      try {
        await download("/export/users.csv", "xpay-users.csv");
        toast("Users exported");
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    if (act === "export-orders") {
      const qs = new URLSearchParams({
        ...(S.filters.orderStatus ? { status: S.filters.orderStatus } : {}),
        ...(S.filters.orderType ? { type: S.filters.orderType } : {}),
        ...(S.filters.orderQuery ? { q: S.filters.orderQuery } : {}),
      });
      try {
        await download("/export/orders.csv?" + qs, "xpay-orders.csv");
        toast("Orders exported");
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    if (act === "user-status") {
      const status = el.dataset.status;
      const id = el.dataset.id;
      if (status === "active") {
        try {
          await api("/users/" + encodeURIComponent(id) + "/status", {
            method: "POST",
            body: { status: "active" },
          });
          toast("Account reopened");
          await load();
        } catch (err) {
          toast(err.message, true);
        }
        return render();
      }
      const verb = status === "closed" ? "Close" : "Freeze";
      openModal(`
        <h3>${verb} this account</h3>
        <div class="sub">${
          status === "closed"
            ? "Closing signs the customer out and blocks all future sign-ins. Balances stay on the ledger for reporting."
            : "Freezing signs the customer out and blocks new orders. Their money stays untouched and the hold can be lifted at any time."
        }</div>
        <div class="field">
          <label>Reason (stored in the audit log and shown to the customer)</label>
          <input class="input" id="statusReason" maxlength="300" placeholder="e.g. chargeback investigation" />
        </div>
        <div class="row end">
          <button class="btn" data-act="modal-close">Cancel</button>
          <button class="btn red" data-act="do-user-status" data-id="${esc(id)}" data-status="${esc(status)}">${verb} account</button>
        </div>`);
      return;
    }

    if (act === "do-user-status") {
      const id = el.dataset.id;
      const status = el.dataset.status;
      const reason = (document.getElementById("statusReason") || {}).value || "";
      if (!reason.trim()) return toast("A reason is required", true);
      closeModal();
      try {
        await api("/users/" + encodeURIComponent(id) + "/status", {
          method: "POST",
          body: { status, reason },
        });
        toast("Account " + (status === "closed" ? "closed" : "frozen"));
        await load();
      } catch (err) {
        toast(err.message, true);
      }
      return render();
    }

    if (act === "toggle-reset-auto") {
      const next = el.dataset.next === "true";
      try {
        await api("/settings", { method: "PATCH", body: { auto_approve_password_resets: next } });
        toast(next ? "Auto-approve is ON" : "Auto-approve is OFF");
        await go("resets");
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    if (act === "reset-approve") {
      openModal(`
        <h3>Approve password reset?</h3>
        <div class="sub">${esc(el.dataset.name)} (${esc(el.dataset.phone)}) will be signed out everywhere and can then sign in with the new password they chose. Only approve after you have verified the customer.</div>
        <div class="row end">
          <button class="btn" data-act="modal-close">Cancel</button>
          <button class="btn green" data-act="do-reset-approve" data-id="${el.dataset.id}">Approve</button>
        </div>`);
      return;
    }

    if (act === "do-reset-approve") {
      closeModal();
      try {
        await api("/password-resets/" + Number(el.dataset.id) + "/approve", { method: "POST" });
        toast("Password updated — tell the customer to sign in with the new one");
        await go("resets");
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    if (act === "reset-reject") {
      try {
        await api("/password-resets/" + Number(el.dataset.id) + "/reject", { method: "POST" });
        toast("Reset request rejected — the old password still works");
        await go("resets");
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    if (act === "user-password") {
      openModal(`
        <h3>Reset password</h3>
        <div class="sub">All of this person's sessions are signed out. Leave the field empty to generate a password.</div>
        <div class="field">
          <label>New password (optional)</label>
          <input class="input" id="resetPassword" placeholder="8+ characters" autocomplete="new-password" />
        </div>
        <div class="row end">
          <button class="btn" data-act="modal-close">Cancel</button>
          <button class="btn primary" data-act="do-user-password" data-id="${esc(el.dataset.id)}">Reset password</button>
        </div>`);
      return;
    }

    if (act === "do-user-password") {
      const id = el.dataset.id;
      const password = (document.getElementById("resetPassword") || {}).value || "";
      closeModal();
      try {
        const r = await api("/users/" + encodeURIComponent(id) + "/password", {
          method: "POST",
          body: password ? { password } : {},
        });
        if (r.generated) {
          openModal(`
            <h3>Password generated</h3>
            <div class="sub">Copy it now — it is shown once and never stored in readable form.</div>
            <div class="card pad" style="box-shadow:none;background:#fbfbfe"><div class="mono" style="font-size:16px;word-break:break-all">${esc(r.password)}</div></div>
            <div class="row end mt16"><button class="btn primary" data-act="modal-close">Done</button></div>`);
          return;
        }
        toast("Password changed");
        await load();
        render();
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    if (act === "user-profile") {
      const u = (S.data.user && S.data.user.user) || {};
      openModal(`
        <h3>Edit profile</h3>
        <div class="sub">Customer-facing name and email. Phone numbers and KYC cannot be edited here.</div>
        <div class="field"><label>Full name</label><input class="input" id="profileName" maxlength="60" value="${esc(u.name)}" /></div>
        <div class="field"><label>Email</label><input class="input" id="profileEmail" maxlength="120" value="${esc(u.email || "")}" /></div>
        <div class="row end">
          <button class="btn" data-act="modal-close">Cancel</button>
          <button class="btn primary" data-act="do-user-profile" data-id="${esc(el.dataset.id)}">Save</button>
        </div>`);
      return;
    }

    if (act === "do-user-profile") {
      const name = (document.getElementById("profileName") || {}).value || "";
      const email = (document.getElementById("profileEmail") || {}).value || "";
      closeModal();
      try {
        await api("/users/" + encodeURIComponent(el.dataset.id) + "/profile", {
          method: "POST",
          body: { name, email },
        });
        toast("Profile updated");
        await load();
      } catch (err) {
        toast(err.message, true);
      }
      return render();
    }

    if (act === "user-notify") {
      openModal(`
        <h3>Send notification</h3>
        <div class="sub">Appears in the customer's notifications tab immediately.</div>
        <div class="field"><label>Title</label><input class="input" id="notifyTitle" maxlength="80" placeholder="Payout completed" /></div>
        <div class="field"><label>Message</label><textarea class="input" id="notifyBody" maxlength="500" placeholder="Your withdrawal has been sent to your bank account."></textarea></div>
        <div class="row end">
          <button class="btn" data-act="modal-close">Cancel</button>
          <button class="btn primary" data-act="do-user-notify" data-id="${esc(el.dataset.id)}">Send</button>
        </div>`);
      return;
    }

    if (act === "do-user-notify") {
      const title = (document.getElementById("notifyTitle") || {}).value || "";
      const body = (document.getElementById("notifyBody") || {}).value || "";
      closeModal();
      try {
        await api("/users/" + encodeURIComponent(el.dataset.id) + "/notify", {
          method: "POST",
          body: { title, body, kind: "system" },
        });
        toast("Notification sent");
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    if (act === "kyc-doc") {
      try {
        const r = await api("/kyc/" + Number(el.dataset.id));
        const doc = r.document;
        const data = String(doc.dataUrl || "");
        const isImage = /^data:image\//i.test(data);
        openModal(`
          <h3>KYC · ${esc(doc.kind)}</h3>
          <div class="sub">${esc(doc.fileName || "document")} · ${esc(doc.status)}</div>
          ${
            isImage
              ? `<img src="${esc(data)}" alt="${esc(doc.kind)}" style="max-width:100%;border-radius:12px;border:1px solid var(--line)" />`
              : data
              ? `<div class="small muted" style="word-break:break-all">${esc(data.slice(0, 400))}${data.length > 400 ? "…" : ""}</div>`
              : `<div class="small muted">No file was uploaded with this document.</div>`
          }
          <div class="row end mt16"><button class="btn" data-act="modal-close">Close</button></div>`);
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    if (act === "user-role") {
      const u = (S.data.user && S.data.user.user) || {};
      const opt = (r) => `<option value="${r}" ${u.role === r ? "selected" : ""}>${r}</option>`;
      openModal(`
        <h3>Change role</h3>
        <div class="sub">Roles control what this account can do in the back office. The change signs them out.</div>
        <div class="field">
          <label>Role</label>
          <select class="input" id="roleSelect">${["user", "support", "finance", "admin"].map(opt).join("")}</select>
        </div>
        <div class="row end">
          <button class="btn" data-act="modal-close">Cancel</button>
          <button class="btn primary" data-act="do-user-role" data-id="${esc(el.dataset.id)}">Save role</button>
        </div>`);
      return;
    }

    if (act === "do-user-role") {
      const role = (document.getElementById("roleSelect") || {}).value;
      closeModal();
      try {
        await api("/users/" + encodeURIComponent(el.dataset.id) + "/role", {
          method: "POST",
          body: { role },
        });
        toast("Role updated");
        await load();
      } catch (err) {
        toast(err.message, true);
      }
      return render();
    }

    if (act === "user-vip") {
      const u = (S.data.user && S.data.user.user) || {};
      openModal(`
        <h3>Set VIP level</h3>
        <div class="sub">VIP affects the customer-facing tier badge. Between 1 and 10.</div>
        <div class="field">
          <label>VIP level</label>
          <input class="input" id="vipLevel" type="number" min="1" max="10" value="${esc(u.vip || 1)}" />
        </div>
        <div class="row end">
          <button class="btn" data-act="modal-close">Cancel</button>
          <button class="btn primary" data-act="do-user-vip" data-id="${esc(el.dataset.id)}">Save</button>
        </div>`);
      return;
    }

    if (act === "do-user-vip") {
      const vip = Number((document.getElementById("vipLevel") || {}).value);
      closeModal();
      try {
        await api("/users/" + encodeURIComponent(el.dataset.id) + "/vip", {
          method: "POST",
          body: { vip },
        });
        toast("VIP level updated");
        await load();
      } catch (err) {
        toast(err.message, true);
      }
      return render();
    }

    if (act === "user-payout") {
      const d = S.data.user;
      if (!d) return;
      const u = d.user;
      const cards = (d.cards || []).filter((c) => c.status === "active");
      const label = (c) =>
        c.kind === "upi"
          ? `UPI · ${c.upi} · ${c.holder || "—"}`
          : `${c.bank || "Bank"} · A/c ${c.account_no || "****" + (c.number || "")} · ${c.holder || "—"} · IFSC ${c.ifsc || "—"}`;
      openModal(`
        <h3>Send payout · ${esc(u.name)}</h3>
        <div class="sub">Pay the customer manually to the account below, then record it. The amount is deducted from available RP and the completed payout shows in the customer's history.</div>
        <div class="kv"><span class="k">Available RP</span><span class="v mono">₹${inr(d.balances.rp * 100)}</span></div>
        ${
          cards.length
            ? `<div class="field">
                 <label>Payout account</label>
                 <select class="input" id="payoutCard">
                   ${cards.map((c) => `<option value="${esc(c.id)}">${esc(label(c))}</option>`).join("")}
                 </select>
               </div>
               <div class="field">
                 <label>Payout amount (₹)</label>
                 <input class="input" id="payoutAmount" type="number" min="1" step="1" placeholder="e.g. 500" />
               </div>
               <div class="row end">
                 <button class="btn" data-act="modal-close">Cancel</button>
                 <button class="btn primary" data-act="do-user-payout" data-id="${esc(u.id)}">Record payout</button>
               </div>`
            : `<div class="small muted" style="margin-top:12px">No active payout account. Ask the customer to add a bank or UPI account in the app first.</div>
               <div class="row end"><button class="btn" data-act="modal-close">Close</button></div>`
        }`);
      return;
    }

    if (act === "do-user-payout") {
      const id = el.dataset.id;
      const cardId = Number((document.getElementById("payoutCard") || {}).value);
      const amount = Number((document.getElementById("payoutAmount") || {}).value);
      if (!Number.isFinite(amount) || amount <= 0) {
        toast("Enter a valid payout amount", true);
        return;
      }
      closeModal();
      try {
        await api("/users/" + encodeURIComponent(id) + "/payout", {
          method: "POST",
          body: { amount, cardId },
        });
        toast("Payout recorded");
        await load();
      } catch (err) {
        toast(err.message, true);
      }
      return render();
    }

    if (act === "user-limits") {
      const limits = (S.data.user && S.data.user.limits) || {};
      const current = limits.withdrawDailyLimit;
      openModal(`
        <h3>Withdrawal limits</h3>
        <div class="sub">Overrides the platform default for this customer. Leave empty to fall back to the standard limit.</div>
        <div class="field">
          <label>Daily withdrawal cap (₹)</label>
          <input class="input" id="limitAmount" type="number" min="0" step="1" value="${current !== undefined ? esc(current / 100) : ""}" placeholder="platform default" />
        </div>
        <div class="row end">
          <button class="btn" data-act="modal-close">Cancel</button>
          <button class="btn primary" data-act="do-user-limits" data-id="${esc(el.dataset.id)}">Save</button>
        </div>`);
      return;
    }

    if (act === "do-user-limits") {
      const raw = (document.getElementById("limitAmount") || {}).value;
      closeModal();
      try {
        await api("/users/" + encodeURIComponent(el.dataset.id) + "/limits", {
          method: "POST",
          body: { withdrawDailyLimit: raw === "" ? null : Math.round(Number(raw) * 100) },
        });
        toast("Limits updated");
        await load();
      } catch (err) {
        toast(err.message, true);
      }
      return render();
    }

    if (act === "user-logout") {
      openModal(`
        <h3>Force sign-out</h3>
        <div class="sub">Every device signed in as this customer is disconnected immediately.</div>
        <div class="row end">
          <button class="btn" data-act="modal-close">Cancel</button>
          <button class="btn red" data-act="do-user-logout" data-id="${esc(el.dataset.id)}">Sign out everywhere</button>
        </div>`);
      return;
    }

    if (act === "do-user-logout") {
      const id = el.dataset.id;
      closeModal();
      try {
        const r = await api("/users/" + encodeURIComponent(id) + "/sessions/revoke", { method: "POST" });
        toast((r.revoked || 0) + " session(s) revoked");
        await load();
      } catch (err) {
        toast(err.message, true);
      }
      return render();
    }

    if (act === "approve") {
      const id = el.dataset.id;
      const o = ((S.data.orders && S.data.orders.orders) || []).find((x) => x.public_id === id);
      const meta = (o && o.meta) || {};
      let proofUrl = null;
      if (o && o.has_proof) {
        try {
          const r = await api("/orders/" + encodeURIComponent(id));
          proofUrl = r.order && r.order.proofUrl;
        } catch (err) {}
      }
      const rows = [];
      if (o) {
        rows.push(["Customer", `${o.user_name} \u00b7 ${o.user_phone}`]);
        rows.push(["Order type", o.type]);
        if (o.type === "withdraw") {
          rows.push(["Pay to", `${o.method || meta.method || "-"} \u00b7 ${meta.ref || o.utr || "-"}`]);
          rows.push(["Amount", "\u20b9" + inr(o.amount)]);
          rows.push(["Fee", "\u20b9" + inr(o.fee)]);
          rows.push(["Net payout", "\u20b9" + inr(o.net)]);
        } else if (o.type === "recharge") {
          rows.push(["Deposit", usdt(o.amount) + " USDT (" + (meta.network || o.method || "-") + ")"]);
          rows.push(["TX / ref", meta.ref || o.utr || "-"]);
          if (Number(meta.bonusRpMinor || 0) > 0) rows.push(["RP bonus", "\u20b9" + inr(meta.bonusRpMinor)]);
        } else {
          rows.push(["Amount paid", "\u20b9" + inr(o.amount)]);
          rows.push(["RP to credit", "\u20b9" + inr(o.credit)]);
          rows.push(["UTR", o.utr || meta.ref || "-"]);
        }
        rows.push(["Created", dt(o.created_at)]);
      }
      openModal(`
        <h3>Approve order ${esc(id)}</h3>
        <div class="sub">${
          o && o.type === "withdraw"
            ? "Pay the customer to the account above, then approve. This releases the locked RP and marks the payout complete."
            : "This posts the ledger entries and credits the customer. It cannot be undone from here."
        }</div>
        ${rows.map(([k, v]) => `<div class="kv"><span class="k">${esc(k)}</span><span class="v">${esc(v)} <button class="btn sm" data-act="copy" data-copy="${esc(v)}">Copy</button></span></div>`).join("")}
        ${
          proofUrl
            ? `<div style="margin-top:12px"><div class="small muted" style="margin-bottom:6px">Payment screenshot</div>
                 <a href="${esc(proofUrl)}" target="_blank" rel="noopener"><img src="${esc(proofUrl)}" alt="Payment screenshot" style="max-width:100%;border-radius:12px;border:1px solid var(--line)" /></a></div>`
            : ""
        }
        <div class="row end">
          <button class="btn" data-act="modal-close">Cancel</button>
          <button class="btn primary" data-act="do-approve" data-id="${esc(id)}">Approve &amp; settle</button>
        </div>`);
      return;
    }

    if (act === "do-approve") {
      const id = el.dataset.id;
      closeModal();
      try {
        await api("/orders/" + encodeURIComponent(id) + "/approve", { method: "POST" });
        toast("Order " + id + " settled");
        await load();
      } catch (err) {
        toast(err.message, true);
      }
      return render();
    }

    if (act === "reject") {
      openModal(`
        <h3>Reject order ${esc(el.dataset.id)}</h3>
        <div class="sub">Any locked RP is returned to the customer automatically.</div>
        <div class="field">
          <label>Reason (shown to the customer)</label>
          <input class="input" id="rejectReason" placeholder="e.g. Payment not received" />
        </div>
        <div class="row end">
          <button class="btn" data-act="modal-close">Cancel</button>
          <button class="btn red" data-act="do-reject" data-id="${esc(el.dataset.id)}">Reject order</button>
        </div>`);
      return;
    }

    if (act === "do-reject") {
      const id = el.dataset.id;
      const reason = (document.getElementById("rejectReason") || {}).value || "";
      closeModal();
      try {
        await api("/orders/" + encodeURIComponent(id) + "/reject", { method: "POST", body: { reason } });
        toast("Order rejected");
        await load();
      } catch (err) {
        toast(err.message, true);
      }
      return render();
    }

    if (act === "order-info") {
      const id = el.dataset.id;
      try {
        const r = await api("/orders/" + encodeURIComponent(id));
        const o = r.order;
        const meta = o.meta || {};
        const money = (v) => (o.currency === "USDT" ? usdt(v) + " USDT" : "₹" + inr(v));
        const metaRows = Object.entries(meta)
          .map(([k, v]) => `<div class="kv"><span class="k">${esc(k)}</span><span class="v">${esc(typeof v === "object" ? JSON.stringify(v) : v)}</span></div>`)
          .join("");
        openModal(`
          <h3>Order ${esc(o.public_id)}</h3>
          <div class="sub">${badge(o.status)} · ${esc(o.type)} · ${dt(o.created_at)}</div>
          <div class="card pad" style="box-shadow:none;background:#fbfbfe">
            <div class="kv"><span class="k">Customer</span><span class="v">${esc(o.user_name)} · ${esc(o.user_phone)}</span></div>
            <div class="kv"><span class="k">Amount</span><span class="v mono">${money(o.amount)}</span></div>
            <div class="kv"><span class="k">Credit</span><span class="v mono">${money(o.credit)}</span></div>
            <div class="kv"><span class="k">Fee</span><span class="v mono">${money(o.fee)}</span></div>
            <div class="kv"><span class="k">Net</span><span class="v mono">${money(o.net)}</span></div>
            <div class="kv"><span class="k">Rate</span><span class="v mono">₹${inr(o.rate)} / USDT</span></div>
            <div class="kv"><span class="k">Method</span><span class="v">${esc(o.method || "—")}</span></div>
            <div class="kv"><span class="k">UTR / ref</span><span class="v mono">${esc(o.utr || "—")}</span></div>
            <div class="kv"><span class="k">Payout ref</span><span class="v mono">${esc(o.payout_ref || "—")}</span></div>
            <div class="kv"><span class="k">Completed</span><span class="v">${o.completed_at ? dt(o.completed_at) : "—"}</span></div>
            <div class="kv"><span class="k">Reviewed by</span><span class="v mono">${esc(o.reviewed_by || "—")}</span></div>
            ${metaRows}
          </div>
          ${
            o.proofUrl
              ? `<div style="margin-top:12px"><div class="small muted" style="margin-bottom:6px">Payment screenshot</div>
                   <a href="${esc(o.proofUrl)}" target="_blank" rel="noopener"><img src="${esc(o.proofUrl)}" alt="Payment screenshot" style="max-width:100%;border-radius:12px;border:1px solid var(--line)" /></a></div>`
              : `<div class="small muted" style="margin-top:12px">No payment screenshot uploaded.</div>`
          }
          <div class="row end mt16"><button class="btn" data-act="modal-close">Close</button></div>`);
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    if (act === "kyc") {
      try {
        await api("/users/" + encodeURIComponent(el.dataset.id) + "/kyc", {
          method: "POST",
          body: { status: el.dataset.status },
        });
        toast("KYC " + el.dataset.status);
        await load();
      } catch (err) {
        toast(err.message, true);
      }
      return render();
    }

    if (act === "adj-approve" || act === "adj-reject") {
      const path = "/adjustments/" + el.dataset.id + (act === "adj-approve" ? "/approve" : "/reject");
      try {
        await api(path, { method: "POST" });
        toast(act === "adj-approve" ? "Adjustment posted" : "Adjustment rejected");
        await load();
      } catch (err) {
        toast(err.message, true);
      }
      return render();
    }

    if (act === "modal-close") return closeModal();

    if (act === "close-ticket") {
      try {
        await api("/support/tickets/" + el.dataset.id + "/close", { method: "POST" });
        toast("Ticket closed");
        await load();
      } catch (err) {
        toast(err.message, true);
      }
      return render();
    }

    if (act === "clear-buy-qr") {
      const hidden = document.querySelector('[data-setting="buy_qr"]');
      if (hidden) hidden.value = "";
      const img = document.getElementById("buyQrPreview");
      if (img) { img.removeAttribute("src"); img.style.display = "none"; }
      const empty = document.getElementById("buyQrEmpty");
      if (empty) empty.style.display = "";
      toast("QR removed — press Save changes");
      return;
    }

    if (act === "save-settings") {
      const patch = {};
      document.querySelectorAll("[data-setting]").forEach((input) => {
        const key = input.dataset.setting;
        let value = input.value;
        if (input.type === "number") value = Number(value);
        if (key === "maintenance") value = value === "true";
        patch[key] = value;
      });
      try {
        await api("/settings", { method: "PATCH", body: patch });
        toast("Settings saved");
        await load();
      } catch (err) {
        toast(err.message, true);
      }
      return render();
    }
  });

  /* ---------------- file inputs ---------------- */
  document.addEventListener("change", async (e) => {
    const input = e.target;
    if (!input || input.id !== "buyQrFile") return;
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const dataUrl = await qrDataUrl(file);
      const hidden = document.querySelector('[data-setting="buy_qr"]');
      if (hidden) hidden.value = dataUrl;
      const img = document.getElementById("buyQrPreview");
      if (img) { img.src = dataUrl; img.style.display = "block"; }
      const empty = document.getElementById("buyQrEmpty");
      if (empty) empty.style.display = "none";
      toast("QR selected — press Save changes");
    } catch (err) {
      input.value = "";
      toast(err.message, true);
    }
  });

  /* ---------------- forms ---------------- */
  document.addEventListener("submit", async (e) => {
    const form = e.target;
    e.preventDefault();

    if (form.id === "loginForm") {
      const phone = (document.getElementById("loginPhone") || {}).value || "";
      const password = (document.getElementById("loginPassword") || {}).value || "";
      let res;
      try {
        res = await fetch(API + "/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone, password }),
        });
      } catch (err) {
        toast(unreachable(err).message, true);
        return;
      }
      try {
        const json = await res.json();
        if (!res.ok) throw new Error((json.error && json.error.message) || "Sign in failed");
        S.token = json.token;
        S.admin = json.admin;
        localStorage.setItem(TOKEN_KEY, S.token);
        localStorage.setItem(WHO_KEY, JSON.stringify(S.admin));
        toast("Welcome, " + json.admin.name);
        await go("overview");
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    if (form.id === "orderFilter") {
      S.filters.orderStatus = (document.getElementById("fStatus") || {}).value || "";
      S.filters.orderType = (document.getElementById("fType") || {}).value || "";
      S.filters.orderQuery = (document.getElementById("fQuery") || {}).value || "";
      return go("orders");
    }

    if (form.id === "userFilter") {
      S.filters.userQuery = (document.getElementById("uQuery") || {}).value || "";
      S.filters.userRole = (document.getElementById("uRole") || {}).value || "";
      S.filters.userStatus = (document.getElementById("uStatus") || {}).value || "";
      S.filters.userKyc = (document.getElementById("uKyc") || {}).value || "";
      S.filters.userOffset = 0;
      return go("users");
    }

    if (form.id === "noteForm") {
      const id = form.dataset.id;
      const body = (document.getElementById("noteBody") || {}).value || "";
      if (body.trim().length < 2) return toast("Write a note first", true);
      try {
        await api("/users/" + encodeURIComponent(id) + "/notes", { method: "POST", body: { body } });
        toast("Note saved");
        await load();
        render();
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    if (form.id === "staffForm") {
      const name = (document.getElementById("staffName") || {}).value || "";
      const phone = (document.getElementById("staffPhone") || {}).value || "";
      const password = (document.getElementById("staffPassword") || {}).value || "";
      const role = (document.getElementById("staffRole") || {}).value || "support";
      try {
        await api("/staff", { method: "POST", body: { name, phone, password, role } });
        toast("Staff account created");
        form.reset();
        await load();
        render();
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    if (form.id === "adjustForm") {
      const userId = form.dataset.user;
      const currency = (document.getElementById("adjCurrency") || {}).value;
      const amount = Number((document.getElementById("adjAmount") || {}).value);
      const reason = (document.getElementById("adjReason") || {}).value || "";
      if (!Number.isInteger(amount) || amount === 0) return toast("Amount must be a non-zero integer in minor units", true);
      if (reason.trim().length < 4) return toast("Enter a reason", true);
      try {
        await api("/adjustments", { method: "POST", body: { userId, currency, amount, reason } });
        toast("Adjustment requested — needs a second approver");
        form.reset();
        await load();
        render();
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    if (form.id === "replyForm") {
      const id = form.dataset.id;
      const body = (document.getElementById("replyBody") || {}).value || "";
      if (!body.trim()) return;
      try {
        await api("/support/tickets/" + id + "/reply", { method: "POST", body: { body } });
        toast("Reply sent");
        await load();
        render();
      } catch (err) {
        toast(err.message, true);
      }
    }
  });

  /* ---------------- live queue ---------------- */
  // New orders appear without a manual reload, but a refresh never wipes a
  // half-typed filter, note or reply.
  setInterval(async () => {
    if (!S.token || S.modal || document.visibilityState !== "visible") return;
    if (!["overview", "orders", "resets"].includes(S.view)) return;
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
    try {
      await load();
      if (S.view !== "overview") S.data.overview = await api("/overview");
      render();
    } catch (err) {
      /* a failed background refresh must not interrupt the operator */
    }
  }, 30000);

  /* ---------------- boot ---------------- */
  (async function boot() {
    API = await resolveApi();
    if (!S.token) {
      render();
    } else {
      await go("overview");
    }
  })();
})();
