/* X Pay — settings, profile, cards, security, support, legal */
(function () {
  const MP = (window.MP = window.MP || {});
  const S = MP.state;
  const A = (p) => "assets/" + p;

  MP.screens.settings = function () {
    const row = (icon, color, title, value, action, nav) => `
      <button class="settings-row" ${nav ? `data-nav="${nav}"` : `data-action="${action}"`}>
        <span class="li-icon ${color}">${MP.icon(icon, 17)}</span>
        <span class="settings-title">${title}</span>
        <span class="settings-value">${value || ""} ${MP.icon("chevron", 15)}</span>
      </button>`;
    return `<div class="screen-inner">
      ${MP.appbar("Settings")}
      <div class="page">
        <div class="card" style="display:flex;align-items:center;gap:12px;margin-bottom:16px" data-nav="profile" role="button" tabindex="0">
          <span class="avatar avatar-md"><img src="${A("app/MeteorPay/appLogo.png")}" alt="" /></span>
          <span class="grow"><span style="font-size:14px;font-weight:800;display:block">${MP.esc(S.user.name)}</span><span class="tiny muted">${MP.esc(S.user.phone)} · VIP ${MP.esc(S.user.vip)}</span></span>
          <span class="chev">${MP.icon("chevron", 17)}</span>
        </div>

        <div class="settings-label">Account</div>
        <div class="settings-group" style="margin-bottom:16px">
          ${row("user", "", "Edit profile", MP.esc(S.user.name), "", "profile")}
          ${row("bank", "", "Bank accounts & UPI", `${S.cards.length} linked`, "", "bankcards")}
          ${row("shield", "", "Security centre", "Password, PIN", "", "security")}
          ${row("list", "", "Transaction records", "", "", "records")}
        </div>

        <div class="settings-label">Preferences</div>
        <div class="settings-group" style="margin-bottom:16px">
          <button class="settings-row" data-action="toggle-setting" data-setting="notifications">
            <span class="li-icon">${MP.icon("bell", 17)}</span>
            <span class="settings-title">Push notifications</span>
            <span class="settings-value" style="gap:8px"><span class="tiny">${S.settings.notifications ? "On" : "Off"}</span><span class="switch"><input type="checkbox" ${S.settings.notifications ? "checked" : ""} tabindex="-1" /><span></span></span></span>
          </button>
          <button class="settings-row" data-action="toggle-setting" data-setting="promo">
            <span class="li-icon gold">${MP.icon("megaphone", 17)}</span>
            <span class="settings-title">Promotions & offers</span>
            <span class="settings-value" style="gap:8px"><span class="tiny">${S.settings.promo ? "On" : "Off"}</span><span class="switch"><input type="checkbox" ${S.settings.promo ? "checked" : ""} tabindex="-1" /><span></span></span></span>
          </button>
          <button class="settings-row" data-action="toggle-setting" data-setting="hideBalance">
            <span class="li-icon gray">${MP.icon("eyeOff", 17)}</span>
            <span class="settings-title">Hide balances</span>
            <span class="settings-value" style="gap:8px"><span class="tiny">${S.settings.hideBalance ? "On" : "Off"}</span><span class="switch"><input type="checkbox" ${S.settings.hideBalance ? "checked" : ""} tabindex="-1" /><span></span></span></span>
          </button>
          ${row("globe", "", "Language", MP.esc(S.settings.language), "language")}
        </div>

        <div class="settings-label">Support</div>
        <div class="settings-group" style="margin-bottom:16px">
          ${row("headset", "green", "Help & live chat", "Online", "", "support")}
          ${row("play", "gold", "Video tutorials", "", "", "tutorial")}
          ${row("info", "", "About X Pay", "v4.9.7", "", "about")}
          ${row("list", "", "Terms & conditions", "", "", "terms")}
          ${row("lock", "", "Privacy policy", "", "", "privacy")}
        </div>

        <button class="btn btn-danger btn-block mt8" data-action="logout">${MP.icon("logout", 16)} Log out</button>
        <div class="version">X Pay v4.9.7 · Build 497</div>
      </div>
    </div>`;
  };

  MP.screens.profile = function () {
    return `<div class="screen-inner">
      ${MP.appbar("Edit Profile")}
      <div class="page">
        <div class="profile-head">
          <div class="profile-avatar"><img src="${A("app/MeteorPay/appLogo.png")}" alt="" /><span class="edit-badge">${MP.icon("edit", 13)}</span></div>
          <div class="profile-name">${MP.esc(S.user.name)}</div>
          <div class="profile-phone">+91 ${MP.esc(S.user.phone)} · Joined ${MP.esc(S.user.joined)}</div>
        </div>
        <form id="profileForm">
          <div class="field">
            <label class="label">Full name</label>
            <div class="input-wrap"><span class="input-icon">${MP.icon("user", 18)}</span><input id="profileName" type="text" value="${MP.esc(S.user.name)}" /></div>
          </div>
          <div class="field">
            <label class="label">Mobile number</label>
            <div class="input-wrap" style="opacity:.65"><span class="prefix">+91</span><span class="input-icon">${MP.icon("phone", 17)}</span><input type="tel" value="${MP.esc(S.user.phone)}" disabled /></div>
            <div class="form-hint">Contact support to change your registered number.</div>
          </div>
          <div class="field">
            <label class="label">Email address</label>
            <div class="input-wrap"><span class="input-icon">${MP.icon("mail", 18)}</span><input id="profileEmail" type="email" value="${MP.esc(S.user.email)}" /></div>
          </div>
          <div class="field">
            <label class="label">Invite code</label>
            <div class="input-wrap soft"><span class="input-icon">${MP.icon("gift", 18)}</span><input type="text" value="${MP.esc(S.user.inviteCode)}" readonly /><button type="button" class="suffix" data-copy="${MP.esc(S.user.inviteCode)}">Copy</button></div>
          </div>
          <button class="btn btn-primary btn-block mt8" type="submit">Save changes</button>
        </form>

        <div class="card mt16">
          <div class="row gap10"><span class="badge-icon">${MP.icon("crown", 20)}</span><div class="grow"><div style="font-size:13px;font-weight:800">VIP Level ${S.user.vip}</div><div class="tiny muted mt4">Trade ₹50,000 more to reach VIP 2</div></div></div>
          <div class="progress mt12"><span style="width:42%"></span></div>
          <div class="row between mt8"><span class="tiny muted">₹28,450 traded</span><span class="tiny bold">₹50,000</span></div>
        </div>
      </div>
    </div>`;
  };

  MP.screens.bankcards = function () {
    return `<div class="screen-inner">
      ${MP.appbar("Bank Accounts", { sub: "Add multiple bank / UPI accounts", right: `<button class="icon-btn" data-action="open-addcard" aria-label="Add">${MP.icon("plus", 18)}</button>` })}
      <div class="page">
        ${S.cards.length ? S.cards.map((c) => c.kind === "bank" ? `
          <div class="bank-card mb12">
            <div class="bc-bank">${MP.esc(c.bank)} <span class="bc-type">BANK</span></div>
            <div class="bc-num">•••• •••• •••• ${MP.esc(c.number)}</div>
            <div class="row between">
              <div><div class="bc-owner">ACCOUNT HOLDER</div><div class="bc-name">${MP.esc(c.holder)}</div></div>
              <div style="text-align:right"><div class="bc-owner">IFSC</div><div class="bc-name">${MP.esc(c.ifsc)}</div></div>
            </div>
            <button class="btn btn-xs mt12" style="background:rgba(255,255,255,.18);color:#fff" data-action="remove-card" data-id="${MP.esc(c.id)}">${MP.icon("trash", 12)} Remove</button>
          </div>` : `
          <div class="card mb12">
            <div class="row gap11">
              <span class="li-icon">${MP.icon("phone", 18)}</span>
              <div class="grow"><div style="font-size:13px;font-weight:800">UPI ID</div><div class="tiny muted mt4">${MP.esc(c.upi)}</div></div>
              <button class="btn btn-xs btn-light" data-copy="${MP.esc(c.upi)}">Copy</button>
            </div>
            <div class="row gap8 mt12"><span class="chip success">Verified</span><span class="chip">${MP.esc(c.holder)}</span><button class="btn btn-xs btn-danger" style="margin-left:auto" data-action="remove-card" data-id="${MP.esc(c.id)}">${MP.icon("trash", 11)} Remove</button></div>
          </div>`).join("") : MP.empty("emptyData/ic_no_bank_card.png", "No payout account", "Add a bank account or UPI ID so admin can send your payouts.")}
        <button class="btn btn-primary btn-block mt12" data-action="open-addcard">${MP.icon("plus", 17)} Add bank / UPI</button>
        <div class="info-note mt16">${MP.icon("shield", 15)}<span>Add multiple bank / UPI accounts. Admin sends payouts to these accounts; names must match your X Pay profile.</span></div>
      </div>
    </div>`;
  };

  MP.screens.security = function () {
    return `<div class="screen-inner">
      ${MP.appbar("Security Centre")}
      <div class="page">
        <div class="card-grad">
          <div class="row gap12" style="position:relative;z-index:2">
            <span class="badge-icon" style="background:rgba(255,255,255,.18);color:#fff">${MP.icon("shieldCheck", 22)}</span>
            <div><div style="font-size:15px;font-weight:800">Your account is secure</div><div class="tiny" style="opacity:.75;margin-top:3px">Last login: Today, ${new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</div></div>
          </div>
        </div>

        <div class="section">
          <div class="section-title mb12">Change password</div>
          <form id="passwordForm" class="card">
            <div class="field"><label class="label">Current password</label><div class="input-wrap soft"><span class="input-icon">${MP.icon("lock", 17)}</span><input id="curPass" type="password" placeholder="Current password" /></div></div>
            <div class="field"><label class="label">New password</label><div class="input-wrap soft"><span class="input-icon">${MP.icon("key", 17)}</span><input id="newPass" type="password" placeholder="Min 8 characters" /></div></div>
            <div class="field" style="margin-bottom:12px"><label class="label">Confirm new password</label><div class="input-wrap soft"><span class="input-icon">${MP.icon("key", 17)}</span><input id="newPass2" type="password" placeholder="Re-enter new password" /></div></div>
            <button class="btn btn-primary btn-block" type="submit">Update password</button>
          </form>
        </div>

        <div class="section">
          <div class="section-title mb12">Security settings</div>
          <div class="settings-group">
            <button class="settings-row" data-action="toggle-setting" data-setting="biometric">
              <span class="li-icon">${MP.icon("user", 16)}</span>
              <span class="settings-title">Biometric login</span>
              <span class="settings-value"><span class="switch"><input type="checkbox" ${S.settings.biometric ? "checked" : ""} tabindex="-1" /><span></span></span></span>
            </button>
            <div class="settings-row">
              <span class="li-icon green">${MP.icon("shield", 16)}</span>
              <span class="settings-title">Two-factor authentication</span>
              <span class="settings-value"><span class="chip success">Enabled</span></span>
            </div>
            <div class="settings-row">
              <span class="li-icon gold">${MP.icon("key", 16)}</span>
              <span class="settings-title">Transaction PIN</span>
              <span class="settings-value"><span class="chip success">Set</span></span>
            </div>
          </div>
        </div>

        <div class="section">
          <div class="section-title mb12">Active devices</div>
          <div class="list">
            <div class="list-row">
              <span class="li-icon green">${MP.icon("phone", 17)}</span>
              <span class="grow"><span class="li-title" style="display:block">This device</span><span class="li-sub" style="display:block">Chrome · Windows · Now</span></span>
              <span class="chip success">Current</span>
            </div>
            <div class="list-row">
              <span class="li-icon gray">${MP.icon("phone", 17)}</span>
              <span class="grow"><span class="li-title" style="display:block">Android device</span><span class="li-sub" style="display:block">X Pay app · 2 days ago</span></span>
              <button class="btn btn-xs btn-danger" data-action="toast" data-msg="Device removed">Remove</button>
            </div>
          </div>
        </div>
        <div class="version">Report suspicious activity to support immediately.</div>
      </div>
    </div>`;
  };

  MP.screens.support = function () {
    return `<div class="screen-inner" style="height:100%">
      <div class="chat-page">
        <div class="chat-head">
          <button class="back-btn" data-back>${MP.icon("back", 20)}</button>
          <span class="avatar avatar-md"><img src="${A("app/MeteorPay/serviceIcon.png")}" alt="" /></span>
          <div><div style="font-size:13.5px;font-weight:800">X Pay Support</div><div class="online"><i></i> Online · replies in ~1 min</div></div>
          <button class="icon-btn" style="margin-left:auto" data-action="toast" data-msg="Use live chat to reach support">${MP.icon("phone", 17)}</button>
        </div>
        <div class="chat-body" id="chatBody">
          ${S.chat.map((m) => `<div class="msg ${m.from === "user" ? "user" : "bot"}">${MP.esc(m.text)}<div class="msg-time">${new Date(m.time).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</div></div>`).join("")}
        </div>
        <div class="chat-quick">
          <button class="pill" data-quick-msg="My deposit is not credited">Deposit issue</button>
          <button class="pill" data-quick-msg="My withdrawal is pending">Withdraw issue</button>
          <button class="pill" data-quick-msg="How do I verify my UTR?">UTR help</button>
          <button class="pill" data-quick-msg="How does the team rebate work?">Team rebate</button>
        </div>
        <form id="chatForm" class="chat-input-row">
          <input class="chat-input" id="chatInput" type="text" placeholder="Type your message…" autocomplete="off" />
          <button class="chat-send" type="submit" aria-label="Send">${MP.icon("send", 18)}</button>
        </form>
      </div>
    </div>`;
  };

  MP.screens.about = function () {
    return `<div class="screen-inner">
      ${MP.appbar("About X Pay")}
      <div class="page">
        <div class="card center" style="padding:26px 18px">
          <img src="${A("app/MeteorPay/appLogo.png")}" alt="X Pay" style="width:82px;height:82px;border-radius:22px;margin:0 auto;box-shadow:0 12px 28px rgba(50,40,120,.25)" />
          <div style="font-size:20px;font-weight:900;margin-top:12px">X Pay</div>
          <div class="tiny muted mt4">Version 4.9.7 · Build 497</div>
          <div class="small muted mt12" style="line-height:1.7">Buy RP, deposit USDT, grow your team and withdraw earnings — all in one secure app.</div>
          <div class="row center gap8 mt16" style="justify-content:center">
            <span class="chip primary">Fast</span><span class="chip success">Secure</span><span class="chip gold">24/7 Support</span>
          </div>
        </div>

        <div class="section">
          <div class="list">
            <button class="list-row" data-nav="terms"><span class="li-icon">${MP.icon("list", 17)}</span><span class="grow"><span class="li-title" style="display:block">Terms &amp; conditions</span></span><span class="chev">${MP.icon("chevron", 17)}</span></button>
            <button class="list-row" data-nav="privacy"><span class="li-icon gray">${MP.icon("lock", 17)}</span><span class="grow"><span class="li-title" style="display:block">Privacy policy</span></span><span class="chev">${MP.icon("chevron", 17)}</span></button>
            <button class="list-row" data-nav="support"><span class="li-icon green">${MP.icon("headset", 17)}</span><span class="grow"><span class="li-title" style="display:block">Contact support</span></span><span class="chev">${MP.icon("chevron", 17)}</span></button>
            <button class="list-row" data-action="check-update"><span class="li-icon gold">${MP.icon("refresh", 17)}</span><span class="grow"><span class="li-title" style="display:block">Check for updates</span></span><span class="chev">${MP.icon("chevron", 17)}</span></button>
            <a class="list-row" href="/XPay.apk" download style="color:inherit;text-decoration:none"><span class="li-icon">${MP.icon("download", 17)}</span><span class="grow"><span class="li-title" style="display:block">Download Android APK</span></span><span class="chev">${MP.icon("chevron", 17)}</span></a>
          </div>
        </div>

        <div class="section">
          <div class="card">
            <div class="row between"><span class="tiny muted">Official website</span><a class="bold small" style="color:inherit;text-decoration:none" href="https://xpay-app.pages.dev/" target="_blank" rel="noopener">xpay-app.pages.dev</a></div>
            <div class="divider"></div>
            <div class="row between"><span class="tiny muted">Support email</span><span class="bold small">help@xpay.app</span></div>
            <div class="divider"></div>
            <div class="row between"><span class="tiny muted">Service hours</span><span class="bold small">24 / 7</span></div>
          </div>
        </div>

        <div class="version">© 2026 X Pay. All rights reserved.</div>
      </div>
    </div>`;
  };

  MP.screens.terms = function () {
    return `<div class="screen-inner">
      ${MP.appbar("Terms & Conditions")}
      <div class="page">
        <div class="card legal">
          <p class="tiny muted">Last updated: 30 November 2026</p>
          <h3>1. Acceptance of terms</h3>
          <p>By creating an account or using X Pay you agree to these terms. If you do not agree, please do not use the service.</p>
          <h3>2. Eligibility</h3>
          <p>You must be at least 18 years old and legally permitted to use digital asset services in your jurisdiction. You are responsible for complying with local laws.</p>
          <h3>3. Account & security</h3>
          <p>Keep your password, transaction PIN and OTP confidential. You are responsible for all activity under your account. Notify support immediately of unauthorised access.</p>
          <h3>4. RP balance</h3>
          <p>RP is an in-app reward and settlement balance. It is not a bank deposit, security or investment product. RP can be used for purchases, sells and withdrawals subject to verification.</p>
          <h3>5. Deposits & withdrawals</h3>
          <p>Crypto deposits require the correct network. Sending assets on the wrong network may result in permanent loss. Withdrawals may be reviewed and delayed for security checks.</p>
          <h3>6. Fees</h3>
          <p>Applicable network, processing and conversion fees are shown before you confirm a transaction. Fees may change with network conditions.</p>
          <h3>7. Prohibited activity</h3>
          <p>Fraud, money laundering, fake accounts, self-invites, abuse of promotions and use of stolen payment instruments are strictly prohibited and may result in account closure.</p>
          <h3>8. Limitation of liability</h3>
          <p>Digital asset prices can be volatile. X Pay is not liable for market losses, network delays or actions of third-party payment providers.</p>
          <h3>9. Changes</h3>
          <p>We may update these terms. Continued use after an update constitutes acceptance of the revised terms.</p>
          <h3>10. Contact</h3>
          <p>Questions? Reach us any time via in-app support or help@xpay.app.</p>
        </div>
      </div>
    </div>`;
  };

  MP.screens.privacy = function () {
    return `<div class="screen-inner">
      ${MP.appbar("Privacy Policy")}
      <div class="page">
        <div class="card legal">
          <p class="tiny muted">Last updated: 30 November 2026</p>
          <h3>Information we collect</h3>
          <p>We collect your name, mobile number, email, device information and transaction records needed to operate your account and comply with applicable rules.</p>
          <h3>How we use it</h3>
          <p>To verify identity, process deposits and withdrawals, prevent fraud, provide support and improve the product. We do not sell your personal data.</p>
          <h3>Sharing</h3>
          <p>We may share limited data with payment partners, KYC providers and regulators where required by law. Partners are bound by confidentiality obligations.</p>
          <h3>Storage & security</h3>
          <p>Data is protected with encryption in transit and access controls. We retain records as long as required for legal and accounting purposes.</p>
          <h3>Your rights</h3>
          <p>You may request access, correction or deletion of your data by contacting support. Some records may be retained where the law requires it.</p>
          <h3>Cookies</h3>
          <p>X Pay stores a secure session token in your browser to keep you signed in. You can sign out at any time.</p>
          <h3>Contact</h3>
          <p>Privacy questions: privacy@xpay.app.</p>
        </div>
      </div>
    </div>`;
  };
})();
