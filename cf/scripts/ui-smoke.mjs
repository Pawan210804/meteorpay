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
  cdp.on((msg) => {
    if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params.exceptionDetails;
      errors.push(
        `${d.text}${d.exception && d.exception.description ? ": " + d.exception.description.split("\n")[0] : ""}`
      );
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      errors.push(msg.params.args.map((a) => a.value || a.description || "").join(" "));
    } else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
      errors.push(msg.params.entry.text);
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
    const link = document.getElementById("directUpiBtn");
    const href = (link && link.getAttribute("href")) || "";
    const qr = document.querySelector("#upiQrBox svg");
    return {
      shown: /paytm\\.s2yxmys@pty/.test(text),
      link: /pa=paytm\\.s2yxmys@pty/.test(href),
      scheme: /^upi:\\/\\/pay\\?/.test(href),
      params: /[?&]mc=0000(&|$)/.test(href) && /[?&]tr=XP[A-Z0-9]+/.test(href) && /[?&]am=100\\.00/.test(href) && /[?&]cu=INR/.test(href) && !/[?&]pn=/.test(href),
      qr: Boolean(qr && qr.innerHTML.length > 500 && parseInt(qr.getAttribute("width"), 10) >= 140),
      href,
    };
  })()`);
  check("buy sheet uses the configured UPI ID", buyUpi.shown && buyUpi.link, JSON.stringify(buyUpi));
  check("default pay link is the generic upi:// intent", buyUpi.scheme, JSON.stringify(buyUpi));
  check("buy UPI link carries full payment params", buyUpi.params, JSON.stringify(buyUpi));
  check("buy sheet shows a scannable UPI QR", buyUpi.qr, JSON.stringify(buyUpi));
  const buyUpiRetry = await evaluate(`(() => {
    const link = document.getElementById("directUpiBtn");
    const before = link.getAttribute("href");
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true, view: window });
    const stop = (e) => e.preventDefault();
    document.addEventListener("click", stop, true);
    link.dispatchEvent(ev);
    document.removeEventListener("click", stop, true);
    const after = link.getAttribute("href");
    return { changed: before !== after, stillValid: /[?&]tr=XP[A-Z0-9]+/.test(after) };
  })()`);
  check("each pay tap gets a fresh transaction ref", buyUpiRetry.changed && buyUpiRetry.stillValid, JSON.stringify(buyUpiRetry));
  await evaluate(`MP.closeSheet && MP.closeSheet(); MP.closeModal && MP.closeModal(); true`);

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
        return { exists: Boolean(i), value: i ? i.value : "" };
      })()`);
      check(
        "admin settings has the UPI ID field",
        upiField.exists && upiField.value === "paytm.s2yxmys@pty" && errors.length === 0,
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
    }
  } else {
    results.push({ name: "admin checks", ok: true, detail: "skipped (no --admin-phone/--admin-pass)" });
  }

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
