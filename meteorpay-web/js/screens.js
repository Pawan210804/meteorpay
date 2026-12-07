/* X Pay — core screens */
(function () {
  const MP = (window.MP = window.MP || {});
  const S = MP.state;
  const I = MP.icons;
  const A = (p) => "assets/" + p;

  /* ---------- helpers ---------- */
  MP.masked = function (path, size = 20, extraStyle = "") {
    return `<span class="masked" style="width:${size}px;height:${size}px;-webkit-mask-image:url('${A(path)}');mask-image:url('${A(path)}');${extraStyle}"></span>`;
  };

  MP.statusChip = function (status) {
    const map = { success: ["success", "Completed"], pending: ["pending", "Pending"], failed: ["failed", "Failed"], processing: ["pending", "Processing"] };
    const [cls, label] = map[status] || ["", status];
    return `<span class="chip ${cls}">${label}</span>`;
  };

  MP.typeMeta = function (type) {
    const map = {
      buy: ["buy", "arrowDownLeft", "Buy RP"],
      sell: ["sell", "arrowUpRight", "Sell RP"],
      recharge: ["recharge", "wallet", "USDT Recharge"],
      withdraw: ["withdraw", "banknote", "Withdrawal"],
      reward: ["reward", "gift", "Reward"],
      team: ["team", "users", "Team Commission"],
    };
    return map[type] || ["recharge", "repeat", "Transaction"];
  };

  MP.txRow = function (tx, opts = {}) {
    const [cls, icon] = MP.typeMeta(tx.type);
    const pos = tx.delta > 0;
    const sign = pos ? "+" : tx.delta < 0 ? "-" : "";
    const amount = `${sign}${tx.currency === "USDT" ? "" : "₹"}${MP.fmt(Math.abs(tx.amount), tx.currency === "USDT" ? 2 : 0)}${tx.currency === "USDT" ? " USDT" : ""}`;
    return `
      <button class="tx-row" data-action="tx-detail" data-id="${MP.esc(tx.id)}" style="width:100%;text-align:left;background:none">
        <span class="tx-icon ${cls}">${MP.icon(icon, 18)}</span>
        <span class="grow" style="min-width:0">
          <span class="tx-title" style="display:block">${MP.esc(tx.title)}</span>
          <span class="tx-sub" style="display:block">${MP.timeAgo(tx.createdAt)} · ${MP.esc(tx.id)}</span>
        </span>
        <span class="tx-amount ${pos ? "pos" : "neg"}">${amount}<small>${MP.statusChip(tx.status)}</small></span>
      </button>`;
  };

  MP.empty = function (img, title, sub, action = "") {
    return `<div class="empty">
      <img src="${A(img)}" alt="" />
      <div class="e-title">${title}</div>
      <div class="e-sub">${sub}</div>
      ${action}
    </div>`;
  };

  MP.appbar = function (title, opts = {}) {
    return `<div class="appbar ${opts.class || ""}">
      <button class="back-btn" data-back>${MP.icon("back", 20)}</button>
      <div>
        <div class="appbar-title">${title}</div>
        ${opts.sub ? `<div class="appbar-sub">${opts.sub}</div>` : ""}
      </div>
      <div class="appbar-right">${opts.right || ""}</div>
    </div>`;
  };

  MP.bottomNav = function (active) {
    const items = [
      ["home", "Home", "home"],
      ["buy", "Buy", "buy"],
      ["sell", "Sell", "sell"],
      ["offline", "Offline", "offline"],
      ["mine", "Mine", "mine"],
    ];
    return items
      .map(([id, label, icon]) => {
        const on = active === id;
        return `<button class="nav-item ${on ? "active" : ""}" data-nav="${id}" aria-label="${label}">
          <img class="nav-icon" src="${A(`bar/${icon}${on ? "_active" : ""}.png`)}" alt="" />
          <span>${label}</span>
        </button>`;
      })
      .join("");
  };

  MP.balanceVisible = function () {
    return S.settings.hideBalance ? "••••••" : MP.fmt(S.balances.rp);
  };

  MP.unreadCount = function () {
    return S.notifications.filter((n) => !n.read).length;
  };

  /* ---------- splash ---------- */
  MP.screens = MP.screens || {};
  MP.screens.splash = function () {
    return `<div class="splash">
      <img class="splash-logo" src="${A("app/MeteorPay/appLogo.png")}" alt="X Pay" />
      <div class="splash-name">X Pay</div>
      <div class="splash-tag">Fast · Safe · Reliable</div>
      <div class="splash-load"><i></i><i></i><i></i></div>
    </div>`;
  };

  /* ---------- onboarding ---------- */
  const OB = [
    { img: "startPage/bg1.png", step: "01 / Payments", title: "Buy & sell RP instantly", text: "Pay securely with UPI and bank transfer. Withdraw your earnings to your account in minutes." },
    { img: "startPage/bg2.png", step: "02 / Learn", title: "Guides for every step", text: "Video tutorials make deposits, UTR verification and withdrawals simple for everyone." },
    { img: "startPage/bg3.png", step: "03 / Earn", title: "Grow with your team", text: "Invite friends, build a 3-level team and earn commission on every single trade they make." },
  ];
  MP.screens.onboarding = function () {
    const idx = MP.ui.obStep || 0;
    const o = OB[idx];
    return `<div class="onboarding">
      <button class="ob-skip" data-action="skip-onboarding">Skip</button>
      <div class="ob-art"><img src="${A(o.img)}" alt="" /></div>
      <div class="ob-body">
        <div class="ob-step">${o.step}</div>
        <div class="ob-title">${o.title}</div>
        <div class="ob-text">${o.text}</div>
      </div>
      <div class="ob-dots">${OB.map((_, i) => `<i class="${i === idx ? "active" : ""}"></i>`).join("")}</div>
      <div class="ob-actions">
        ${idx > 0 ? `<button class="btn btn-outline" style="flex:0 0 108px" data-action="ob-prev">Back</button>` : ""}
        <button class="btn btn-primary grow" data-action="ob-next">${idx === OB.length - 1 ? "Get Started" : "Next"} ${MP.icon("chevron", 18)}</button>
      </div>
    </div>`;
  };

  /* ---------- login ---------- */
  MP.screens.login = function () {
    const reg = MP.ui.authMode === "register";
    return `<div class="login-page">
      <div class="login-top">
        <img src="${A("app/MeteorPay/appLogo.png")}" alt="" style="width:34px;height:34px;border-radius:10px" />
        <button class="login-lang" data-action="language">${MP.icon("globe", 14)} ${S.settings.language} ${MP.icon("chevronDown", 12)}</button>
      </div>
      <div class="login-logo-row">
        <img class="login-logo" src="${A("app/MeteorPay/appLogo.png")}" alt="X Pay" />
        <div class="login-title">${reg ? "Create account" : "Welcome back"}</div>
        <div class="login-sub">${reg ? "Join X Pay and start trading today" : "Login to continue to your account"}</div>
      </div>
      <form id="authForm" class="login-form" novalidate>
        ${reg ? `
        <div class="field">
          <label class="label">Full name</label>
          <div class="input-wrap">
            <span class="input-icon">${MP.icon("user", 19)}</span>
            <input id="regName" type="text" placeholder="Enter your full name" autocomplete="name" />
          </div>
        </div>` : ""}
        <div class="field">
          <label class="label">Mobile number</label>
          <div class="input-wrap">
            <span class="prefix">+91</span>
            <span class="input-icon" style="margin-left:2px">${MP.icon("phone", 18)}</span>
            <input id="authPhone" type="tel" inputmode="numeric" maxlength="10" placeholder="10-digit mobile number" value="${reg ? "" : MP.esc(S.user.phone)}" autocomplete="tel" />
          </div>
          <div class="form-error" id="phoneError"></div>
        </div>
        <div class="field">
          <label class="label">Password</label>
          <div class="input-wrap">
            <span class="input-icon">${MP.icon("lock", 19)}</span>
            <input id="authPassword" type="password" placeholder="${reg ? "Create a password (min 8)" : "Enter your password"}" value="" autocomplete="${reg ? "new-password" : "current-password"}" />
            <button type="button" class="suffix" data-action="toggle-password" aria-label="Show password">${MP.icon("eye", 18)}</button>
          </div>
          <div class="form-error" id="passError"></div>
        </div>
        ${reg ? `
        <div class="field">
          <label class="label">Invite code <span class="muted" style="font-weight:500">(optional)</span></label>
          <div class="input-wrap">
            <span class="input-icon">${MP.icon("gift", 19)}</span>
            <input id="regInvite" type="text" placeholder="Enter invite code (optional)" value="${MP.esc(MP.ui.refCode || "")}" />
          </div>
        </div>` : ""}
        <div class="login-actions">
          <label class="check" style="align-items:center"><input type="checkbox" id="remember" checked /> Remember me</label>
          ${reg ? "" : `<button type="button" class="link" data-action="forgot">Forgot password?</button>`}
        </div>
        <button class="btn btn-primary btn-block login-btn" type="submit" id="authBtn">
          ${reg ? "Create Account" : "Login"} ${MP.icon("arrowUpRight", 18)}
        </button>
      </form>
      <div class="login-switch">
        ${reg ? "Already have an account?" : "New to X Pay?"}
        <b data-action="toggle-auth" data-mode="${reg ? "login" : "register"}">${reg ? "Login" : "Create account"}</b>
      </div>
      ${MP.offline ? `<div class="form-error center mb8">X Pay is temporarily unavailable. Please check your connection and try again.</div>` : ""}
      <div class="login-note">
        <b>Secure sign-in</b> — use your registered 10-digit mobile number and your account password.
      </div>
      <div class="login-footer">By continuing you agree to our <b>Terms of Service</b> and <b>Privacy Policy</b>.<br />X Pay v4.9.7</div>
    </div>`;
  };

  /* ---------- home ---------- */
  MP.screens.home = function () {
    const user = S.user;
    const unread = MP.unreadCount();
    const txs = S.transactions.slice(0, 3);
    const banners = [
      { img: "home/uBanner.png", nav: "recharge" },
      { img: "home/rechargeNewBanner.png", nav: "recharge" },
      { img: "app/MeteorPay/actBanner.png", nav: "award" },
    ];
    const waNumber = "83938 54217";
    const waHref = "https://wa.me/918393854217?text=" + encodeURIComponent("Hi X Pay support, I need help with a USDT deposit.");
    return `<div class="screen-inner">
      <div class="hero">
        <img class="hero-bg" src="${A("home/homeBg.png")}" alt="" />
        <div class="hero-user">
          <div class="hero-avatar"><img src="${A("app/MeteorPay/appLogo.png")}" alt="" /></div>
          <div>
            <div class="hero-name">${user.name.split(" ")[0]} <span class="vip-tag">VIP ${user.vip}</span></div>
            <div class="hero-id">ID: ${user.id}</div>
          </div>
          <div class="hero-actions">
            <button class="icon-btn" data-nav="notifications" aria-label="Notifications">${MP.icon("bell", 19)}${unread ? '<span class="icon-dot"></span>' : ""}</button>
            <button class="icon-btn" data-nav="support" aria-label="Support">${MP.icon("headset", 19)}</button>
          </div>
        </div>
      </div>

      <div class="balance-card">
        <div class="balance-top">
          <div>
            <div class="balance-label">My RP Balance</div>
            <div class="balance-amount"><span class="cur">₹</span>${MP.balanceVisible()}</div>
            <div class="balance-usdt">USDT Balance <b>${MP.fmt(S.balances.usdt)} USDT</b> · ≈ ₹${MP.fmt(S.balances.usdt * MP.RATE_USDT)}</div>
          </div>
          <button class="eye-btn" data-action="toggle-balance" aria-label="Hide balance">${MP.icon(S.settings.hideBalance ? "eyeOff" : "eye", 17)}</button>
        </div>
        <div class="balance-actions">
          <button class="btn btn-primary" data-nav="recharge">${MP.icon("plus", 16)} Recharge</button>
          <button class="btn btn-light" data-nav="withdraw">${MP.icon("arrowUpRight", 15)} Withdraw</button>
        </div>
      </div>

      <div class="stat-grid">
        <div class="stat"><span class="stat-ic i1"><img class="stat-ic-img" src="${A("home/todayCount.png")}" alt="" /></span><div><div class="stat-value">${S.stats.todayOrders}</div><div class="stat-label">Today's Orders</div></div></div>
        <div class="stat"><span class="stat-ic i2"><img class="stat-ic-img" src="${A("home/buyMoney.png")}" alt="" /></span><div><div class="stat-value">₹${MP.fmt(S.stats.todayEarnings)}</div><div class="stat-label">Today's Earnings</div></div></div>
        <div class="stat"><span class="stat-ic i3"><img class="stat-ic-img" src="${A("home/buyCount.png")}" alt="" /></span><div><div class="stat-value">${MP.fmtInt(S.stats.totalBuy)}</div><div class="stat-label">Total RP Bought</div></div></div>
        <div class="stat"><span class="stat-ic i4"><img class="stat-ic-img" src="${A("home/totalMoney.png")}" alt="" /></span><div><div class="stat-value">₹${MP.fmt(S.stats.totalEarnings)}</div><div class="stat-label">Total Earnings</div></div></div>
      </div>

      <div class="page" style="padding-top:0">
        <div class="carousel">
          <div class="banner" id="bannerBox">
            <div class="banner-track" id="bannerTrack">
              ${banners.map((b) => `<div class="banner-slide"><img src="${A(b.img)}" alt="" data-nav="${b.nav}" /></div>`).join("")}
              <a class="banner-slide banner-wa" href="${waHref}" target="_blank" rel="noopener" aria-label="Chat with X Pay support on WhatsApp at +91 ${waNumber}">
                <span class="wa-icon">${MP.icon("whatsapp", 24)}</span>
                <span class="wa-copy">
                  <span class="wa-title">Need help? WhatsApp us</span>
                  <span class="wa-number">+91 ${waNumber}</span>
                </span>
                <span class="wa-cta">Chat</span>
              </a>
            </div>
          </div>
          <div class="dots" id="bannerDots">${Array.from({ length: banners.length + 1 }, (_, i) => `<i class="${i === 0 ? "active" : ""}"></i>`).join("")}</div>
        </div>

        <div class="section">
          <div class="section-head"><div class="section-title">Quick Services</div></div>
          <div class="quick-grid">
            <button class="quick-item" data-nav="recharge"><span class="quick-ic p1">${MP.icon("wallet", 22)}</span><span class="quick-label">Recharge</span></button>
            <button class="quick-item" data-nav="withdraw"><span class="quick-ic p2">${MP.icon("banknote", 22)}</span><span class="quick-label">Withdraw</span></button>
            <button class="quick-item" data-nav="team"><span class="quick-ic p3">${MP.icon("users", 22)}</span><span class="quick-label">My Team</span></button>
            <button class="quick-item" data-nav="ranking"><span class="quick-ic p4">${MP.icon("trophy", 22)}</span><span class="quick-label">Rankings</span></button>
          </div>
        </div>

        <div class="section">
          <div class="team-banner" data-nav="team" role="button" tabindex="0">
            <img src="${A("mine/teamBanner.png")}" alt="3-level rebate mechanism" />
          </div>
        </div>

        <button class="rank-entry section" data-nav="ranking" style="width:100%">
          <img src="${A("rank/entrance.png")}" alt="" />
          <div style="text-align:left"><div class="rt">X Pay Rankings</div><div class="rs">Climb the leaderboard · win weekly rewards</div></div>
          <span class="chev" style="margin-left:auto">${MP.icon("chevron", 18)}</span>
        </button>

        <div class="section">
          <div class="banner-card" data-nav="tutorial"><img src="${A("usdt/videoCover.png")}" alt="Video tutorial" /></div>
        </div>

        <div class="section">
          <div class="section-head">
            <div><div class="section-title">Recent Activity</div><div class="section-sub">Your latest transactions</div></div>
            <button class="link" data-nav="records">View all</button>
          </div>
          <div class="list">${txs.map((t) => `<div>${MP.txRow(t)}</div>`).join("")}</div>
        </div>
      </div>
    </div>`;
  };

  /* ---------- buy ---------- */
  MP.screens.buy = function () {
    const orders = S.transactions.filter((t) => t.type === "buy").slice(0, 3);
    return `<div class="screen-inner">
      ${MP.appbar("Buy RP", { sub: "Instant RP top-up", right: `<button class="icon-btn" data-nav="tutorial" aria-label="How to buy">${MP.icon("play", 16)}</button>` })}
      <div class="page">
        <div class="buy-rate">
          <div class="rate-main">
            <span class="rate-ic">${MP.icon("coins", 18)}</span>
            <div><div class="rate-label">Today's rate</div><div class="rate-value">₹1.00 = 1 RP <small>+2% bonus</small></div></div>
          </div>
          <span class="chip primary">Live</span>
        </div>

        <div class="amount-box mt12">
          <div class="amount-label">Amount to pay</div>
          <div class="amount-line"><span class="currency">₹</span><input id="buyAmount" type="number" inputmode="decimal" placeholder="0" min="100" max="100000" /></div>
          <div class="amount-eq" id="buyEq">Minimum ₹100 · You'll receive RP instantly after approval</div>
          <div class="quick-amounts" data-target="buyAmount">
            <button class="quick" data-amount="500">₹500</button>
            <button class="quick" data-amount="1000">₹1,000</button>
            <button class="quick" data-amount="2000">₹2,000</button>
            <button class="quick" data-amount="5000">₹5,000</button>
          </div>
        </div>

        <div class="section">
          <div class="section-head"><div class="section-title">Payment method</div></div>
          <div id="payMethods">
            <div class="pay-method ${MP.ui.payMethod !== "bank" ? "active" : ""}" data-pay="upi" role="button" tabindex="0">
              <img src="${A("recharge/i1.png")}" alt="" />
              <div><div class="pm-name">UPI / PhonePe / GPay</div><div class="pm-sub">Instant verification · No fees</div></div>
              <span class="pay-radio"></span>
            </div>
            <div class="pay-method ${MP.ui.payMethod === "bank" ? "active" : ""}" data-pay="bank" role="button" tabindex="0">
              <img src="${A("recharge/i2.png")}" alt="" />
              <div><div class="pm-name">Bank transfer</div><div class="pm-sub">IMPS / NEFT · May take 5–15 min</div></div>
              <span class="pay-radio"></span>
            </div>
          </div>
        </div>

        <button class="btn btn-primary btn-block mt16" data-action="buy-submit">Buy RP Now ${MP.icon("arrowUpRight", 17)}</button>
        <div class="form-error center" id="buyError"></div>

        <div class="section">
          <div class="info-note blue">${MP.icon("info", 15)}<span>RP is credited after payment verification. Keep a screenshot of your payment and the UTR handy.</span></div>
        </div>

        <div class="section">
          <div class="section-head"><div class="section-title">How to buy</div><button class="link" data-action="open-tutorial-img" data-img="buyRP/uTu.png">View tutorial</button></div>
          <div class="card">
            <div class="steps">
              <div class="step"><span class="step-n">1</span><span class="step-t">Enter the amount and choose UPI or bank transfer.</span></div>
              <div class="step"><span class="step-n">2</span><span class="step-t">Pay to the shown account and copy the 12-digit UTR / reference number.</span></div>
              <div class="step"><span class="step-n">3</span><span class="step-t">Submit the UTR with a screenshot. RP is credited after approval.</span></div>
            </div>
          </div>
        </div>

        <div class="section">
          <div class="section-head"><div class="section-title">Recent buys</div><button class="link" data-nav="records">View all</button></div>
          ${orders.length ? `<div class="list">${orders.map((t) => `<div>${MP.txRow(t)}</div>`).join("")}</div>` : MP.empty("emptyData/ic_no_order.png", "No purchases yet", "Your RP purchases will appear here.")}
        </div>
      </div>
    </div>`;
  };

  /* ---------- sell ---------- */
  MP.screens.sell = function () {
    const orders = S.transactions.filter((t) => t.type === "sell").slice(0, 3);
    return `<div class="screen-inner">
      ${MP.appbar("Sell RP", { sub: "Convert RP to USDT / bank", right: `<button class="icon-btn" data-nav="records" aria-label="Records">${MP.icon("list", 17)}</button>` })}
      <div class="page">
        <div class="overview">
          <img class="bg" src="${A("sellRP/overviewBg.png")}" alt="" />
          <div class="ov-label">Available to sell</div>
          <div class="ov-value">₹${MP.balanceVisible()}</div>
          <div class="ov-sub">≈ ${MP.fmt(S.balances.rp / MP.RATE_USDT, 2)} USDT at today's rate</div>
          <div class="ov-row">
            <button class="ov-btn" data-nav="recharge">Recharge</button>
            <button class="ov-btn" data-nav="records">Sell history</button>
          </div>
        </div>

        <div class="amount-box mt16">
          <div class="amount-label">Amount to sell</div>
          <div class="amount-line"><span class="currency">₹</span><input id="sellAmount" type="number" inputmode="decimal" placeholder="0" min="100" /></div>
          <div class="amount-eq" id="sellEq">You will receive USDT at ₹90 / USDT</div>
          <div class="quick-amounts" data-target="sellAmount">
            <button class="quick" data-amount="500">₹500</button>
            <button class="quick" data-amount="1000">₹1,000</button>
            <button class="quick" data-amount="2000">₹2,000</button>
            <button class="quick" data-amount="5000">₹5,000</button>
          </div>
        </div>

        <div class="card mt12">
          <div class="kv"><span class="k">Exchange rate</span><span class="v">1 USDT = ₹${MP.RATE_USDT}.00</span></div>
          <div class="kv"><span class="k">Processing fee</span><span class="v">2.0%</span></div>
          <div class="kv"><span class="k">Settlement</span><span class="v">Within 30 minutes</span></div>
          <div class="divider"></div>
          <div class="kv total"><span class="k">You receive</span><span class="v" id="sellReceive">₹0.00</span></div>
        </div>

        <button class="btn btn-primary btn-block mt16" data-action="sell-submit">Sell RP Now ${MP.icon("arrowUpRight", 17)}</button>
        <div class="form-error center" id="sellError"></div>

        <div class="section">
          <div class="info-note">${MP.icon("alert", 15)}<span>Ensure your UPI ID or bank account is correct. Transfers to a wrong account cannot be reversed.</span></div>
        </div>

        <div class="section">
          <div class="section-head"><div class="section-title">Recent sells</div><button class="link" data-nav="records">View all</button></div>
          ${orders.length ? `<div class="list">${orders.map((t) => `<div>${MP.txRow(t)}</div>`).join("")}</div>` : MP.empty("emptyData/ic_no_order.png", "No sells yet", "Your RP sell orders will appear here.")}
        </div>
      </div>
    </div>`;
  };

  /* ---------- offline ---------- */
  MP.screens.offline = function () {
    const orders = S.transactions.filter((t) => t.type === "buy" || t.type === "recharge").slice(0, 4);
    return `<div class="screen-inner">
      ${MP.appbar("Offline Recharge", { sub: "Deposit at a partner store", right: `<button class="icon-btn" data-nav="support" aria-label="Help">${MP.icon("headset", 17)}</button>` })}
      <div class="page">
        <div class="card-grad">
          <div class="row between" style="position:relative;z-index:2">
            <div>
              <div class="tiny" style="opacity:.75">Partner deposit</div>
              <div style="font-size:19px;font-weight:900;margin-top:3px">Cash / UPI at store</div>
              <div class="tiny" style="opacity:.75;margin-top:4px">Deposit ₹100 – ₹50,000 · Instant RP</div>
            </div>
            <img src="${A("app/MeteorPay/serviceIcon.png")}" alt="" style="width:58px;height:58px;object-fit:contain" />
          </div>
        </div>

        <div class="section">
          <div class="section-head"><div class="section-title">Partner deposit details</div><span class="chip primary">Store #MP-204</span></div>
          <div class="card">
            <div class="copy-line mb8"><div><div class="cl-label">Account name</div><div class="cl-value">X Pay Retail Pvt Ltd</div></div><button class="copy-btn" data-copy="X Pay Retail Pvt Ltd">Copy</button></div>
            <div class="copy-line mb8"><div><div class="cl-label">Bank account</div><div class="cl-value">5021 4478 9902 1145</div></div><button class="copy-btn" data-copy="5021447899021145">Copy</button></div>
            <div class="copy-line"><div><div class="cl-label">IFSC code</div><div class="cl-value">HDFC0002451</div></div><button class="copy-btn" data-copy="HDFC0002451">Copy</button></div>
          </div>
        </div>

        <div class="card mt12">
          <label class="label">Deposit amount</label>
          <div class="input-wrap soft"><span class="input-icon">₹</span><input id="offlineAmount" type="number" inputmode="decimal" placeholder="Enter amount (min ₹100)" /></div>
          <label class="label mt12">UTR / reference number</label>
          <div class="input-wrap soft"><span class="input-icon">${MP.icon("list", 18)}</span><input id="offlineUtr" type="text" inputmode="numeric" maxlength="12" placeholder="12-digit UTR number" /></div>
          <label class="label mt12">Payment screenshot</label>
          <label class="upload-box" id="offlineUpload">
            <input type="file" accept="image/*" data-upload="offline" />
            <span class="u-icon">${MP.icon("image", 19)}</span>
            <span class="u-text">Tap to upload screenshot</span>
          </label>
          <button class="btn btn-primary btn-block mt16" data-action="offline-submit">Submit deposit</button>
          <div class="form-error center" id="offlineError"></div>
        </div>

        <div class="section">
          <div class="progress"><span style="width:72%"></span></div>
          <div class="row between mt8"><span class="tiny muted">Monthly deposit limit</span><span class="tiny bold">₹36,000 / ₹50,000</span></div>
        </div>

        <div class="section">
          <div class="section-head"><div class="section-title">Offline deposits</div><button class="link" data-nav="records">View all</button></div>
          ${orders.length ? `<div class="list">${orders.map((t) => `<div>${MP.txRow(t)}</div>`).join("")}</div>` : MP.empty("emptyData/ic_no_order.png", "No offline deposits", "Your partner store deposits will appear here.")}
        </div>
      </div>
    </div>`;
  };

  /* ---------- mine ---------- */
  MP.screens.mine = function () {
    const grid = [
      ["recharge", "Recharge", "wallet", "p1"],
      ["withdraw", "Withdraw", "banknote", "p2"],
      ["team", "My Team", "users", "p3"],
      ["invite", "Invite Rewards", "gift", "p4"],
      ["ranking", "Rankings", "trophy", "p1"],
      ["award", "Newcomer", "calendar", "p2"],
      ["bankcards", "Bank Cards", "card", "p3"],
      ["records", "Records", "list", "p4"],
    ];
    return `<div class="screen-inner">
      <div class="mine-hero">
        <img class="hero-bg" src="${A("mine/topBg.png")}" alt="" />
        <div class="mine-user">
          <div class="mine-avatar"><img src="${A("app/MeteorPay/appLogo.png")}" alt="" /></div>
          <div>
            <div class="mine-name">${MP.esc(S.user.name)}</div>
            <div class="mine-id">ID: ${MP.esc(S.user.id)} <button data-copy="${MP.esc(S.user.id)}" aria-label="Copy ID">${MP.icon("copy", 12)}</button></div>
            <div class="mine-vip"><span class="chip">VIP ${MP.esc(S.user.vip)}</span><span class="chip">Member since ${MP.esc(S.user.joined)}</span></div>
          </div>
          <div class="mine-actions">
            <button class="icon-btn" data-nav="notifications" aria-label="Notifications">${MP.icon("bell", 18)}${MP.unreadCount() ? '<span class="icon-dot"></span>' : ""}</button>
            <button class="icon-btn" data-nav="settings" aria-label="Settings">${MP.icon("settings", 18)}</button>
          </div>
        </div>
      </div>

      <div class="balance-card mine-balance">
        <div class="balance-top">
          <div>
            <div class="balance-label">Total Balance</div>
            <div class="balance-amount"><span class="cur">₹</span>${MP.balanceVisible()}</div>
            <div class="balance-usdt">${MP.fmt(S.balances.usdt)} USDT · Team rebate ₹${MP.fmt(S.team.rebate)}</div>
          </div>
          <button class="eye-btn" data-action="toggle-balance">${MP.icon(S.settings.hideBalance ? "eyeOff" : "eye", 17)}</button>
        </div>
        <div class="balance-actions">
          <button class="btn btn-primary" data-nav="recharge">${MP.icon("plus", 16)} Recharge</button>
          <button class="btn btn-light" data-nav="withdraw">${MP.icon("arrowUpRight", 15)} Withdraw</button>
        </div>
      </div>

      <div class="page" style="padding-top:16px">
        <div class="mine-menu">
          ${grid.map(([nav, label, icon, color]) => `
            <button class="quick-item" data-nav="${nav}">
              <span class="quick-ic ${color}">${MP.icon(icon, 21)}</span>
              <span class="quick-label">${label}</span>
            </button>`).join("")}
        </div>

        <div class="super-banner section" data-nav="ranking">
          <img src="${A("mine/superImg.png")}" alt="" />
          <div class="grow"><div class="st">X Pay VIP Club</div><div class="ss">Unlock higher limits &amp; priority settlement</div></div>
          <span class="chev">${MP.icon("chevron", 16)}</span>
        </div>

        <div class="section">
          <div class="team-banner" data-nav="team">
            <img src="${A("mine/teamBanner.png")}" alt="My team" />
          </div>
        </div>

        <div class="section">
          <div class="list">
            <button class="list-row" data-action="open-tutorial-img" data-img="usdt/t2.png">
              <span class="li-icon gold">${MP.icon("play", 17)}</span>
              <span class="grow"><span class="li-title" style="display:block">Video tutorials</span><span class="li-sub" style="display:block">Deposit, buy, sell &amp; withdraw guides</span></span>
              <span class="chev">${MP.icon("chevron", 17)}</span>
            </button>
            <button class="list-row" data-nav="support">
              <span class="li-icon green">${MP.icon("headset", 17)}</span>
              <span class="grow"><span class="li-title" style="display:block">Customer support</span><span class="li-sub" style="display:block">We're online 24/7</span></span>
              <span class="chev">${MP.icon("chevron", 17)}</span>
            </button>
            <button class="list-row" data-nav="security">
              <span class="li-icon">${MP.icon("shield", 17)}</span>
              <span class="grow"><span class="li-title" style="display:block">Security centre</span><span class="li-sub" style="display:block">Password, PIN &amp; devices</span></span>
              <span class="chev">${MP.icon("chevron", 17)}</span>
            </button>
            <button class="list-row" data-nav="settings">
              <span class="li-icon gray">${MP.icon("settings", 17)}</span>
              <span class="grow"><span class="li-title" style="display:block">Settings</span><span class="li-sub" style="display:block">Language, notifications &amp; more</span></span>
              <span class="chev">${MP.icon("chevron", 17)}</span>
            </button>
          </div>
        </div>

        <button class="btn btn-danger btn-block mt16" data-action="logout">${MP.icon("logout", 17)} Log out</button>
        <div class="version">X Pay v4.9.7 · Build 497</div>
      </div>
    </div>`;
  };
})();
