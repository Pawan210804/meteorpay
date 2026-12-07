/* X Pay — session state, formatting helpers and shared utilities */
(function () {
  const RATE_USDT = 120; // fallback; the API snapshot supplies the live rate
  const h = 3600e3, d = 86400e3;
  const SEEN_KEY = "mp_seen_onboarding";

  function readSeen() {
    try {
      return localStorage.getItem(SEEN_KEY) === "1";
    } catch (e) {
      return false;
    }
  }

  function emptyState() {
    return {
      version: 2,
      seenOnboarding: readSeen(),
      loggedIn: false,
      user: {
        name: "",
        phone: "",
        id: "",
        vip: 1,
        joined: "",
        inviteCode: "",
        email: "",
      },
      balances: { rp: 0, usdt: 0, lockedRp: 0 },
      stats: { todayOrders: 0, todayEarnings: 0, totalBuy: 0, totalEarnings: 0 },
      transactions: [],
      cards: [],
      team: { total: 0, levels: { 1: 0, 2: 0, 3: 0 }, rebate: 0, members: [] },
      ranking: { daily: [], weekly: [], all: [] },
      notifications: [],
      rewards: { claimedDays: [], inviteClaimed: [], lastClaim: 0, milestones: [] },
      settings: { notifications: true, promo: true, hideBalance: false, biometric: false, language: "English" },
      chat: [],
    };
  }

  const MP = (window.MP = window.MP || {});
  MP.RATE_USDT = RATE_USDT;
  MP.state = emptyState();

  // The API is the source of truth. Account state is held in memory and
  // replaced by MP.hydrate() after every authenticated request. The only value
  // kept on the device is the "onboarding seen" flag, which is not sensitive.
  MP.save = function () {
    try {
      if (MP.state.seenOnboarding) localStorage.setItem(SEEN_KEY, "1");
      else localStorage.removeItem(SEEN_KEY);
    } catch (e) {
      /* private mode / storage disabled */
    }
  };
  MP.reset = function () {
    if (MP.clearToken) MP.clearToken();
    const seen = MP.state.seenOnboarding;
    const S = MP.state;
    Object.keys(S).forEach(function (k) {
      delete S[k];
    });
    Object.assign(S, emptyState());
    S.seenOnboarding = seen;
  };

  MP.fmt = function (n, dec = 2) {
    const v = Number(n || 0);
    return v.toLocaleString("en-IN", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  };
  MP.fmtInt = function (n) {
    return Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });
  };
  MP.uid = function (prefix = "MP") {
    const t = Date.now().toString().slice(-6);
    const r = Math.floor(100 + Math.random() * 900);
    return `${prefix}${t}${r}`;
  };
  MP.timeAgo = function (ts) {
    const diff = Date.now() - ts;
    if (diff < 60e3) return "Just now";
    if (diff < h) return Math.floor(diff / 60e3) + "m ago";
    if (diff < d) return Math.floor(diff / h) + "h ago";
    if (diff < 2 * d) return "Yesterday";
    return new Date(ts).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
  };
  MP.dateTime = function (ts) {
    return new Date(ts).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  };
  // Escape every value that came from a user, the server or a URL before it is
  // placed inside a template string that is assigned to innerHTML.
  MP.esc = function (v) {
    return String(v === undefined || v === null ? "" : v).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]));
  };
  MP.initials = function (name) {
    return MP.esc(
      (name || "M")
        .split(" ")
        .map((s) => s[0] || "")
        .slice(0, 2)
        .join("")
        .toUpperCase()
    );
  };
  MP.rate = function (usdt = 1) { return usdt * RATE_USDT; };
  MP.isRoot = function (screen) { return ["home", "buy", "withdraw", "records", "mine"].includes(screen); };
})();
