/* ============================================================
   X Pay — application controller
   ============================================================ */
(function () {
  const MP = (window.MP = window.MP || {});
  const S = MP.state;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const A = (p) => "assets/" + p;

  const screenEl = $("#screen");
  const navEl = $("#bottomNav");
  const modalRoot = $("#modalRoot");
  const sheetRoot = $("#sheetRoot");
  const toastWrap = $("#toastWrap");
  const phoneEl = $("#phone");

  MP.ui = {
    screen: null,
    stack: [],
    obStep: 0,
    authMode: "login",
    payMethod: "upi",
    teamTab: 0,
    rankTab: "daily",
    recTab: "all",
    withdrawMethod: "bank",
    cardId: null,
    uploads: {},
    pendingAmount: 0,
    selectedUpiApp: "upi",
    payTimer: null,
    bannerTimer: null,
    splashTimer: null,
  };

  /* ---------------- toast ---------------- */
  let toastTimer = null;
  MP.toast = function (msg) {
    const el = document.createElement("div");
    el.className = "toast";
    el.innerHTML = `${MP.icon("check", 14)} <span>${MP.esc(msg)}</span>`;
    toastWrap.appendChild(el);
    setTimeout(() => {
      el.classList.add("out");
      setTimeout(() => el.remove(), 260);
    }, 2300);
  };

  /* ---------------- modal / sheet ---------------- */
  function openModal(html) {
    modalRoot.innerHTML = html;
    modalRoot.classList.add("open");
  }
  function closeModal() {
    modalRoot.classList.remove("open");
    modalRoot.innerHTML = "";
  }
  function openSheet(html) {
    if (MP.ui.payTimer) { clearInterval(MP.ui.payTimer); MP.ui.payTimer = null; }
    sheetRoot.innerHTML = html;
    sheetRoot.classList.add("open");
    requestAnimationFrame(() => {
      drawAllQRs();
      const p = $("#payTimer");
      if (p) startPayTimer(15 * 60);
    });
  }
  function closeSheet() {
    sheetRoot.classList.remove("open");
    sheetRoot.innerHTML = "";
    if (MP.ui.payTimer) { clearInterval(MP.ui.payTimer); MP.ui.payTimer = null; }
  }
  MP.openModal = openModal;
  MP.openSheet = openSheet;

  function modalWrap(inner, opts = {}) {
    return `<div class="modal ${opts.class || ""}">
      ${opts.closable !== false ? `<button class="modal-close" data-close-modal aria-label="Close">${MP.icon("close", 15)}</button>` : ""}
      ${inner}
    </div>`;
  }
  function sheetWrap(inner) {
    return `<div class="sheet">
      <div class="sheet-grab"></div>
      <div class="sheet-head"><div class="sheet-title">${inner.title || ""}</div><button class="sheet-close" data-close-sheet aria-label="Close">${MP.icon("close", 15)}</button></div>
      ${inner.body || ""}
    </div>`;
  }

  function successModal(title, sub, extra = "", img = "public/success.png") {
    return modalWrap(`
      <img class="modal-img" src="${A(img)}" alt="" />
      <div class="modal-title">${title}</div>
      <div class="modal-sub">${sub}</div>
      ${extra}
      <button class="btn btn-primary btn-block mt16" data-close-modal>Done</button>
    `);
  }

  function confirmModal(title, sub, action, label = "Confirm", danger = false) {
    return modalWrap(`
      <div class="badge-icon" style="margin:0 auto 12px;width:54px;height:54px;border-radius:18px">${MP.icon(danger ? "alert" : "info", 24)}</div>
      <div class="modal-title">${title}</div>
      <div class="modal-sub">${sub}</div>
      <div class="row gap8 mt20">
        <button class="btn btn-outline grow" data-close-modal>Cancel</button>
        <button class="btn ${danger ? "btn-danger" : "btn-primary"} grow" data-action="${action}">${label}</button>
      </div>
    `);
  }

  /* ---------------- routing ---------------- */

  function renderNav(route) {
    if (S.loggedIn && MP.isRoot(route)) {
      navEl.innerHTML = MP.bottomNav(route);
      navEl.classList.remove("hidden");
    } else {
      navEl.innerHTML = "";
      navEl.classList.add("hidden");
    }
  }

  function afterRender(route, keepScroll) {
    renderNav(route);
    screenEl.classList.toggle("no-scroll", route === "support");
    if (!keepScroll) screenEl.scrollTop = 0;
    drawAllQRs();
    startBanner();
    const chat = $("#chatBody");
    if (chat) chat.scrollTop = chat.scrollHeight;
  }

  MP.render = function (keepScroll = false) {
    const route = MP.ui.screen || "splash";
    const y = screenEl.scrollTop;
    const fn = MP.screens[route];
    if (!fn) { MP.ui.screen = "home"; return MP.render(false); }
    screenEl.innerHTML = fn();
    if (keepScroll) screenEl.scrollTop = y; else screenEl.scrollTop = 0;
    afterRender(route, keepScroll);
  };

  MP.go = function (route) {
    if (S.loggedIn && route === "home") MP.ui.stack = ["home"];
    else if (MP.isRoot(route)) MP.ui.stack = [route];
    else {
      if (MP.ui.screen && MP.ui.screen !== route && !MP.ui.stack.includes(route)) MP.ui.stack.push(route);
      if (!MP.ui.stack.length) MP.ui.stack = ["home"];
    }
    MP.ui.screen = route;
    MP.render(false);
  };

  MP.back = function () {
    if (MP.ui.stack.length > 1) {
      MP.ui.stack.pop();
      MP.ui.screen = MP.ui.stack[MP.ui.stack.length - 1];
    } else {
      MP.ui.screen = S.loggedIn ? "home" : "login";
      MP.ui.stack = [MP.ui.screen];
    }
    MP.render(false);
  };

  /* ---------------- QR ---------------- */
  function drawQR(canvas) {
    const data = canvas.dataset.qr || "X Pay";
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, W, W);
    const n = 29;
    const pad = 10;
    const cell = (W - pad * 2) / n;
    ctx.fillStyle = "#151a35";
    let h = 2166136261;
    for (let i = 0; i < data.length; i++) {
      h ^= data.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const rnd = () => {
      h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
      return ((h >>> 0) % 1000) / 1000;
    };
    const inFinder = (x, y) => (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (inFinder(x, y)) continue;
        if (rnd() > 0.54) {
          ctx.fillRect(pad + x * cell, pad + y * cell, cell * 0.92, cell * 0.92);
        }
      }
    }
    const finder = (fx, fy) => {
      ctx.fillStyle = "#151a35";
      ctx.fillRect(pad + fx * cell, pad + fy * cell, cell * 7, cell * 7);
      ctx.fillStyle = "#fff";
      ctx.fillRect(pad + (fx + 1) * cell, pad + (fy + 1) * cell, cell * 5, cell * 5);
      ctx.fillStyle = "#151a35";
      ctx.fillRect(pad + (fx + 2) * cell, pad + (fy + 2) * cell, cell * 3, cell * 3);
    };
    finder(0, 0); finder(n - 7, 0); finder(0, n - 7);
  }
  function drawAllQRs() {
    $$("canvas[data-qr]").forEach((c) => { try { drawQR(c); } catch (e) {} });
  }

  /* ---------------- banner carousel ---------------- */
  function startBanner() {
    if (MP.ui.bannerTimer) { clearInterval(MP.ui.bannerTimer); MP.ui.bannerTimer = null; }
    const track = $("#bannerTrack");
    if (!track) return;
    const slides = $$(".banner-slide", track);
    const dots = $$("#bannerDots i");
    let i = 0;
    track.style.transform = "translateX(0)";
    MP.ui.bannerTimer = setInterval(() => {
      i = (i + 1) % slides.length;
      track.style.transform = `translateX(-${i * 100}%)`;
      dots.forEach((d, di) => d.classList.toggle("active", di === i));
    }, 4500);
  }

  /* ---------------- payment timer ---------------- */
  function startPayTimer(seconds) {
    const el = $("#payTimer");
    if (!el) return;
    let left = seconds;
    const tick = () => {
      const m = String(Math.floor(left / 60)).padStart(2, "0");
      const s = String(left % 60).padStart(2, "0");
      el.textContent = `${m}:${s}`;
      if (left <= 0) {
        clearInterval(MP.ui.payTimer);
        MP.ui.payTimer = null;
        el.textContent = "Expired";
      }
      left--;
    };
    tick();
    MP.ui.payTimer = setInterval(tick, 1000);
  }

  /* ---------------- clipboard ---------------- */
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      MP.toast("Copied to clipboard");
    } catch (e) {
      MP.toast("Copy failed — " + text);
    }
  }

  /* ---------------- share ---------------- */
  function inviteLink() {
    const live = location.protocol === "http:" || location.protocol === "https:";
    const origin = live && !/meteorpay/i.test(location.hostname)
      ? location.origin
      : "https://xpay-app.pages.dev";
    return `${origin}/?ref=${encodeURIComponent(S.user.inviteCode)}`;
  }
  function openShare() {
    const link = inviteLink();
    openSheet(sheetWrap({
      title: "Invite friends",
      body: `
        <div class="center" style="padding:4px 0 14px">
          <img src="${A("inviteReward/t1.png")}" alt="" style="width:190px;margin:0 auto" />
          <div class="small muted" style="margin-top:8px">Share your code · earn up to ₹800</div>
        </div>
        <div class="copy-line mb12">
          <div><div class="cl-label">Your invite code</div><div class="cl-value">${MP.esc(S.user.inviteCode)}</div></div>
          <button class="copy-btn" data-copy="${MP.esc(S.user.inviteCode)}">Copy</button>
        </div>
        <div class="copy-line mb16">
          <div><div class="cl-label">Invite link</div><div class="cl-value" style="font-size:10.5px">${MP.esc(link)}</div></div>
          <button class="copy-btn" data-copy="${link}">Copy</button>
        </div>
        <div class="row" style="justify-content:space-between;padding:0 6px 6px">
          <button class="center" data-share="whatsapp" style="display:flex;flex-direction:column;gap:6px;align-items:center;font-size:10px;font-weight:700;color:#666c83"><img class="share-ic" src="${A("team/F-ws.png")}" alt="" />WhatsApp</button>
          <button class="center" data-share="telegram" style="display:flex;flex-direction:column;gap:6px;align-items:center;font-size:10px;font-weight:700;color:#666c83"><img class="share-ic" src="${A("team/F-tg.png")}" alt="" />Telegram</button>
          <button class="center" data-share="facebook" style="display:flex;flex-direction:column;gap:6px;align-items:center;font-size:10px;font-weight:700;color:#666c83"><img class="share-ic" src="${A("team/F-fb.png")}" alt="" />Facebook</button>
          <button class="center" data-share="copy" style="display:flex;flex-direction:column;gap:6px;align-items:center;font-size:10px;font-weight:700;color:#666c83"><img class="share-ic" src="${A("team/F-share.png")}" alt="" />Copy link</button>
        </div>
        <div class="info-note blue mt16">${MP.icon("info", 15)}<span>Your friend must enter code <b>${MP.esc(S.user.inviteCode)}</b> when registering. Rewards unlock after their first purchase.</span></div>
      `,
    }));
  }

  function shareTo(platform) {
    const link = inviteLink();
    const text = `Join X Pay with my code ${S.user.inviteCode} and get a ₹50 welcome bonus! ${link}`;
    if (platform === "copy") return copyText(link);
    const urls = {
      whatsapp: `https://wa.me/?text=${encodeURIComponent(text)}`,
      telegram: `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent("Join X Pay with my code " + S.user.inviteCode)}`,
      facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}`,
    };
    if (urls[platform]) {
      window.open(urls[platform], "_blank", "noopener");
      MP.toast("Opening " + platform.charAt(0).toUpperCase() + platform.slice(1) + "…");
    }
  }

  /* ---------------- helpers ---------------- */
  function findTx(id) {
    return S.transactions.find((t) => t.id === id);
  }

  /* ---------------- auth ---------------- */
  function submitAuth(e) {
    e.preventDefault();
    const phone = ($("#authPhone") || {}).value || "";
    const pass = ($("#authPassword") || {}).value || "";
    const name = ($("#regName") || {}).value || "";
    const email = ($("#regEmail") || {}).value || "";
    const invite = ($("#regInvite") || {}).value || "";
    let ok = true;
    const phoneErr = $("#phoneError");
    const passErr = $("#passError");
    const emailErr = $("#emailError");
    if (phoneErr) phoneErr.textContent = "";
    if (passErr) passErr.textContent = "";
    if (emailErr) emailErr.textContent = "";
    if (!/^\d{10}$/.test(phone.trim())) {
      if (phoneErr) phoneErr.textContent = "Please enter a valid 10-digit mobile number.";
      ok = false;
    }
    if (pass.length < (MP.ui.authMode === "register" ? 8 : 1)) {
      if (passErr) passErr.textContent = "Password must be at least 8 characters.";
      ok = false;
    }
    if (MP.ui.authMode === "register" && name.trim().length < 2) {
      if (phoneErr) phoneErr.textContent = "Please enter your full name.";
      ok = false;
    }
    if (MP.ui.authMode === "register" && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      if (emailErr) emailErr.textContent = "Please enter a valid email address.";
      ok = false;
    }
    if (!ok) return;

    const btn = $("#authBtn");
    const mode = MP.ui.authMode;
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Please wait…'; }

    setTimeout(async () => {
      if (!MP.remote) {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = (mode === "register" ? "Create Account" : "Login") + " " + MP.icon("arrowUpRight", 18);
        }
        const target = mode === "register" ? $("#phoneError") : $("#passError");
        const message = "X Pay is temporarily unavailable. Please check your connection and try again.";
        if (target) target.textContent = message;
        else MP.toast(message);
        return;
      }
      try {
        await MP.login({ mode, phone: phone.trim(), email: email.trim(), password: pass, name: name.trim(), invite: invite.trim() });
        S.loggedIn = true;
        MP.ui.stack = ["home"];
        MP.go("home");
        MP.toast(mode === "register" ? "Account created" : "Welcome back, " + S.user.name.split(" ")[0]);
      } catch (err) {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = (mode === "register" ? "Create Account" : "Login") + " " + MP.icon("arrowUpRight", 18);
        }
        const target =
          mode === "register"
            ? /email/i.test(err.message)
              ? $("#emailError")
              : $("#phoneError")
            : $("#passError");
        if (target) target.textContent = err.message;
        else MP.toast(err.message);
      }
    }, 650);
  }

  /* ---------------- auth extras ---------------- */
  function togglePassword() {
    const input = $("#authPassword");
    if (!input) return;
    const btn = $('[data-action="toggle-password"]');
    if (input.type === "password") {
      input.type = "text";
      if (btn) btn.innerHTML = MP.icon("eyeOff", 18);
    } else {
      input.type = "password";
      if (btn) btn.innerHTML = MP.icon("eye", 18);
    }
  }

  /* Forgot password: the customer picks the new password here. If admin has
     auto-approve on it applies at once; otherwise support verifies them on
     Telegram and approves or rejects it from the back office. */
  function openForgotSheet() {
    const phone = (($("#authPhone") || {}).value || "").replace(/\D/g, "").slice(0, 10);
    openSheet(sheetWrap({
      title: "Forgot password",
      body: `
        <form id="forgotForm" novalidate>
          <div class="field">
            <label class="label">Registered mobile number</label>
            <div class="input-wrap soft"><span class="prefix">+91</span><span class="input-icon" style="margin-left:2px">${MP.icon("phone", 18)}</span><input id="forgotPhone" type="tel" inputmode="numeric" maxlength="10" placeholder="10-digit mobile number" value="${MP.esc(phone)}" autocomplete="tel" /></div>
          </div>
          <div class="field">
            <label class="label">Registered email address</label>
            <div class="input-wrap soft"><span class="input-icon">${MP.icon("mail", 18)}</span><input id="forgotEmail" type="email" inputmode="email" placeholder="you@example.com" autocomplete="email" /></div>
          </div>
          <div class="field">
            <label class="label">New password</label>
            <div class="input-wrap soft"><span class="input-icon">${MP.icon("lock", 18)}</span><input id="forgotPass" type="password" placeholder="Create a password (min 8)" autocomplete="new-password" /></div>
          </div>
          <div class="field">
            <label class="label">Confirm new password</label>
            <div class="input-wrap soft"><span class="input-icon">${MP.icon("lock", 18)}</span><input id="forgotPass2" type="password" placeholder="Re-enter new password" autocomplete="new-password" /></div>
          </div>
          <div class="form-error" id="forgotError"></div>
          <button class="btn btn-primary btn-block mt8" type="submit">Reset password</button>
          <div class="tiny muted mt12" style="text-align:center;line-height:1.6">If auto-approve is on, your password changes immediately. Otherwise our team verifies you on Telegram @Xpayofficial0 before it works.</div>
        </form>`,
    }));
  }

  function submitForgot(e) {
    const phone = (($("#forgotPhone") || {}).value || "").trim();
    const email = (($("#forgotEmail") || {}).value || "").trim();
    const p1 = ($("#forgotPass") || {}).value || "";
    const p2 = ($("#forgotPass2") || {}).value || "";
    const err = $("#forgotError");
    const fail = (msg) => { if (err) err.textContent = msg; else MP.toast(msg); };
    if (err) err.textContent = "";
    if (!/^\d{10}$/.test(phone)) return fail("Enter your registered 10-digit mobile number.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail("Enter your registered email address.");
    if (p1.length < 8) return fail("New password must be at least 8 characters.");
    if (p1 !== p2) return fail("Passwords do not match.");
    const btn = e.target.querySelector('button[type="submit"]');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Please wait…'; }
    MP.api("/auth/forgot", { method: "POST", body: { phone, email, password: p1 } })
      .then((res) => {
        closeSheet();
        if (res && res.approved) {
          openModal(modalWrap(`
            <div class="badge-icon" style="margin:0 auto 12px;width:54px;height:54px;border-radius:18px">${MP.icon("check", 26)}</div>
            <div class="modal-title">Password changed</div>
            <div class="modal-sub">Your password reset was approved automatically. Sign in with your new password.</div>
            <button class="btn btn-primary btn-block mt16" data-close-modal>Go to login</button>
          `));
          return;
        }
        openModal(modalWrap(`
          <div class="badge-icon" style="margin:0 auto 12px;width:54px;height:54px;border-radius:18px">${MP.icon("telegram", 24)}</div>
          <div class="modal-title">Request sent</div>
          <div class="modal-sub">Your reset request is waiting for approval. Message <b>@Xpayofficial0</b> on Telegram from your registered number. Once approved, sign in with your new password.</div>
          <a class="btn btn-primary btn-block mt16" href="https://t.me/Xpayofficial0" target="_blank" rel="noopener">Open Telegram support</a>
          <button class="btn btn-ghost btn-block mt4" data-close-modal>Close</button>
        `));
      })
      .catch((err) => {
        if (btn) { btn.disabled = false; btn.innerHTML = "Reset password"; }
        fail(err.message);
      });
  }

  /* ---------------- buy flow ---------------- */
  const UPI_APPS = [
    { id: "upi", name: "Any UPI app", short: "UPI", cls: "anyupi" },
    { id: "phonepe", name: "PhonePe", short: "Pe", cls: "phonepe" },
    { id: "gpay", name: "Google Pay", short: "G", cls: "gpay" },
    { id: "paytm", name: "Paytm", short: "Paytm", cls: "paytm" },
    { id: "bhim", name: "BHIM", short: "BHIM", cls: "bhim" },
  ];
  MP.UPI_APPS = UPI_APPS;

  MP.getBuyBonusPct = function (amount) {
    const n = Number(amount) || 0;
    if (n >= 30000) return 18;
    if (n >= 20000) return 15;
    if (n >= 15000) return 12;
    if (n >= 10000) return 8;
    if (n >= 5000) return 5;
    if (n >= 100) return 3;
    return 0;
  };

  MP.upiId = function () {
    return (MP.state && MP.state.config && MP.state.config.upi_id) || "";
  };

  MP.upiName = function () {
    return (MP.state && MP.state.config && MP.state.config.upi_name) || "";
  };

  MP.buyQr = function () {
    const qr = MP.state && MP.state.config && MP.state.config.buy_qr;
    return typeof qr === "string" && /^data:image\//.test(qr) ? qr : "";
  };

  // UPI URI encoded into the auto-generated QR; personal VPAs omit pn so the
  // app resolves the account holder name itself and cannot mismatch.
  MP.upiQrUri = function () {
    const pa = MP.upiId().trim();
    if (!MP.isMerchantUpi(pa)) return `upi://pay?pa=${pa}&cu=INR`;
    const pn = encodeURIComponent(MP.upiName().trim());
    return `upi://pay?pa=${pa}&pn=${pn}&cu=INR`;
  };

  function upiQrDataUrl() {
    if (typeof qrcode !== "function") return "";
    try {
      if (qrcode.stringToBytesFuncs && qrcode.stringToBytesFuncs["UTF-8"]) {
        qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];
      }
      const qr = qrcode(0, "M");
      qr.addData(MP.upiQrUri());
      qr.make();
      return qr.createDataURL(6, 12);
    } catch (e) {
      return "";
    }
  }

  // Only @pty handles are merchant VPAs. Personal VPAs fail in every UPI app
  // when an intent carries pn/am/tr/tn/mc (name mismatch / merchant-only
  // checks), so they get the same payee-only link as typing the UPI ID by hand.
  // shortcut: only @pty VPAs are treated as merchant; upgrade to an admin flag
  // when another verified merchant handle is onboarded.
  MP.isMerchantUpi = function (id) {
    const vpa = String(id || MP.upiId()).trim().toLowerCase();
    return /@pty$/.test(vpa);
  };

  MP.getUpiUrl = function (app, amount) {
    const prefix =
      app === "phonepe" ? "phonepe://pay?" :
      app === "gpay" ? "tez://upi/pay?" :
      app === "paytm" ? "paytmmp://pay?" :
      app === "bhim" ? "bhim://pay?" :
      "upi://pay?";
    const pa = MP.upiId();
    if (!MP.isMerchantUpi(pa)) return `${prefix}pa=${pa}&cu=INR`;
    const pn = encodeURIComponent(MP.upiName());
    const tr = "XP" + Date.now().toString(36).toUpperCase() + Math.floor(Math.random() * 1679616).toString(36).toUpperCase().padStart(4, "0");
    const tn = encodeURIComponent("X Pay Deposit");
    const amt = Number(amount);
    return `${prefix}pa=${pa}&pn=${pn}&mc=5999&tr=${tr}&tn=${tn}${amt > 0 ? `&am=${amt.toFixed(2)}` : ""}&cu=INR`;
  };

  function renderUpiQr() {
    const box = $("#upiQrBox");
    if (!box) return;
    // Admin-uploaded QR wins; otherwise generate one from the current backend UPI ID and payee name.
    const src = MP.buyQr() || upiQrDataUrl();
    box.innerHTML = src
      ? `<img src="${MP.esc(src)}" alt="Scan to pay with any UPI app" style="width:220px;height:auto;max-width:100%;display:block" />`
      : `<div class="small muted" style="width:220px;padding:18px;text-align:center">QR unavailable - use Copy UPI ID below.</div>`;
  }

  function buySubmit() {
    const input = $("#buyAmount");
    const amount = Math.floor(Number(input ? input.value : 0));
    const err = $("#buyError");
    if (err) err.textContent = "";
    if (!amount || amount < 100) {
      if (err) err.textContent = "Minimum purchase is ₹100.";
      return;
    }
    if (amount > 100000) {
      if (err) err.textContent = "Maximum purchase is ₹1,00,000 per order.";
      return;
    }
    MP.ui.pendingAmount = amount;
    const method = MP.ui.payMethod;
    const bonusPct = MP.getBuyBonusPct(amount);
    const bonus = Math.round(amount * (bonusPct / 100));
    const upi = MP.upiId();
    const acct = "5021 4478 9902 1145";
    const ifsc = "HDFC0002451";
    const merchantUpi = MP.isMerchantUpi(upi);
    const selectedApp = UPI_APPS.some((a) => a.id === MP.ui.selectedUpiApp) ? MP.ui.selectedUpiApp : "upi";
    const selectedAppObj = UPI_APPS.find((a) => a.id === selectedApp) || UPI_APPS[0];
    const upiUri = MP.getUpiUrl(selectedApp, amount);
    delete MP.ui.uploads.pay;

    openSheet(sheetWrap({
      title: "Complete payment",
      body: `
        <div class="pay-amount">
          <div class="pa-label">Amount to pay</div>
          <div class="pa-value"><small>₹</small>${MP.fmt(amount, 0)}</div>
          <div class="row center gap6 mt8" style="justify-content:center"><span class="chip primary">+ ₹${bonus} bonus RP (+${bonusPct}%)</span><span class="countdown">${MP.icon("clock", 12)} <span id="payTimer">15:00</span></span></div>
        </div>
        ${method === "upi" ? `
          <div class="upi-pay-box mb12">
            <div style="display:inline-block;background:#fff;padding:8px;border-radius:14px;line-height:0" id="upiQrWrap">
              <div id="upiQrBox" role="img" aria-label="UPI payment QR"></div>
            </div>
            <div class="tiny muted center mt8">Scan this QR with any UPI app and pay <b>₹${MP.fmt(amount, 0)}</b></div>
          </div>
          <div class="upi-pay-box mb12">
            <div class="upi-apps-label mb8">Pay with any UPI app:</div>
            <div class="upi-app-grid">
              ${UPI_APPS.map((a) => `
                <a class="upi-app-btn ${a.id === selectedApp ? "active" : ""}" href="${MP.esc(MP.getUpiUrl(a.id, amount))}" data-action="select-upi-app" data-app="${a.id}">
                  <span class="upi-app-logo ${a.cls}">${a.short}</span>
                  <span class="upi-app-name">${a.name}</span>
                </a>
              `).join("")}
            </div>
            <div class="tiny muted center mt8">${
              merchantUpi
                ? "Tap an app logo to open it with payee, UPI ID and amount filled."
                : `Tap an app logo to open it with the UPI ID filled, then enter <b>₹${MP.fmt(amount, 0)}</b> in the app.`
            }</div>
            <a id="directUpiBtn" class="btn btn-primary btn-block mt10 direct-pay-btn" href="${MP.esc(upiUri)}">
              ${MP.icon("arrowUpRight", 16)} <span>Pay via <b id="directUpiAppName">${selectedAppObj.name}</b></span>
            </a>
            <div class="tiny muted center mt8">${
              merchantUpi
                ? `Payee UPI ID, name and amount are pre-filled. Check <b>${MP.esc(MP.upiName())}</b> before paying.`
                : "The UPI app fetches the payee name from the UPI ID. Enter the amount shown above to match this order."
            }</div>
          </div>
          ${
            merchantUpi
              ? ""
              : `<div class="copy-line mb10"><div><div class="cl-label">Amount to enter</div><div class="cl-value">₹${MP.fmt(amount, 0)}</div></div><button type="button" class="copy-btn" data-copy="${amount}">Copy amount</button></div>`
          }
          <div class="copy-line mb10"><div><div class="cl-label">UPI ID · ${MP.esc(MP.upiName())}</div><div class="cl-value font-mono">${MP.esc(upi)}</div></div><button type="button" class="copy-btn" data-copy="${MP.esc(upi)}">Copy UPI ID</button></div>
        ` : `
          <div class="copy-line mb8"><div><div class="cl-label">Account name</div><div class="cl-value">X Pay Retail Pvt Ltd</div></div><button class="copy-btn" data-copy="X Pay Retail Pvt Ltd">Copy</button></div>
          <div class="copy-line mb8"><div><div class="cl-label">Account number</div><div class="cl-value">${MP.esc(acct)}</div></div><button class="copy-btn" data-copy="${MP.esc(acct.replace(/ /g, ""))}">Copy</button></div>
          <div class="copy-line mb12"><div><div class="cl-label">IFSC</div><div class="cl-value">${MP.esc(ifsc)}</div></div><button class="copy-btn" data-copy="${MP.esc(ifsc)}">Copy</button></div>
        `}
        <div class="info-note blue">${MP.icon("info", 15)}<span>After paying in your UPI app, copy the <b>12-digit UTR</b> / reference number from your payment app and paste below:</span></div>
        <label class="label mt12">UTR / reference number</label>
        <div class="input-wrap soft"><span class="input-icon">${MP.icon("list", 18)}</span><input id="payUtr" type="text" inputmode="numeric" maxlength="12" placeholder="Enter 12-digit UTR" /></div>
        <div class="form-error" id="payError"></div>
        <label class="label mt12">Payment screenshot</label>
        <label class="upload-box" style="min-height:84px" id="payUpload">
          <input type="file" accept="image/*" data-upload="pay" />
          <span class="u-icon">${MP.icon("image", 18)}</span>
          <span class="u-text">Tap to upload payment screenshot</span>
        </label>
        <button class="btn btn-primary btn-block mt16" data-action="confirm-buy">I have paid ₹${MP.fmt(amount, 0)}</button>
        <div class="tiny muted center mt8">Secured by X Pay · never share your OTP</div>
      `,
    }));
    renderUpiQr();
  }

  function proofDataUrl(file) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onerror = () => resolve(null);
      reader.onload = () => {
        const raw = String(reader.result || "");
        const img = new Image();
        img.onerror = () => resolve(raw.length <= 2000000 ? raw : null);
        img.onload = () => {
          try {
            const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            let out = canvas.toDataURL("image/jpeg", 0.75);
            if (out.length > 2000000) out = canvas.toDataURL("image/jpeg", 0.55);
            resolve(out.length <= 2000000 ? out : null);
          } catch (e) {
            resolve(raw.length <= 2000000 ? raw : null);
          }
        };
        img.src = raw;
      };
      reader.readAsDataURL(file);
    });
  }

  async function confirmBuy() {
    const utr = ($("#payUtr") || {}).value || "";
    const err = $("#payError");
    if (err) err.textContent = "";
    const file = MP.ui.uploads.pay;
    if (!file) {
      if (err) err.textContent = "Please upload the payment screenshot.";
      return;
    }
    if (!/^[A-Za-z0-9]{8,16}$/.test(utr.trim())) {
      if (err) err.textContent = "Enter the 8–16 character UTR / reference number.";
      return;
    }
    const proof = await proofDataUrl(file);
    if (!proof) {
      if (err) err.textContent = "Could not read that screenshot. Choose a different image.";
      return;
    }
    const amount = MP.ui.pendingAmount;
    const method = MP.ui.payMethod;

    MP.api("/orders/buy", {
      method: "POST",
      idempotencyKey: `buy-${MP.ui.pendingAmount}-${utr.trim().toUpperCase()}`,
      body: { amount, method, utr: utr.trim(), proof },
    })
      .then((r) => {
        MP.hydrate(r.state);
        delete MP.ui.uploads.pay;
        closeSheet();
        showBuySuccess(r.order, amount, Number((r.order.meta && r.order.meta.bonus) || 0));
      })
      .catch((e) => {
        if (err) err.textContent = e.message;
      });
  }

  function showBuySuccess(tx, amount, bonus) {
    openModal(successModal(
      "Payment submitted",
      `Your payment of <b>₹${MP.fmt(amount, 0)}</b> has been submitted for manual verification. RP is credited only after an authorised X Pay admin approves the payment.`,
      `<div class="card-flat mt16" style="text-align:left">
        <div class="kv"><span class="k">Order ID</span><span class="v">${tx.id}</span></div>
        <div class="kv"><span class="k">Amount paid</span><span class="v">₹${MP.fmt(amount, 0)}</span></div>
        <div class="kv"><span class="k">Bonus</span><span class="v text-green">+ ₹${bonus}</span></div>
        <div class="kv"><span class="k">Status</span><span class="v">${MP.statusChip(tx.status || "pending")}</span></div>
      </div>`,
      "public/success.png"
    ));
  }

  /* ---------------- sell flow ---------------- */
  function sellSubmit() {
    const amount = Math.floor(Number(($("#sellAmount") || {}).value || 0));
    const err = $("#sellError");
    if (err) err.textContent = "";
    if (!amount || amount < 100) { if (err) err.textContent = "Minimum sell amount is ₹100."; return; }
    if (amount > S.balances.rp) { if (err) err.textContent = "Amount exceeds your RP balance."; return; }
    const fee = amount * 0.02;
    const net = amount - fee;
    const usdt = net / MP.RATE_USDT;
    const card = S.cards.find((c) => String(c.id) === String(MP.ui.cardId)) || S.cards[0];
    openSheet(sheetWrap({
      title: "Confirm sell order",
      body: `
        <div class="pay-amount">
          <div class="pa-label">You are selling</div>
          <div class="pa-value"><small>₹</small>${MP.fmt(amount, 0)}</div>
          <div class="tiny muted mt4">≈ ${MP.fmt(usdt)} USDT after 2% fee</div>
        </div>
        <div class="card-flat mb12">
          <div class="kv"><span class="k">Exchange rate</span><span class="v">₹${MP.RATE_USDT}.00 / USDT</span></div>
          <div class="kv"><span class="k">Fee (2%)</span><span class="v">₹${MP.fmt(fee)}</span></div>
          <div class="kv"><span class="k">Settlement</span><span class="v">${card ? card.kind === "upi" ? "UPI · " + card.upi : "Bank · " + card.bank : "USDT wallet"}</span></div>
          <div class="divider"></div>
          <div class="kv total"><span class="k">You receive</span><span class="v">${MP.fmt(usdt)} USDT</span></div>
        </div>
        <div class="info-note">${MP.icon("info", 15)}<span>RP will be deducted once the order is completed. Settlement is usually within 30 minutes.</span></div>
        <button class="btn btn-primary btn-block mt16" data-action="confirm-sell" data-amount="${amount}">Confirm sell ₹${MP.fmt(amount, 0)}</button>
        <div class="tiny muted center mt8">By confirming you accept the exchange rate and fees.</div>
      `,
    }));
  }

  function confirmSell(amount) {
    const fee = amount * 0.02;
    const usdt = (amount - fee) / MP.RATE_USDT;
    const card = S.cards.find((c) => String(c.id) === String(MP.ui.cardId)) || S.cards[0];

    MP.api("/orders/sell", {
      method: "POST",
      body: { amount, cardId: card ? Number(card.id) : null },
    })
      .then((r) => {
        MP.hydrate(r.state);
        closeSheet();
        const meta = r.order.meta || {};
        showSellSuccess(r.order, amount, fee, Number(meta.receive) || usdt);
      })
      .catch((e) => MP.toast(e.message));
  }

  function showSellSuccess(tx, amount, fee, usdt) {
    openModal(successModal(
      "Sell order placed",
      `You sold <b>₹${MP.fmt(amount, 0)} RP</b>. You will receive <b>${MP.fmt(usdt)} USDT</b> after processing.`,
      `<div class="card-flat mt16" style="text-align:left">
        <div class="kv"><span class="k">Order ID</span><span class="v">${tx.id}</span></div>
        <div class="kv"><span class="k">Fee</span><span class="v">₹${MP.fmt(fee)}</span></div>
        <div class="kv"><span class="k">You receive</span><span class="v text-green">${MP.fmt(usdt)} USDT</span></div>
        <div class="kv"><span class="k">Status</span><span class="v">${MP.statusChip(tx.status || "pending")}</span></div>
      </div>`
    ));
  }

  /* ---------------- recharge flow ---------------- */
  async function rechargeSubmit() {
    const amount = Number(($("#rechargeAmount") || {}).value || 0);
    const err = $("#rechargeError");
    if (err) err.textContent = "";
    if (!amount || amount < 100) { if (err) err.textContent = "Minimum deposit is 100 USDT."; return; }
    const file = MP.ui.uploads.recharge;
    if (!file) { if (err) err.textContent = "Please upload the payment screenshot."; return; }
    const proof = await proofDataUrl(file);
    if (!proof) { if (err) err.textContent = "Could not read that screenshot. Choose a different image."; return; }
    const net = "BINANCE";

    MP.api("/orders/recharge", { method: "POST", body: { amount, network: net, proof } })
      .then((r) => {
        MP.hydrate(r.state);
        delete MP.ui.uploads.recharge;
        showRechargeSuccess(r.order, amount, "Binance");
      })
      .catch((e) => {
        if (err) err.textContent = e.message;
      });
  }

  function showRechargeSuccess(tx, amount, net) {
    const bonus = amount >= 500 ? 5000 : amount >= 300 ? 2000 : amount >= 100 ? 500 : 0;
    openModal(successModal(
      "Deposit processing",
      `Your deposit of <b>${MP.fmt(amount)} USDT</b> via <b>${net}</b> is processing and requires admin approval. The <b>₹${MP.fmt(bonus, 0)} RP bonus</b> will be credited only after approval.`, 
      `<div class="card-flat mt16" style="text-align:left">
        <div class="kv"><span class="k">Order ID</span><span class="v">${tx.id}</span></div>
        <div class="kv"><span class="k">Method</span><span class="v">${net}</span></div>
        <div class="kv"><span class="k">Expected credit</span><span class="v text-green">${MP.fmt(amount)} USDT</span></div>
         <div class="kv"><span class="k">RP bonus</span><span class="v text-green">+ ₹${MP.fmt(bonus, 0)}</span></div>
        <div class="kv"><span class="k">Status</span><span class="v">${MP.statusChip(tx.status || "pending")}</span></div>
      </div>`
    ));
  }

  /* ---------------- offline flow ---------------- */
  function offlineSubmit() {
    const amount = Math.floor(Number(($("#offlineAmount") || {}).value || 0));
    const utr = ($("#offlineUtr") || {}).value || "";
    const err = $("#offlineError");
    if (err) err.textContent = "";
    if (!amount || amount < 100) { if (err) err.textContent = "Minimum deposit is ₹100."; return; }
    if (!/^[A-Za-z0-9]{8,16}$/.test(utr.trim())) { if (err) err.textContent = "Enter a valid UTR / reference number."; return; }

    MP.api("/orders/offline", { method: "POST", body: { amount, utr: utr.trim() } })
      .then((r) => {
        MP.hydrate(r.state);
        showOfflineSuccess(r.order, amount, Number((r.order.meta && r.order.meta.bonus) || 0));
      })
      .catch((e) => {
        if (err) err.textContent = e.message;
      });
  }

  function showOfflineSuccess(tx, amount, bonus) {
    openModal(successModal(
      "Deposit submitted",
      `Your offline deposit of <b>₹${MP.fmt(amount, 0)}</b> is being verified. RP will be credited after approval.`,
      `<div class="card-flat mt16" style="text-align:left">
        <div class="kv"><span class="k">Order ID</span><span class="v">${tx.id}</span></div>
        <div class="kv"><span class="k">Store</span><span class="v">#MP-204</span></div>
        <div class="kv"><span class="k">Bonus RP</span><span class="v text-green">+ ₹${bonus}</span></div>
        <div class="kv"><span class="k">Status</span><span class="v">${MP.statusChip(tx.status || "pending")}</span></div>
      </div>`
    ));
  }

  /* ---------------- rewards ---------------- */
  function claimDay(day) {
    MP.api("/rewards/newcomer/claim", { method: "POST" })
      .then((r) => {
        MP.hydrate(r.state);
        MP.render(true);
        const amount = r.amount / 100;
        openModal(successModal(
          `₹${MP.fmt(amount, 0)} claimed!`,
          `Day ${r.day} reward has been added to your RP balance. Come back tomorrow for the next one.`,
          `<div class="row center gap8 mt12" style="justify-content:center"><span class="chip gold">Streak ${r.claimed} days</span><span class="chip success">+₹${MP.fmt(amount, 0)}</span></div>`,
          "newAward/get.png"
        ));
      })
      .catch((e) => MP.toast(e.message));
  }

  function claimInvite(level, reward) {
    MP.api(`/rewards/invite/${level}/claim`, { method: "POST" })
      .then((r) => {
        MP.hydrate(r.state);
        MP.render(true);
        openModal(successModal(
          `₹${MP.fmt(r.amount / 100, 0)} claimed!`,
          "Your invitation milestone reward has been credited to your RP balance.",
          "",
          "inviteReward/reComplete.png"
        ));
      })
      .catch((e) => MP.toast(e.message));
  }

  /* ---------------- transaction details ---------------- */
  function openTxDetail(id) {
    const tx = findTx(id);
    if (!tx) return;
    const img = tx.status === "success" ? "public/success.png" : tx.status === "failed" ? "public/fail.png" : "buyRP/waitIcon.png";
    const metaRows = Object.entries(tx.meta || {})
      .filter(([k]) => !["bonus", "receive"].includes(k))
      .map(([k, v]) => `<div class="kv"><span class="k">${MP.esc(k.charAt(0).toUpperCase() + k.slice(1))}</span><span class="v">${MP.esc(v)}</span></div>`)
      .join("");
    openModal(modalWrap(`
      <img class="modal-img" src="${A(img)}" alt="" style="${tx.status === "pending" ? "width:52px" : ""}" />
      <div class="modal-title">${MP.esc(tx.title)}</div>
      <div class="modal-sub">${MP.statusChip(tx.status)}</div>
      <div class="card-flat mt16" style="text-align:left">
        <div class="kv"><span class="k">Order ID</span><span class="v">${MP.esc(tx.id)}</span></div>
        <div class="kv"><span class="k">Amount</span><span class="v">${tx.currency === "USDT" ? MP.fmt(tx.amount) + " USDT" : "₹" + MP.fmt(tx.amount, 0)}</span></div>
        ${metaRows}
        <div class="kv"><span class="k">Date</span><span class="v">${MP.dateTime(tx.createdAt)}</span></div>
      </div>
      ${tx.status === "pending" ? `<button class="btn btn-primary btn-block mt16" data-action="complete-tx" data-id="${MP.esc(tx.id)}">Check status</button>` : `<button class="btn btn-outline btn-block mt16" data-action="tx-help">Need help?</button>`}
      <button class="btn btn-ghost btn-block mt4" data-close-modal>Close</button>
    `));
  }

  /* ---------------- sheets ---------------- */
  function openAddCard() {
    openSheet(sheetWrap({
      title: "Add payout account",
      body: `
        <form id="addCardForm">
          <div class="tabs mb12">
            <button class="tab active" type="button" data-card-kind="bank">Bank account</button>
            <button class="tab" type="button" data-card-kind="upi">UPI ID</button>
          </div>
          <input type="hidden" id="cardKind" value="bank" />
          <div id="bankFields">
            <div class="field"><label class="label">Bank name</label><div class="input-wrap soft"><span class="input-icon">${MP.icon("bank", 17)}</span><input id="cardBank" type="text" placeholder="e.g. HDFC Bank" /></div></div>
            <div class="field"><label class="label">Account holder name</label><div class="input-wrap soft"><span class="input-icon">${MP.icon("user", 17)}</span><input id="cardHolder" type="text" placeholder="Full name as per bank" /></div></div>
            <div class="field"><label class="label">Account number</label><div class="input-wrap soft"><span class="input-icon">${MP.icon("card", 17)}</span><input id="cardNumber" type="text" inputmode="numeric" placeholder="Enter account number" /></div></div>
            <div class="field"><label class="label">IFSC code</label><div class="input-wrap soft"><span class="input-icon">${MP.icon("list", 17)}</span><input id="cardIfsc" type="text" placeholder="e.g. HDFC0001234" style="text-transform:uppercase" /></div></div>
          </div>
          <div id="upiFields" class="hidden">
            <div class="field"><label class="label">UPI ID</label><div class="input-wrap soft"><span class="input-icon">${MP.icon("phone", 17)}</span><input id="cardUpi" type="text" placeholder="yourname@bank" /></div></div>
            <div class="field"><label class="label">Account holder name</label><div class="input-wrap soft"><span class="input-icon">${MP.icon("user", 17)}</span><input id="cardHolderUpi" type="text" placeholder="Full name" /></div></div>
          </div>
          <div class="form-error" id="cardError"></div>
          <button class="btn btn-primary btn-block mt8" type="submit">Save account</button>
        </form>
      `,
    }));
  }

  function addCardSubmit(e) {
    e.preventDefault();
    const kind = ($("#cardKind") || {}).value || "bank";
    const err = $("#cardError");
    if (err) err.textContent = "";

    let payload;
    if (kind === "bank") {
      const bank = ($("#cardBank") || {}).value.trim();
      const holder = ($("#cardHolder") || {}).value.trim();
      const number = ($("#cardNumber") || {}).value.replace(/\s/g, "");
      const ifsc = ($("#cardIfsc") || {}).value.trim().toUpperCase();
      if (!bank || !holder || number.length < 6 || ifsc.length < 6) { if (err) err.textContent = "Please fill all bank details correctly."; return; }
      payload = { kind: "bank", bank, holder, number, ifsc };
    } else {
      const upi = ($("#cardUpi") || {}).value.trim();
      const holder = ($("#cardHolderUpi") || {}).value.trim();
      if (!/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(upi) || !holder) { if (err) err.textContent = "Enter a valid UPI ID and holder name."; return; }
      payload = { kind: "upi", holder, upi };
    }

    MP.api("/cards", { method: "POST", body: payload })
      .then(() => MP.refresh())
      .then(() => {
        closeSheet();
        MP.render(true);
        MP.toast("Payout account added");
      })
      .catch((e) => {
        if (err) err.textContent = e.message;
      });
  }

  function languageSheet() {
    const langs = ["English", "हिन्दी", "اردو", "العربية"];
    openSheet(sheetWrap({
      title: "Language",
      body: `
        <div class="list">
          ${langs.map((l) => `<button class="list-row" data-action="set-language" data-lang="${l}">
            <span class="li-icon ${S.settings.language === l ? "" : "gray"}">${MP.icon("globe", 17)}</span>
            <span class="grow"><span class="li-title" style="display:block">${l}</span></span>
            ${S.settings.language === l ? `<span class="text-primary">${MP.icon("check", 18)}</span>` : ""}
          </button>`).join("")}
        </div>
        <div class="info-note blue mt12">${MP.icon("info", 15)}<span>English is currently the only supported interface language. Your selection is saved to your account.</span></div>
      `,
    }));
  }

  function rankRewardsModal() {
    openModal(modalWrap(`
      <img src="${A("rank/modalBg.png")}" alt="" style="width:100%;border-radius:14px;margin-bottom:10px" />
      <div class="modal-title" style="text-align:left">Weekly rewards</div>
      <div class="modal-sub" style="text-align:left">Climb the leaderboard and win RP prizes every week.</div>
      <div class="card-flat mt12" style="text-align:left">
        <div class="kv"><span class="k">Rank 1</span><span class="v text-gold">₹5,000 RP</span></div>
        <div class="kv"><span class="k">Rank 2</span><span class="v">₹3,000 RP</span></div>
        <div class="kv"><span class="k">Rank 3</span><span class="v">₹2,000 RP</span></div>
        <div class="kv"><span class="k">Rank 4–10</span><span class="v">₹500 RP each</span></div>
      </div>
      <div class="tiny muted mt12" style="text-align:left;line-height:1.6">Rewards are based on completed buy volume. Prizes are credited every Monday at 12:00 IST.</div>
      <button class="btn btn-primary btn-block mt16" data-close-modal>Got it</button>
    `));
  }

  function awardRulesModal() {
    openModal(modalWrap(`
      <img src="${A("newAward/logo.png")}" alt="" style="width:76px;margin:0 auto 10px" />
      <div class="modal-title">Newcomer bonus rules</div>
      <div class="card-flat mt16" style="text-align:left">
        <ul class="bullet-list">
          <li>Claim once per day for 7 consecutive days.</li>
          <li>Day 1 starts at ₹10 and grows to ₹80 on day 7.</li>
          <li>Miss a day and your streak resets to Day 1.</li>
          <li>One account per mobile number and device.</li>
          <li>Rewards are credited instantly to your RP balance.</li>
        </ul>
      </div>
      <button class="btn btn-primary btn-block mt16" data-close-modal>Understood</button>
    `));
  }

  /* ---------------- chat ---------------- */
  function pushChat(text) {
    const now = Date.now();
    S.chat.push({ from: "user", text, time: now });
    const body = $("#chatBody");
    if (body) {
      body.insertAdjacentHTML("beforeend", `<div class="msg user">${escapeHtml(text)}<div class="msg-time">${new Date(now).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</div></div>`);
      body.scrollTop = body.scrollHeight;
    }
    MP.api("/support/messages", { method: "POST", body: { text } })
      .then((r) => {
        S.chat = r.messages;
        MP.render(true);
        const b = $("#chatBody");
        if (b) b.scrollTop = b.scrollHeight;
      })
      .catch((e) => MP.toast(e.message));
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[m]));
  }

  /* ---------------- image viewer ---------------- */
  function openViewer(src) {
    let viewer = $("#viewer");
    if (!viewer) {
      viewer = document.createElement("div");
      viewer.className = "viewer";
      viewer.id = "viewer";
      viewer.innerHTML = `<button class="viewer-close" aria-label="Close">${MP.icon("close", 18)}</button><img alt="Tutorial" />`;
      phoneEl.appendChild(viewer);
      viewer.addEventListener("click", (e) => {
        if (e.target.closest(".viewer-close") || e.target.tagName === "IMG" || e.target === viewer) viewer.classList.remove("open");
      });
    }
    $("img", viewer).src = A(src);
    viewer.classList.add("open");
    viewer.scrollTop = 0;
  }

  /* ---------------- events ---------------- */
  document.addEventListener("click", (e) => {
    const copyEl = e.target.closest("[data-copy]");
    if (copyEl) { copyText(copyEl.dataset.copy); return; }

    const shareEl = e.target.closest("[data-share]");
    if (shareEl) { shareTo(shareEl.dataset.share); return; }

    const backEl = e.target.closest("[data-back]");
    if (backEl) { MP.back(); return; }

    if (e.target.closest("[data-close-modal]")) { closeModal(); return; }
    if (e.target.closest("[data-close-sheet]")) { closeSheet(); return; }

    // Refresh the deep link on every tap so admin config changes and retries
    // never reuse a stale URI.
    const payLink = e.target.closest("#directUpiBtn");
    if (payLink) {
      payLink.href = MP.getUpiUrl(MP.ui.selectedUpiApp || "upi", MP.ui.pendingAmount);
      return;
    }

    const navEl2 = e.target.closest("[data-nav]");
    if (navEl2) { MP.go(navEl2.dataset.nav); return; }

    const quick = e.target.closest(".quick[data-amount]");
    if (quick) {
      const box = quick.closest(".quick-amounts");
      const target = box ? box.dataset.target : null;
      const input = target ? document.getElementById(target) : null;
      if (input) {
        input.value = quick.dataset.amount;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        $$(".quick", box).forEach((b) => b.classList.toggle("active", b === quick));
      }
      return;
    }

    const pay = e.target.closest("[data-pay]");
    if (pay) {
      MP.ui.payMethod = pay.dataset.pay;
      $$("[data-pay]").forEach((p) => p.classList.toggle("active", p === pay));
      return;
    }

    const wm = e.target.closest("[data-withdraw-method]");
    if (wm) {
      MP.ui.withdrawMethod = wm.dataset.withdrawMethod;
      MP.render(true);
      return;
    }

    const tt = e.target.closest("[data-team-tab]");
    if (tt) { MP.ui.teamTab = Number(tt.dataset.teamTab); MP.render(true); return; }

    const rt = e.target.closest("[data-rank-tab]");
    if (rt) { MP.ui.rankTab = rt.dataset.rankTab; MP.render(true); return; }

    const rct = e.target.closest("[data-rec-tab]");
    if (rct) { MP.ui.recTab = rct.dataset.recTab; MP.render(true); return; }

    const ck = e.target.closest("[data-card-kind]");
    if (ck) {
      $("#cardKind").value = ck.dataset.cardKind;
      $$("[data-card-kind]").forEach((t) => t.classList.toggle("active", t === ck));
      $("#bankFields").classList.toggle("hidden", ck.dataset.cardKind !== "bank");
      $("#upiFields").classList.toggle("hidden", ck.dataset.cardKind !== "upi");
      return;
    }

    const qm = e.target.closest("[data-quick-msg]");
    if (qm) { pushChat(qm.dataset.quickMsg); return; }

    const actionEl = e.target.closest("[data-action]");
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    switch (action) {
      case "toast": MP.toast(actionEl.dataset.msg || "Done"); break;
      case "check-update": checkForUpdate(true); break;
      case "ob-next": {
        if (MP.ui.obStep >= 2) {
          S.seenOnboarding = true; MP.save(); MP.ui.stack = []; MP.go("login");
        } else { MP.ui.obStep += 1; MP.render(); }
        break;
      }
      case "ob-prev": MP.ui.obStep = Math.max(0, MP.ui.obStep - 1); MP.render(); break;
      case "skip-onboarding": S.seenOnboarding = true; MP.save(); MP.ui.stack = []; MP.go("login"); break;
      case "toggle-auth": MP.ui.authMode = actionEl.dataset.mode; MP.render(); break;
      case "toggle-password": togglePassword(); break;
      case "forgot": openForgotSheet(); break;
      case "toggle-balance":
        S.settings.hideBalance = !S.settings.hideBalance; MP.save(); MP.render(true); break;
      case "language": languageSheet(); break;
      case "set-language":
        S.settings.language = actionEl.dataset.lang; MP.save(); closeSheet(); MP.render(true); MP.toast("Language: " + S.settings.language); break;
      case "buy-submit": buySubmit(); break;
      case "confirm-buy": confirmBuy(); break;
      case "select-upi-app": {
        const appId = actionEl.dataset.app || "upi";
        const appObj = UPI_APPS.find((a) => a.id === appId) || UPI_APPS[0];
        MP.ui.selectedUpiApp = appObj.id;
        document.querySelectorAll(".upi-app-btn").forEach((b) => b.classList.toggle("active", b.dataset.app === appObj.id));
        const link = $("#directUpiBtn");
        if (link) link.href = MP.getUpiUrl(appObj.id, MP.ui.pendingAmount);
        const nameEl = $("#directUpiAppName");
        if (nameEl) nameEl.textContent = appObj.name;
        if (actionEl.tagName === "A") actionEl.href = MP.getUpiUrl(appObj.id, MP.ui.pendingAmount);
        break;
      }
      case "sell-submit": sellSubmit(); break;
      case "confirm-sell": confirmSell(Number(actionEl.dataset.amount)); break;
      case "recharge-submit": rechargeSubmit(); break;
      case "claim-day": claimDay(Number(actionEl.dataset.day)); break;
      case "claim-invite": claimInvite(Number(actionEl.dataset.level), Number(actionEl.dataset.reward)); break;
      case "open-share": openShare(); break;
      case "copy-invite": copyText(S.user.inviteCode); break;
      case "open-addcard": openAddCard(); break;
      case "remove-card": {
        const id = actionEl.dataset.id;
        MP.api("/cards/" + encodeURIComponent(id), { method: "DELETE" })
          .then(() => MP.refresh())
          .then(() => {
            if (String(MP.ui.cardId) === String(id)) MP.ui.cardId = null;
            MP.render(true);
            MP.toast("Account removed");
          })
          .catch((e) => MP.toast(e.message));
        break;
      }
      case "open-tutorial-img": openViewer(actionEl.dataset.img); break;
      case "rank-rewards": rankRewardsModal(); break;
      case "award-rules": awardRulesModal(); break;
      case "mark-all-read":
        MP.api("/notifications/read-all", { method: "POST" })
          .then(() => MP.refresh())
          .then(() => { MP.render(true); MP.toast("All notifications read"); })
          .catch((e) => MP.toast(e.message));
        break;
      case "read-notification": {
        const n = S.notifications.find((x) => x.id === actionEl.dataset.id);
        if (n) {
          MP.api("/notifications/" + encodeURIComponent(n.id) + "/read", { method: "POST" })
            .then(() => MP.refresh())
            .catch(() => {});
          const map = { success: "records", pending: "records", team: "team", gift: "award", info: "security" };
          const dest = map[n.type];
          MP.render(true);
          if (dest) setTimeout(() => MP.go(dest), 150);
        }
        break;
      }
      case "toggle-setting": {
        const key = actionEl.dataset.setting;
        MP.api("/me/settings", { method: "PATCH", body: { [key]: !S.settings[key] } })
          .then(() => MP.refresh())
          .then(() => { MP.render(true); MP.toast("Setting updated"); })
          .catch((e) => MP.toast(e.message));
        break;
      }
      case "tx-detail": openTxDetail(actionEl.dataset.id || actionEl.closest("[data-id]")?.dataset.id); break;
      case "complete-tx": {
        const tx = findTx(actionEl.dataset.id);
        if (!tx) break;
        MP.api("/orders/" + encodeURIComponent(tx.id) + "/check", { method: "POST" })
          .then((r) => {
            MP.hydrate(r.state);
            closeModal();
            MP.render(true);
            const done = r.order && r.order.status && r.order.status !== "pending";
            MP.toast(done ? tx.title + " completed" : "Still processing — check again shortly");
          })
          .catch((e) => MP.toast(e.message));
        break;
      }
      case "tx-help": closeModal(); MP.go("support"); break;
      case "logout":
        openModal(confirmModal("Log out?", "You will need to sign in again to access your account.", "confirm-logout", "Log out", true));
        break;
      case "confirm-logout":
        closeModal();
        MP.ui.authMode = "login";
        MP.logout()
          .then(() => {
            MP.ui.stack = [];
            MP.go("login");
          })
          .catch(() => {
            MP.ui.stack = [];
            MP.go("login");
          });
        break;
      default: break;
    }
  });

  /* forms */
  document.addEventListener("submit", (e) => {
    e.preventDefault();
    if (e.target.id === "authForm") return submitAuth(e);
    if (e.target.id === "forgotForm") return submitForgot(e);
    if (e.target.id === "profileForm") {
      const name = ($("#profileName") || {}).value.trim();
      const email = ($("#profileEmail") || {}).value.trim();
      if (name.length < 2) { MP.toast("Enter a valid name"); return; }
      MP.api("/me", { method: "PATCH", body: { name, email } })
        .then((r) => {
          MP.hydrate(r.state);
          MP.back();
          MP.toast("Profile updated");
        })
        .catch((err) => MP.toast(err.message));
      return;
    }
    if (e.target.id === "passwordForm") {
      const cur = ($("#curPass") || {}).value;
      const n1 = ($("#newPass") || {}).value;
      const n2 = ($("#newPass2") || {}).value;
      if (!cur) { MP.toast("Enter your current password"); return; }
      if (n1.length < 8) { MP.toast("New password must be 8+ characters"); return; }
      if (n1 !== n2) { MP.toast("Passwords do not match"); return; }
      MP.api("/me/password", { method: "POST", body: { current: cur, next: n1 } })
        .then(() => {
          e.target.reset();
          MP.toast("Password updated successfully");
        })
        .catch((err) => MP.toast(err.message));
      return;
    }
    if (e.target.id === "chatForm") {
      const input = $("#chatInput");
      const text = (input.value || "").trim();
      if (!text) return;
      input.value = "";
      pushChat(text);
      return;
    }
    if (e.target.id === "addCardForm") return addCardSubmit(e);
  });

  /* input updates */
  document.addEventListener("input", (e) => {
    const id = e.target.id;
    if (id === "buyAmount") {
      const v = Number(e.target.value || 0);
      const eq = $("#buyEq");
      const pct = MP.getBuyBonusPct(v);
      const bonus = Math.round(v * (pct / 100));
      if (eq) eq.textContent = v >= 100 ? `You'll receive ₹${MP.fmt(v + bonus, 0)} RP (incl. +${pct}% bonus: +₹${MP.fmt(bonus, 0)})` : "Minimum ₹100 · Up to +18% bonus added instantly";
      $$(".quick", e.target.closest(".amount-box")).forEach((b) => b.classList.toggle("active", Number(b.dataset.amount) === v));
    }
    if (id === "sellAmount") {
      const v = Number(e.target.value || 0);
      const net = v * 0.98;
      const eq = $("#sellEq");
      if (eq) eq.textContent = v > 0 ? `≈ ${MP.fmt(net / MP.RATE_USDT)} USDT · ₹${MP.fmt(net)} after 2% fee` : "You will receive USDT at ₹120 / USDT";
      const r = $("#sellReceive");
      if (r) r.textContent = v > 0 ? `₹${MP.fmt(net)}` : "₹0.00";
      $$(".quick", e.target.closest(".amount-box")).forEach((b) => b.classList.toggle("active", Number(b.dataset.amount) === v));
    }
    if (id === "rechargeAmount") {
      const v = Number(e.target.value || 0);
      const eq = $("#rechargeEq");
      if (eq) {
        const bonus = v >= 500 ? 5000 : v >= 300 ? 2000 : v >= 100 ? 500 : 0;
        eq.textContent =
          v >= 100
            ? `≈ ₹${MP.fmt(v * MP.RATE_USDT)} · +₹${MP.fmt(bonus, 0)} RP bonus after admin approval`
            : "Minimum deposit 100 USDT · credited after admin approval";
      }
      $$(".quick", e.target.closest(".card")).forEach((b) => b.classList.toggle("active", Number(b.dataset.amount) === v));
    }
  });

  /* uploads */
  document.addEventListener("change", (e) => {
    const input = e.target.closest("input[data-upload]");
    if (!input || !input.files || !input.files[0]) return;
    const file = input.files[0];
    if (!file.type.startsWith("image/")) { MP.toast("Please choose an image"); return; }
    if (file.size > 8 * 1024 * 1024) { MP.toast("Image must be under 8 MB"); return; }
    const key = input.dataset.upload;
    MP.ui.uploads[key] = file;
    const label = input.closest(".upload-box");
    const reader = new FileReader();
    reader.onload = () => {
      if (!label) return;
      $(".preview", label)?.remove();
      label.insertAdjacentHTML("afterbegin", `<img class="preview" src="${reader.result}" alt="Preview" />`);
      label.classList.add("has-img");
    };
    reader.readAsDataURL(file);
  });

  /* sheet / modal backdrop */
  [modalRoot, sheetRoot].forEach((root) => {
    root.addEventListener("click", (e) => {
      if (e.target === root) {
        if (root === modalRoot) closeModal(); else closeSheet();
      }
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closeSheet(); closeModal(); const v = $("#viewer"); if (v) v.classList.remove("open"); }
  });

  /* ---------------- auto update ---------------- */
  let buildVersion = null;
  function checkForUpdate(manual) {
    fetch("/version.json?t=" + Date.now(), { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const ver = d && d.version;
        if (!ver) {
          if (manual) MP.toast("Couldn't check for updates. Try again.");
          return;
        }
        if (!buildVersion) buildVersion = ver;
        if (ver !== buildVersion) {
          buildVersion = ver;
          if (manual) MP.toast("Updating to the latest version…");
          const u = new URL(location.href);
          u.searchParams.set("_u", Date.now());
          location.replace(u.toString());
          return;
        }
        if (manual) MP.toast("You're on the latest version");
      })
      .catch(() => {
        if (manual) MP.toast("Couldn't check for updates. Check your connection.");
      });
  }
  checkForUpdate(false);
  setInterval(() => checkForUpdate(false), 60000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) checkForUpdate(false);
  });
  window.addEventListener("focus", () => checkForUpdate(false));

  /* Keep config (UPI ID, rate) fresh when an admin changes settings. */
  function refreshPublicConfig() {
    if (document.hidden || !S.loggedIn || !MP.token || typeof MP.api !== "function") return;
    MP.api("/config")
      .then((cfg) => {
        if (!cfg || typeof cfg !== "object") return;
        S.config = cfg;
        if (cfg.rate_usdt) MP.RATE_USDT = cfg.rate_usdt / 100;
      })
      .catch(() => {});
  }
  setInterval(refreshPublicConfig, 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshPublicConfig();
  });
  window.addEventListener("focus", refreshPublicConfig);

  /* ---------------- boot ---------------- */
  function boot() {
    if (!S.seenOnboarding) {
      MP.ui.stack = [];
      MP.go("splash");
      clearTimeout(MP.ui.splashTimer);
      MP.ui.splashTimer = setTimeout(() => {
        if (MP.ui.screen === "splash") MP.go("onboarding");
      }, 1750);
    } else if (S.loggedIn) {
      MP.ui.stack = ["home"];
      MP.go("home");
    } else {
      MP.ui.stack = [];
      MP.go("login");
    }
  }

  function bootRemote() {
    if (MP.token && S.loggedIn) {
      MP.ui.stack = ["home"];
      MP.go("home");
    } else {
      MP.ui.authMode = "login";
      MP.ui.stack = [];
      MP.go("login");
    }
  }

  /* deep link referral */
  const params = new URLSearchParams(location.search);
  if (params.get("ref")) {
    MP.ui.refCode = params.get("ref").trim().toUpperCase().slice(0, 16);
  }

  if (MP.ready && typeof MP.ready.then === "function") {
    MP.ready
      .then((isRemote) => (isRemote ? bootRemote() : boot()))
      .catch(() => {
        MP.offline = true;
        boot();
      });
  } else {
    boot();
  }
})();
