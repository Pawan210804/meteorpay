/**
 * UI smoke test: drives the real app in headless Edge over the DevTools
 * protocol and fails on any JavaScript error or blank screen.
 *
 * Runs against a throwaway local Worker, never production. It does not spend
 * money or approve orders; it renders every screen and opens the main sheets.
 *
 *   node scripts/ui-smoke.mjs --url http://127.0.0.1:8796
 *
 * Requires Edge/Chrome; it is launched automatically.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf("--" + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const base = arg("url", "http://127.0.0.1:8796").replace(/\/$/, "");
const edge =
  arg("edge", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe");
const port = Number(arg("port", "9333"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let failures = 0;

function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failures += 1;
}

/* ---------------- DevTools client ---------------- */

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.waiting = new Map();
    this.listeners = [];
    ws.addEventListener("message", (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id && this.waiting.has(msg.id)) {
        const { resolve, reject } = this.waiting.get(msg.id);
        this.waiting.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.listeners) fn(msg);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(fn) {
    this.listeners.push(fn);
  }
}

async function fetchJson(url, init) {
  const res = await fetch(url, init);
  return res.json();
}

async function waitForPage(port) {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await fetchJson(`http://127.0.0.1:${port}/json/list`);
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(250);
  }
  throw new Error("Edge did not expose a page target");
}

/* ---------------- main ---------------- */

const profile = mkdtempSync(join(tmpdir(), "xpay-ui-"));
const edgeProc = spawn(
  edge,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    "--window-size=390,844",
    "about:blank",
  ],
  { stdio: "ignore" }
);

let cdp;
try {
  const wsUrl = await waitForPage(port);
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  cdp = new CDP(ws);

  let errors = [];
  // Ignore browser-extension noise (Edge injects content scripts on navigation).
  const extensionNoise = (url, text) =>
    /^chrome-extension:\/\//.test(url || "") || /chrome-extension:\/\/|runtime\.lastError/.test(text || "");
  cdp.on((msg) => {
    if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params.exceptionDetails;
      if (extensionNoise(d.url, d.text)) return;
      errors.push(
        `${d.text}${d.exception && d.exception.description ? ": " + d.exception.description.split("\n")[0] : ""}`
      );
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      const text = msg.params.args.map((a) => a.value || a.description || "").join(" ");
      if (!extensionNoise("", text)) errors.push(text);
    } else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
      const entry = msg.params.entry;
      if (!extensionNoise(entry.url, entry.text)) errors.push(entry.text);
    }
  });

  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");
  await cdp.send("Page.enable");

  const evaluate = async (expression) => {
    const r = await cdp.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(
        r.exceptionDetails.exception?.description || r.exceptionDetails.text
      );
    }
    return r.result.value;
  };

  const goto = async (url) => {
    errors = [];
    await cdp.send("Page.navigate", { url });
    await sleep(1200);
  };

  const waitUntil = async (expression, ms = 8000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try {
        if (await evaluate(expression)) return true;
      } catch {}
      await sleep(150);
    }
    return false;
  };

  /* 1. Register a throwaway customer through the same API the app uses. */
  const phone = "9" + String(Date.now()).slice(-9);
  const password = "Ui-Smoke-Pass-2026!";
  const reg = await fetchJson(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "UI Smoke",
      phone,
      email: `ui${Date.now()}@example.com`,
      password,
      invite: "",
    }),
  });
  check("register a test customer", Boolean(reg.token), reg.error?.message);
  const token = reg.token;

  /* 2. Customer app. */
  await goto(`${base}/`);
  check("app boots", await waitUntil("Boolean(window.MP && MP.screens)"));
  await evaluate(`localStorage.setItem("mp_token", ${JSON.stringify(token)}); location.reload(); true`);
  await sleep(1500);
  check("customer session loads", await waitUntil("MP.state.loggedIn === true", 12000));

  // Customers can keep several payout accounts; both must be accepted.
  const cardsAdded = await evaluate(`(async () => {
    const post = (body) => fetch("/api/cards", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + MP.token },
      body: JSON.stringify(body),
    });
    const r1 = await post({ kind: "upi", holder: "UI Smoke", upi: "uismoke@ybl" });
    const r2 = await post({ kind: "bank", bank: "HDFC Bank", holder: "UI Smoke", number: "123456789012", ifsc: "HDFC0001234" });
    if (!r1.ok || !r2.ok) return "HTTP " + r1.status + "/" + r2.status;
    await MP.refresh();
    return { cards: MP.state.cards.length, bank: MP.state.cards.some((c) => c.kind === "bank"), upi: MP.state.cards.some((c) => c.kind === "upi") };
  })()`);
  check(
    "test customer can add multiple payout accounts",
    cardsAdded && cardsAdded.bank && cardsAdded.upi && cardsAdded.cards >= 2,
    JSON.stringify(cardsAdded)
  );

  const screens = [
    "home",
    "buy",
    "recharge",
    "withdraw",
    "records",
    "team",
    "invite",
    "ranking",
    "award",
    "tutorial",
    "notifications",
    "mine",
    "settings",
    "profile",
    "bankcards",
    "security",
    "support",
    "about",
    "terms",
    "privacy",
  ];

  for (const screen of screens) {
    errors = [];
    await evaluate(`MP.go(${JSON.stringify(screen)}); true`);
    await sleep(450);
    const info = await evaluate(`(() => {
      const el = document.getElementById("screen");
      return {
        current: MP.ui.screen,
        text: (el && el.innerText || "").trim().length,
        html: (el && el.innerHTML || "").length,
      };
    })()`);
    check(
      `screen ${screen} renders`,
      info.current === screen && info.text > 20 && info.html > 100,
      JSON.stringify(info)
    );
    check(`screen ${screen} has no JS error`, errors.length === 0, errors.join(" | "));
  }

  /* The recharge screen must show only the Binance QR and no old networks. */
  errors = [];
  await evaluate(`MP.go("recharge"); true`);
  await sleep(600);
  const recharge = await evaluate(`(() => {
    const el = document.getElementById("screen");
    const img = el && el.querySelector('img[src*="binance-qr.jpg"]');
    const text = (el && el.innerText) || "";
    return {
      qr: Boolean(img),
      loaded: Boolean(img && img.complete && img.naturalWidth > 0),
      binance: /Binance/.test(text),
      noOldNetworks: !/TRC20|ERC20|BEP20/.test(text),
      noNetworkChips: !el.querySelector("[data-network]"),
      min100:
        !el.querySelector('[data-amount="10"]') &&
        !el.querySelector('[data-amount="50"]') &&
        Boolean(el.querySelector('[data-amount="100"]')),
      min100Text: /Minimum deposit 100 USDT/.test(text),
    };
  })()`);
  check("recharge shows the Binance QR image", recharge.qr && recharge.loaded, JSON.stringify(recharge));
  check(
    "recharge offers only Binance",
    recharge.binance && recharge.noOldNetworks && recharge.noNetworkChips,
    JSON.stringify(recharge)
  );
  check(
    "recharge starts at 100 USDT",
    recharge.min100 && recharge.min100Text,
    JSON.stringify(recharge)
  );
  check("recharge has no JS error", errors.length === 0, errors.join(" | "));

  /* Withdraw screen is payout accounts only; admin decides amount and timing. */
  errors = [];
  await evaluate(`MP.ui.withdrawMethod = "bank"; MP.go("withdraw"); true`);
  await sleep(500);
  const wd = await evaluate(`(() => {
    const el = document.getElementById("screen");
    const text = (el && el.innerText) || "";
    return {
      noAmountInput: !document.getElementById("withdrawAmount"),
      noSubmit: !el.querySelector('[data-action="withdraw-submit"]'),
      noFee: !/1\\.5|Processing fee|Fee 1\\.5/.test(text),
      adminText: /Payouts are sent by admin/.test(text),
      manage: Boolean(el.querySelector('[data-nav="bankcards"]')),
    };
  })()`);
  check(
    "withdraw screen only manages payout accounts",
    wd.noAmountInput && wd.noSubmit && wd.noFee && wd.adminText && wd.manage,
    JSON.stringify(wd)
  );
  check("withdraw screen has no JS error", errors.length === 0, errors.join(" | "));

  /* 3. Open the buy + withdraw sheets and the confirm modal. */
  errors = [];
  await evaluate(`MP.go("buy"); true`);
  await sleep(250);
  const buyOpened = await evaluate(`(() => {
    const btn = document.querySelector('[data-action="buy-submit"]');
    if (!btn) return "no buy button";
    const amount = document.getElementById("buyAmount");
    if (amount) amount.value = "100";
    document.querySelectorAll("[data-tier]").forEach((b) => b.click());
    btn.click();
    return Boolean(document.querySelector(".sheet, .modal"));
  })()`);
  await sleep(400);
  check("buy flow opens a confirm sheet", buyOpened === true, String(buyOpened));
  check("buy flow has no JS error", errors.length === 0, errors.join(" | "));
  const buyUpi = await evaluate(`(() => {
    const text = (document.getElementById("sheetRoot") || {}).innerText || "";
    const qr = document.querySelector("#upiQrBox img");
    const src = (qr && qr.getAttribute("src")) || "";
    const link = document.getElementById("directUpiBtn");
    const apps = [...document.querySelectorAll(".upi-app-btn")].map((b) => b.dataset.app);
    return {
      shown: /paytm\\.s2yxmys@pty/.test(text),
      payee: /Vishal/.test(text),
      apps,
      href: link ? link.getAttribute("href") : "",
      qr: Boolean(/^data:image\\/gif;base64,[A-Za-z0-9+/=]+$/.test(src) && qr.complete && qr.naturalWidth > 0),
      qrUri: typeof MP.upiQrUri === "function" ? MP.upiQrUri() : "",
      src,
      copy: /Copy UPI ID/.test(text),
    };
  })()`);
  check("buy sheet uses the configured UPI ID and payee name", buyUpi.shown && buyUpi.payee, JSON.stringify(buyUpi));
  const merchantLink = (prefix, pa, pn, am) =>
    new RegExp(
      "^" + prefix.replace(/[?]/g, "\\?") + "pa=" + pa.replace(/[.@]/g, "\\$&") + "&pn=" + pn +
        "&mc=5999&tr=XP[A-Z0-9]+&tn=X%20Pay%20Deposit&am=" + am.replace(".", "\\.") + "&cu=INR$"
    );
  check(
    "buy sheet has a standard UPI deep link and 5 app choices",
    merchantLink("upi://pay?", "paytm.s2yxmys@pty", "Vishal", "100.00").test(buyUpi.href) &&
      ["upi", "phonepe", "gpay", "paytm", "bhim"].every((id) => buyUpi.apps.includes(id)),
    JSON.stringify(buyUpi)
  );
  check(
    "buy sheet shows a QR generated from the configured UPI ID and payee name",
    buyUpi.qr && buyUpi.qrUri === "upi://pay?pa=paytm.s2yxmys@pty&pn=Vishal&cu=INR",
    JSON.stringify(buyUpi)
  );
  check("buy sheet keeps Copy UPI ID", buyUpi.copy, JSON.stringify(buyUpi));

  const upiPrefixes = { phonepe: "phonepe://pay?", gpay: "tez://upi/pay?", paytm: "paytmmp://pay?", bhim: "bhim://pay?", upi: "upi://pay?" };
  const upiApps = await evaluate(`(() => {
    const out = {};
    const link = document.getElementById("directUpiBtn");
    const nameEl = document.getElementById("directUpiAppName");
    for (const app of ${JSON.stringify(Object.keys(upiPrefixes))}) {
      const btn = document.querySelector('.upi-app-btn[data-app="' + app + '"]');
      const appHref = btn ? btn.getAttribute("href") : "";
      if (btn) {
        btn.addEventListener("click", (e) => e.preventDefault(), { once: true });
        btn.click();
      }
      out[app] = {
        tag: btn ? btn.tagName : "",
        appHref,
        href: link ? link.getAttribute("href") : "",
        active: Boolean(btn && btn.classList.contains("active")),
        name: nameEl ? nameEl.textContent : "",
      };
    }
    return out;
  })()`);
  for (const [app, prefix] of Object.entries(upiPrefixes)) {
    const re = merchantLink(prefix, "paytm.s2yxmys@pty", "Vishal", "100.00");
    upiApps[app].prefixOk = re.test(upiApps[app].href) && re.test(upiApps[app].appHref) && upiApps[app].tag === "A";
  }
  check(
    "each UPI app choice builds its app link with the same payee and amount",
    Object.values(upiApps).every((a) => a.prefixOk && a.active && a.name.length > 0),
    JSON.stringify(upiApps)
  );

  const freshTap = await evaluate(`(() => {
    const cfg = MP.state.config || (MP.state.config = {});
    const oldId = cfg.upi_id;
    const oldName = cfg.upi_name;
    cfg.upi_id = "fresh.tap@pty";
    cfg.upi_name = "Fresh Payee";
    const link = document.getElementById("directUpiBtn");
    link.addEventListener("click", (e) => e.preventDefault(), { once: true });
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    const href = link.getAttribute("href");
    cfg.upi_id = oldId;
    cfg.upi_name = oldName;
    link.href = MP.getUpiUrl("upi", MP.ui.pendingAmount);
    return href;
  })()`);
  check(
    "deep link is rebuilt from current config on tap",
    merchantLink("upi://pay?", "fresh.tap@pty", "Fresh%20Payee", "100.00").test(freshTap),
    String(freshTap)
  );
  await evaluate(`MP.closeSheet && MP.closeSheet(); true`);
  await sleep(200);

  /* Personal VPAs get the same app links with no merchant category code. */
  await evaluate(`(() => {
    const cfg = MP.state.config || (MP.state.config = {});
    cfg.upi_id = "7080287958@ptsbi";
    cfg.upi_name = "SIDDHARTH  SHAKYA";
    MP.go("buy");
    return true;
  })()`);
  await sleep(250);
  await evaluate(`(() => {
    const btn = document.querySelector('[data-action="buy-submit"]');
    if (!btn) return false;
    const amount = document.getElementById("buyAmount");
    if (amount) amount.value = "100";
    document.querySelectorAll("[data-tier]").forEach((b) => b.click());
    btn.click();
    return true;
  })()`);
  await sleep(350);
  const personalSheet = await evaluate(`(() => {
    const text = (document.getElementById("sheetRoot") || {}).innerText || "";
    const qr = document.querySelector("#upiQrBox img");
    const appEls = [...document.querySelectorAll(".upi-app-btn")];
    const appLinks = {};
    appEls.forEach((b) => { appLinks[b.dataset.app] = b.getAttribute("href"); });
    const direct = document.getElementById("directUpiBtn");
    return {
      merchant: [MP.isMerchantUpi("paytm.s2yxmys@pty"), MP.isMerchantUpi("7080287958@ptsbi")],
      appCount: appEls.length,
      appTags: appEls.every((b) => b.tagName === "A"),
      appLinks,
      qr: Boolean(qr && (qr.getAttribute("src") || "").startsWith("data:image/gif;base64,") && qr.complete && qr.naturalWidth > 0),
      qrUri: typeof MP.upiQrUri === "function" ? MP.upiQrUri() : "",
      copyUpi: /Copy UPI ID/.test(text) && /7080287958@ptsbi/.test(text),
      tapHint: /Tap an app logo to open it/.test(text),
      directHref: direct ? direct.getAttribute("href") : "",
      link: MP.getUpiUrl("upi", 100),
    };
  })()`);
  const personalLink = (prefix, href) =>
    new RegExp(
      "^" + prefix.replace(/[?]/g, "\\?") +
        "pa=7080287958@ptsbi&pn=SIDDHARTH%20%20SHAKYA&tr=XP[A-Z0-9]+&tn=X%20Pay%20Deposit&am=100\\.00&cu=INR$"
    ).test(href || "");
  check(
    "personal UPI ID links every app icon with payee and amount, without merchant code",
    personalSheet.merchant[0] === true && personalSheet.merchant[1] === false &&
      personalSheet.appCount === 5 && personalSheet.appTags && personalSheet.qr && personalSheet.copyUpi &&
      personalSheet.qrUri === "upi://pay?pa=7080287958@ptsbi&pn=SIDDHARTH%20%20SHAKYA&cu=INR" &&
      personalSheet.tapHint &&
      Object.entries(upiPrefixes).every(([app, prefix]) => personalLink(prefix, personalSheet.appLinks[app])) &&
      personalLink("upi://pay?", personalSheet.link) &&
      personalLink("upi://pay?", personalSheet.directHref),
    JSON.stringify(personalSheet)
  );
  await evaluate(`(() => {
    const cfg = MP.state.config || (MP.state.config = {});
    cfg.upi_id = "paytm.s2yxmys@pty";
    cfg.upi_name = "Vishal";
    MP.closeSheet && MP.closeSheet();
    MP.closeModal && MP.closeModal();
    return true;
  })()`);
  await sleep(150);

  /* Switching payout-account tabs stays error-free and avoids the old flow. */
  errors = [];
  await evaluate(`MP.go("withdraw"); true`);
  await sleep(300);
  const withdrawTabs = await evaluate(`(() => {
    const upiTab = document.querySelector('[data-withdraw-method="upi"]');
    if (upiTab) upiTab.click();
    return Boolean(upiTab);
  })()`);
  await sleep(300);
  const upiShown = await evaluate(`(() => {
    const el = document.getElementById("screen");
    const text = (el && el.innerText) || "";
    return /UPI accounts/.test(text) && /uismoke@ybl/.test(text) && !document.getElementById("withdrawAmount");
  })()`);
  check("withdraw tabs show the saved payout accounts", withdrawTabs && upiShown, JSON.stringify({ withdrawTabs, upiShown }));
  check("withdraw screen has no JS error", errors.length === 0, errors.join(" | "));
  await evaluate(`MP.closeSheet && MP.closeSheet(); MP.closeModal && MP.closeModal(); true`);

  /* 4. Back office. */
  const adminPhone = arg("admin-phone", "");
  const adminPass = arg("admin-pass", "");
  if (adminPhone && adminPass) {
    await goto(`${base}/admin`);
    check("admin panel boots", await waitUntil("Boolean(document.getElementById('root'))"));
    check(
      "admin login form renders",
      await waitUntil("Boolean(document.getElementById('loginForm'))")
    );
    errors = [];
    await evaluate(`(() => {
      document.getElementById("loginPhone").value = ${JSON.stringify(adminPhone)};
      document.getElementById("loginPassword").value = ${JSON.stringify(adminPass)};
      document.getElementById("loginForm").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      return true;
    })()`);
    const loggedIn = await waitUntil(
      "Boolean(document.querySelector('.content')) && !document.getElementById('loginForm')",
      12000
    );
    check("admin signs in", loggedIn, loggedIn ? "" : "still on login screen");
    check("admin login has no JS error", errors.length === 0, errors.join(" | "));

    if (loggedIn) {
      const views = [
        "overview",
        "orders",
        "users",
        "resets",
        "ledger",
        "reconciliation",
        "adjustments",
        "staff",
        "support",
        "settings",
        "audit",
      ];
      for (const view of views) {
        errors = [];
        const clicked = await evaluate(`(() => {
          const b = document.querySelector('[data-act="nav"][data-view="${view}"]');
          if (!b) return false;
          b.click();
          return true;
        })()`);
        await sleep(500);
        const info = await evaluate(`(() => {
          const el = document.querySelector(".content");
          return { text: (el && el.innerText || "").trim().length };
        })()`);
        check(`admin view ${view} renders`, clicked && info.text > 10, JSON.stringify(info));
        check(`admin view ${view} has no JS error`, errors.length === 0, errors.join(" | "));
      }

      errors = [];
      await evaluate(`document.querySelector('[data-act="nav"][data-view="settings"]').click(); true`);
      await sleep(600);
      const upiField = await evaluate(`(() => {
        const i = document.querySelector('[data-setting="upi_id"]');
        const n = document.querySelector('[data-setting="upi_name"]');
        const q = document.querySelector('[data-setting="buy_qr"]');
        return {
          exists: Boolean(i),
          value: i ? i.value : "",
          name: n ? n.value : "",
          qrSetting: q ? q.value : null,
          qrFile: Boolean(document.getElementById("buyQrFile")),
          qrPreview: Boolean(document.getElementById("buyQrPreview")),
        };
      })()`);
      check(
        "admin settings has the UPI ID, payee name and buy QR fields",
        upiField.exists && upiField.value === "paytm.s2yxmys@pty" && upiField.name === "Vishal" &&
          upiField.qrSetting === "" && upiField.qrFile && upiField.qrPreview && errors.length === 0,
        JSON.stringify({ upiField, errors })
      );

      errors = [];
      await evaluate(`document.querySelector('[data-act="nav"][data-view="users"]').click(); true`);
      await sleep(700);
      const openedUser = await evaluate(`(() => {
        const b = document.querySelector('[data-act="open-user"]');
        if (!b) return false;
        b.click();
        return true;
      })()`);
      await sleep(700);
      const userPage = await evaluate(`(() => {
        const text = (document.querySelector(".content") || {}).innerText || "";
        return {
          accounts: /payout accounts/i.test(text),
          button: Boolean(document.querySelector('[data-act="user-payout"]')),
          details: /123456789012/.test(text) && /uismoke@ybl/.test(text),
        };
      })()`);
      check(
        "admin user detail shows payout accounts and Send payout",
        openedUser && userPage.accounts && userPage.button && userPage.details && errors.length === 0,
        JSON.stringify({ openedUser, userPage, errors })
      );

      errors = [];
      await evaluate(`document.querySelector('[data-act="user-payout"]').click(); true`);
      await sleep(400);
      const payoutModal = await evaluate(`(() => {
        const sel = document.getElementById("payoutCard");
        return {
          select: Boolean(sel),
          options: sel ? sel.options.length : 0,
          amount: Boolean(document.getElementById("payoutAmount")),
        };
      })()`);
      check(
        "admin payout modal lists accounts and amount",
        payoutModal.select && payoutModal.options >= 2 && payoutModal.amount && errors.length === 0,
        JSON.stringify({ payoutModal, errors })
      );
      await evaluate(`document.querySelector('[data-act="modal-close"]').click(); true`);

      errors = [];
      await evaluate(`document.querySelector('[data-act="nav"][data-view="settings"]').click(); true`);
      await sleep(500);
      const onePixelPng =
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      const qrSaved = await evaluate(`(async () => {
        const hidden = document.querySelector('[data-setting="buy_qr"]');
        if (!hidden) return "no hidden input";
        hidden.value = ${JSON.stringify(onePixelPng)};
        const upi = document.querySelector('[data-setting="upi_id"]');
        const name = document.querySelector('[data-setting="upi_name"]');
        if (!upi || !name) return "no UPI fields";
        upi.value = "updated.payee@pty";
        name.value = "Updated Payee";
        const img = document.getElementById("buyQrPreview");
        if (img) { img.src = hidden.value; img.style.display = "block"; }
        document.querySelector('[data-act="save-settings"]').click();
        for (let i = 0; i < 50; i++) {
          await new Promise((r) => setTimeout(r, 100));
          const t = [...document.querySelectorAll(".toast")].map((x) => x.textContent).join("|");
          if (/Settings saved/.test(t)) return "saved";
          if (/error|invalid|too large/i.test(t)) return "toast: " + t;
        }
        return "timeout";
      })()`);
      check(
        "admin can save UPI ID, payee name and buy QR",
        qrSaved === "saved" && errors.length === 0,
        JSON.stringify({ qrSaved, errors })
      );

      /* Customer app picks up the uploaded QR instead of the generated fallback. */
      errors = [];
      await goto(`${base}/`);
      check("app boots after admin QR save", await waitUntil("Boolean(window.MP && MP.screens)"));
      await evaluate(`localStorage.setItem("mp_token", ${JSON.stringify(token)}); location.reload(); true`);
      await sleep(1500);
      check("customer session loads after QR save", await waitUntil("MP.state.loggedIn === true", 12000));
      await evaluate(`MP.go("buy"); true`);
      await sleep(250);
      const customQr = await evaluate(`(() => {
        const btn = document.querySelector('[data-action="buy-submit"]');
        if (!btn) return { err: "no buy button" };
        const amount = document.getElementById("buyAmount");
        if (amount) amount.value = "100";
        document.querySelectorAll("[data-tier]").forEach((b) => b.click());
        btn.click();
        return { opened: Boolean(document.querySelector(".sheet, .modal")) };
      })()`);
      await sleep(400);
      const uploaded = await evaluate(`(() => {
        const img = document.querySelector("#upiQrBox img");
        const text = (document.getElementById("sheetRoot") || {}).innerText || "";
        const link = document.getElementById("directUpiBtn");
        return {
          src: img ? img.getAttribute("src") : "",
          href: link ? link.getAttribute("href") : "",
          upiShown: /updated\\.payee@pty/.test(text),
          payeeShown: /Updated Payee/.test(text),
        };
      })()`);
      check(
        "buy sheet shows the admin-updated UPI ID, payee name, QR and deep link",
        customQr.opened === true && uploaded.src === onePixelPng &&
          merchantLink("upi://pay?", "updated.payee@pty", "Updated%20Payee", "100.00").test(uploaded.href) &&
          uploaded.upiShown && uploaded.payeeShown && errors.length === 0,
        JSON.stringify({ customQr, uploaded: { src: uploaded.src.slice(0, 40), href: uploaded.href, upiShown: uploaded.upiShown, payeeShown: uploaded.payeeShown }, errors })
      );
    }
  } else {
    results.push({ name: "admin checks", ok: true, detail: "skipped (no --admin-phone/--admin-pass)" });
  }

  /* 4b. Landing page: own branding, Download APK CTA and invite code prefill. */
  errors = [];
  await goto(`${base}/land/?inviteCode=xpay77`);
  await waitUntil(`document.readyState === "complete"`);
  await sleep(300);
  const landing = await evaluate(`(() => {
    const card = document.getElementById("inviteCard");
    const code = document.getElementById("inviteCode");
    const open = document.getElementById("openInvite");
    const logo = document.querySelector(".brand img");
    return {
      cardShown: Boolean(card && !card.hidden && getComputedStyle(card).display !== "none"),
      code: code ? code.textContent : "",
      open: open ? open.getAttribute("href") : "",
      download: document.querySelectorAll('a[href="/XPay.apk"]').length,
      logo: Boolean(logo && logo.complete && logo.naturalWidth > 0),
      sections: document.querySelectorAll("main h2").length,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  })()`);
  check(
    "landing page shows X Pay branding, invite code and APK download CTAs",
    landing.cardShown && landing.code === "XPAY77" && landing.open === "/?ref=XPAY77" &&
      landing.download >= 4 && landing.logo && landing.sections >= 6 && !landing.overflow &&
      errors.length === 0,
    JSON.stringify({ landing, errors })
  );
  const apkRes = await fetch(`${base}/XPay.apk`);
  const apkBuf = new Uint8Array(await apkRes.arrayBuffer());
  check(
    "landing APK download is served",
    apkRes.ok && apkBuf.byteLength > 100000 && apkBuf[0] === 0x50 && apkBuf[1] === 0x4b,
    `HTTP ${apkRes.status} bytes ${apkBuf.byteLength}`
  );

  /* 5. Auto-update probe answers on this deployment. */
  const versionRes = await fetch(`${base}/version.json?t=${Date.now()}`, {
    headers: { "Cache-Control": "no-cache" },
  });
  const version = versionRes.ok ? await versionRes.json() : null;
  check("version.json is served", versionRes.ok && Boolean(version?.version), JSON.stringify(version));
} catch (err) {
  check("smoke run", false, err && err.message);
} finally {
  try {
    if (cdp) await cdp.send("Browser.close");
  } catch {}
  try {
    edgeProc.kill();
  } catch {}
  await sleep(500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
}

for (const r of results) {
  console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok ? "" : "  -> " + r.detail}`);
}
const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
