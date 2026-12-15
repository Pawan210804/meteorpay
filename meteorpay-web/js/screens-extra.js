/* X Pay — recharge, withdraw, team, invite, ranking, award, records, tutorial */
(function () {
  const MP = (window.MP = window.MP || {});
  const S = MP.state;
  const A = (p) => "assets/" + p;

  const NETWORKS = {
    TRC20: { name: "TRON (TRC20)", fee: "1 USDT", time: "1–3 min", addr: "TQm5vXe8dJr3kYpWq7nLb2sHc9aF4uZx6P" },
    ERC20: { name: "Ethereum (ERC20)", fee: "5 USDT", time: "3–10 min", addr: "0x7A9f3C2e5B8d1A4c6F0e9D2b5C8a1E4f7B3d6C9a" },
    BEP20: { name: "BNB Chain (BEP20)", fee: "0.8 USDT", time: "1–5 min", addr: "0x3F8a1C4e7B2d5A9c6E0f3D8b1A4c7F2e5B9d6C3a" },
  };
  MP.NETWORKS = NETWORKS;

  /* ---------- recharge ---------- */
  MP.screens.recharge = function () {
    delete MP.ui.uploads.recharge;
    const net = MP.ui.network || "TRC20";
    const info = NETWORKS[net];
    const history = S.transactions.filter((t) => t.type === "recharge").slice(0, 3);
    return `<div class="screen-inner">
      ${MP.appbar("Recharge USDT", { sub: "Deposit crypto to your wallet", right: `<button class="icon-btn" data-nav="tutorial" aria-label="Tutorial">${MP.icon("play", 16)}</button>` })}
      <div class="page">
        <div class="card">
          <div class="coin-header">
            <img src="${A("usdt/icon.png")}" alt="USDT" />
            <div class="grow"><div class="ct">Tether USD (USDT)</div><div class="cs">1 USDT ≈ ₹${MP.RATE_USDT}.00 · Secured by blockchain</div></div>
            <span class="chip success">Online</span>
          </div>
          <div class="divider"></div>
          <div class="label">Select network</div>
          <div class="net-chips">
            ${Object.entries(NETWORKS).map(([k, v]) => `<button class="net-chip ${k === net ? "active" : ""}" data-network="${k}">${k}<small>Fee ${v.fee}</small></button>`).join("")}
          </div>
        </div>

        <div class="wallet-card mt12">
          <div class="row between" style="position:relative;z-index:2">
            <div><div class="w-label">Deposit address</div><div class="w-net">${MP.esc(info.name)}</div></div>
            <span class="chip dark">${MP.esc(net)}</span>
          </div>
          <div class="qr-flex mt12" style="position:relative;z-index:2">
            <canvas class="qr-canvas" width="284" height="284" data-qr="${MP.esc(info.addr)}"></canvas>
            <div class="grow">
              <div class="w-addr">${MP.esc(info.addr)}</div>
              <button class="btn btn-sm btn-white mt12" data-copy="${MP.esc(info.addr)}">${MP.icon("copy", 14)} Copy address</button>
            </div>
          </div>
          <div class="tiny" style="opacity:.6;margin-top:12px;position:relative;z-index:2">Only send USDT on ${net}. Other assets will be lost.</div>
        </div>

        <div class="warn mt12">${MP.icon("alert", 15)}<span>Send only <b>USDT</b> to this address on the <b>${net}</b> network. Minimum deposit 10 USDT.</span></div>

        <div class="card mt12">
          <label class="label">Amount (USDT)</label>
          <div class="input-wrap soft"><span class="input-icon">${MP.svgUsdt ? MP.svgUsdt(18) : MP.icon("coins", 18)}</span><input id="rechargeAmount" type="number" inputmode="decimal" placeholder="Enter USDT amount" /></div>
          <div class="quick-amounts" data-target="rechargeAmount">
            <button class="quick" data-amount="10">10</button>
            <button class="quick" data-amount="50">50</button>
            <button class="quick" data-amount="100">100</button>
            <button class="quick" data-amount="300">300</button>
            <button class="quick" data-amount="500">500</button>
          </div>
          <div class="bonus-tiers-card mt10"><b>Recharge bonuses</b><div class="tiny muted mt4">100 USDT: +₹500 RP · 300 USDT: +₹2,000 RP · 500 USDT: +₹5,000 RP</div></div>
          <div class="amount-eq" id="rechargeEq">You will receive USDT after admin approval</div>
          <label class="label mt12">Payment screenshot</label>
          <label class="upload-box" id="rechargeUpload">
            <input type="file" accept="image/*" data-upload="recharge" />
            <span class="u-icon">${MP.icon("image", 19)}</span>
            <span class="u-text">Tap to upload payment screenshot</span>
          </label>
          <button class="btn btn-primary btn-block mt16" data-action="recharge-submit">Submit deposit</button>
          <div class="form-error center" id="rechargeError"></div>
        </div>

        <div class="section">
          <div class="banner-card" data-nav="tutorial"><img src="${A("usdt/videoCover.png")}" alt="Video tutorial" /></div>
        </div>

        <div class="section">
          <div class="section-head"><div class="section-title">Recent deposits</div><button class="link" data-nav="records">View all</button></div>
          ${history.length ? `<div class="list">${history.map((t) => `<div>${MP.txRow(t)}</div>`).join("")}</div>` : MP.empty("emptyData/ic_no_order.png", "No deposits yet", "Your USDT deposits will appear here.")}
        </div>
      </div>
    </div>`;
  };

  /* ---------- withdraw ---------- */
  MP.screens.withdraw = function () {
    const method = MP.ui.withdrawMethod || "bank";
    const cards = S.cards;
    const selectedId = MP.ui.cardId || (cards[0] && cards[0].id);
    const selected = cards.find((c) => c.id === selectedId) || cards[0];
    const kind = method === "upi" ? "upi" : "bank";
    const hasPayout = method === "usdt" || cards.some((c) => c.kind === kind);
    const history = S.transactions.filter((t) => t.type === "withdraw").slice(0, 3);
    const methodLabel = { bank: "Bank transfer", upi: "UPI transfer", usdt: "USDT withdrawal" }[method];
    return `<div class="screen-inner">
      ${MP.appbar("Withdraw", { sub: "Cash out your balance", right: `<button class="icon-btn" data-nav="records" aria-label="Records">${MP.icon("list", 17)}</button>` })}
      <div class="page">
        <div class="card">
          <div class="between">
            <div><div class="tiny muted">Available balance</div><div style="font-size:24px;font-weight:900;letter-spacing:-.8px;margin-top:2px">₹${MP.fmt(S.balances.rp)}</div></div>
            <div style="text-align:right"><div class="tiny muted">USDT</div><div style="font-size:13px;font-weight:800;margin-top:3px">${MP.fmt(S.balances.usdt)} USDT</div></div>
          </div>
        </div>

        <div class="section">
          <div class="tabs">
            <button class="tab ${method === "bank" ? "active" : ""}" data-withdraw-method="bank">${MP.icon("bank", 14)} Bank</button>
            <button class="tab ${method === "upi" ? "active" : ""}" data-withdraw-method="upi">${MP.icon("phone", 14)} UPI</button>
            <button class="tab ${method === "usdt" ? "active" : ""}" data-withdraw-method="usdt">${MP.icon("coins", 14)} USDT</button>
          </div>
        </div>

        ${method === "usdt" ? `
        <div class="wallet-card mt12">
          <div class="w-label">Withdraw to USDT wallet</div>
          <div class="w-net">TRC20 network</div>
          <div class="field" style="margin:12px 0 0">
            <div class="input-wrap" style="background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.18)">
              <span class="input-icon" style="color:rgba(255,255,255,.6)">${MP.icon("wallet", 18)}</span>
              <input id="usdtAddress" type="text" placeholder="Paste your TRC20 address" style="color:#fff" />
            </div>
          </div>
          <div class="tiny" style="opacity:.6;margin-top:8px">Minimum ₹500 equivalent · Fee 1.5%</div>
        </div>` : `
        <div class="section">
          <div class="section-head"><div class="section-title">Payout account</div><button class="link" data-nav="bankcards">Manage</button></div>
          ${cards.length ? `<div class="list">
            ${cards.filter((c) => (method === "upi" ? c.kind === "upi" : c.kind === "bank")).map((c) => `
              <button class="list-row" data-withdraw-card="${MP.esc(c.id)}">
                <span class="li-icon">${MP.icon(c.kind === "upi" ? "phone" : "bank", 18)}</span>
                <span class="grow">
                  <span class="li-title" style="display:block">${MP.esc(c.kind === "upi" ? c.upi : `${c.bank} •••• ${c.number}`)}</span>
                  <span class="li-sub" style="display:block">${MP.esc(c.holder)}${c.kind === "bank" ? " · " + MP.esc(c.ifsc) : ""}</span>
                </span>
                <span class="pay-radio" style="${c.id === selectedId ? "border-color:var(--primary)" : ""}">${c.id === selectedId ? '<span style="width:10px;height:10px;border-radius:50%;background:var(--primary);display:block"></span>' : ""}</span>
              </button>`).join("") || `<div class="empty" style="padding:24px"><div class="e-title">No account added</div><button class="btn btn-sm btn-light mt8" data-nav="bankcards">Add account</button></div>`}
          </div>` : ""}
        </div>`}

        ${!hasPayout ? `<div class="warn mt12">${MP.icon("alert", 15)}<span><b>Payout account required.</b> Add a ${method === "upi" ? "UPI" : "bank"} account to withdraw.</span></div>` : ""}

        <div class="amount-box mt12">
          <div class="amount-label">Withdraw amount (₹)</div>
          <div class="amount-line"><span class="currency">₹</span><input id="withdrawAmount" type="number" inputmode="decimal" min="500" placeholder="0" /></div>
          <div class="amount-eq" id="withdrawEq">Minimum ₹500 · Fee 1.5%</div>
          <div class="quick-amounts" data-target="withdrawAmount">
            <button class="quick" data-amount="500">₹500</button>
            <button class="quick" data-amount="1000">₹1,000</button>
            <button class="quick" data-amount="2500">₹2,500</button>
            <button class="quick" data-amount="5000">₹5,000</button>
          </div>
        </div>

        <div class="card mt12">
          <div class="kv"><span class="k">Withdrawal method</span><span class="v">${methodLabel}</span></div>
          <div class="kv"><span class="k">Processing fee (1.5%)</span><span class="v" id="withdrawFee">₹0.00</span></div>
          <div class="kv"><span class="k">Arrival time</span><span class="v">Within 30 min</span></div>
          <div class="divider"></div>
          <div class="kv total"><span class="k">You receive</span><span class="v" id="withdrawReceive">₹0.00</span></div>
        </div>

        <button class="btn btn-primary btn-block mt16" data-action="withdraw-submit" ${hasPayout ? "" : "disabled"}>Confirm withdrawal</button>
        <div class="form-error center" id="withdrawError"></div>

        <div class="section"><div class="info-note">${MP.icon("shield", 15)}<span>Withdrawals are reviewed for your security. Make sure the payout account belongs to you.</span></div></div>

        <div class="section">
          <div class="section-head"><div class="section-title">Recent withdrawals</div><button class="link" data-nav="records">View all</button></div>
          ${history.length ? `<div class="list">${history.map((t) => `<div>${MP.txRow(t)}</div>`).join("")}</div>` : MP.empty("emptyData/ic_no_bank_card.png", "No withdrawals", "Your withdrawals will show up here.")}
        </div>
      </div>
    </div>`;
  };

  /* ---------- team ---------- */
  MP.screens.team = function () {
    const tab = MP.ui.teamTab || 0;
    const members = S.team.members.filter((m) => !tab || m.level === tab);
    const levelCount = (l) => S.team.levels[l] || 0;
    return `<div class="screen-inner">
      ${MP.appbar("My Team", { sub: "3-level rebate mechanism", right: `<button class="icon-btn" data-action="open-share" aria-label="Share">${MP.icon("share", 17)}</button>` })}
      <div class="page">
        <div class="team-hero">
          <img class="bg" src="${A("team/shareBg.png")}" alt="" />
          <div class="th-label">My invite code</div>
          <div class="th-code"><b>${MP.esc(S.user.inviteCode)}</b><button class="th-copy" data-copy="${MP.esc(S.user.inviteCode)}">${MP.icon("copy", 14)}</button></div>
          <div class="tiny" style="opacity:.75;margin-top:6px">Invite friends and earn up to 15% rebate</div>
          <div class="team-stats">
            <div class="team-stat"><b>${S.team.total}</b><span>Total members</span></div>
            <div class="team-stat"><b>₹${MP.fmt(S.team.rebate, 0)}</b><span>Total rebate</span></div>
            <div class="team-stat"><b>${levelCount(1)}</b><span>Level 1</span></div>
          </div>
        </div>

        <div class="team-share">
          <img class="share-ic" src="${A("team/F-ws.png")}" alt="WhatsApp" data-share="whatsapp" />
          <img class="share-ic" src="${A("team/F-tg.png")}" alt="Telegram" data-share="telegram" />
          <img class="share-ic" src="${A("team/F-fb.png")}" alt="Facebook" data-share="facebook" />
          <img class="share-ic" src="${A("team/F-share.png")}" alt="Share" data-action="open-share" />
        </div>

        <div class="section">
          <div class="section-head"><div><div class="section-title">Team members</div><div class="section-sub">Earnings from each level</div></div><span class="chip primary">${members.length} shown</span></div>
          <div class="tabs mb12">
            <button class="tab ${tab === 0 ? "active" : ""}" data-team-tab="0">All</button>
            <button class="tab ${tab === 1 ? "active" : ""}" data-team-tab="1">Level 1</button>
            <button class="tab ${tab === 2 ? "active" : ""}" data-team-tab="2">Level 2</button>
            <button class="tab ${tab === 3 ? "active" : ""}" data-team-tab="3">Level 3</button>
          </div>
          ${members.length ? `<div class="list">${members.map((m) => `
            <div class="member-row">
              <span class="avatar avatar-sm">${MP.initials(m.name)}</span>
              <span><span class="member-name" style="display:block">${MP.esc(m.name)} ${m.active ? '<span class="chip success" style="font-size:8px;padding:1px 5px">Active</span>' : '<span class="chip" style="font-size:8px;padding:1px 5px">Inactive</span>'}</span><span class="member-date" style="display:block">Level ${MP.esc(m.level)} · Joined ${MP.esc(m.joined)}</span></span>
              <span class="member-earn">₹${MP.fmt(m.earned)}<small>commission</small></span>
            </div>`).join("")}</div>` : MP.empty("emptyData/ic_no_task.png", "No members yet", "Invite friends to build your team.")}
        </div>

        <div class="section">
          <div class="invite-card">
            <div class="row gap10">
              <span class="badge-icon">${MP.icon("gift", 22)}</span>
              <div class="grow"><div style="font-size:13px;font-weight:800">Invitation Rewards</div><div class="tiny muted mt4">Invite 3 friends and win up to ₹800</div></div>
              <button class="btn btn-sm btn-primary" data-nav="invite">View</button>
            </div>
          </div>
        </div>

        <div class="section">
          <div class="card">
            <div class="section-title" style="font-size:13px">Rebate levels</div>
            <div class="kv mt8"><span class="k">Level 1 — direct invites</span><span class="v text-primary">5%</span></div>
            <div class="kv"><span class="k">Level 2 — friends of friends</span><span class="v text-primary">3%</span></div>
            <div class="kv"><span class="k">Level 3 — extended network</span><span class="v text-primary">2%</span></div>
          </div>
        </div>
      </div>
    </div>`;
  };

  /* ---------- invite rewards ---------- */
  MP.screens.invite = function () {
    const claimed = S.rewards.inviteClaimed || [];
    const tiers = [
      { level: 1, need: 3, reward: 50, label: "Invite 3 friends", sub: "Get ₹50 instantly", have: S.team.levels[1] || 0 },
      { level: 2, need: 10, reward: 200, label: "Invite 10 friends", sub: "Get ₹200 bonus", have: S.team.total || 0 },
      { level: 3, need: 30, reward: 800, label: "Invite 30 friends", sub: "Get ₹800 mega bonus", have: S.team.total || 0 },
    ];
    return `<div class="screen-inner invite-page">
      ${MP.appbar("Invitation Rewards", { class: "transparent", right: `<button class="icon-btn" data-action="open-share" aria-label="Share">${MP.icon("share", 18)}</button>` })}
      <div class="invite-hero">
        <img class="inv-title-img" src="${A("inviteReward/t1.png")}" alt="Invitation Rewards" />
        <div class="inv-sub">Invite friends · earn together · grow faster</div>
      </div>

      <div class="invite-balance">
        <div class="ib-label">My invitation earnings</div>
        <div class="ib-value">₹${MP.fmt(S.team.rebate)}</div>
        <div class="ib-sub">${claimed.length} of ${tiers.length} milestone rewards claimed</div>
        <div class="invite-actions">
          <button class="btn btn-pink" data-action="open-share">${MP.icon("share", 15)} Invite now</button>
          <button class="btn btn-light" data-action="copy-invite">${MP.icon("copy", 14)} ${MP.esc(S.user.inviteCode)}</button>
        </div>
      </div>

      <div class="invite-card">
        <div class="row between">
          <div><div style="font-size:13px;font-weight:800">Invite progress</div><div class="tiny muted mt4">${S.team.total} friends joined with your code</div></div>
          <span class="chip pink">${S.team.total}/30</span>
        </div>
        <div class="progress pink mt12"><span style="width:${Math.min(100, (S.team.total / 30) * 100)}%"></span></div>
        <div class="row between mt8"><span class="tiny muted">Next milestone: 30 invites</span><span class="tiny bold">₹800</span></div>
      </div>

      <div class="invite-card">
        <div class="section-head" style="margin-bottom:2px"><div style="font-size:13px;font-weight:800">Milestone rewards</div><span class="chip pink">${claimed.length}/${tiers.length}</span></div>
        ${tiers.map((t) => {
          const isClaimed = claimed.includes(t.level);
          const eligible = t.have >= t.need;
          return `<div class="invite-tier">
            <img class="tier-ic" src="${A("inviteReward/reIcon.png")}" alt="" />
            <div class="grow">
              <div class="it-title">${t.label} <span class="tiny muted">(${Math.min(t.have, t.need)}/${t.need})</span></div>
              <div class="it-sub">${t.sub}</div>
            </div>
            ${isClaimed
              ? `<img src="${A("inviteReward/reComplete.png")}" alt="Completed" style="width:62px" />`
              : eligible
                ? `<button class="btn btn-xs btn-pink" data-action="claim-invite" data-level="${t.level}" data-reward="${t.reward}">Claim ₹${t.reward}</button>`
                : `<div class="it-reward">₹${t.reward}<span class="tiny muted" style="display:block;font-weight:600">Locked</span></div>`}
          </div>`;
        }).join("")}
      </div>

      <div class="invite-card">
        <img class="invite-head-img" src="${A("inviteReward/t2.png")}" alt="Rules" />
        <ol class="rules-list mt8">
          <li>Share your invite code or link with friends. They must register using it.</li>
          <li>A friend counts once they complete their first RP purchase of ₹500 or more.</li>
          <li>Milestone rewards are credited to your RP balance after you tap Claim.</li>
          <li>Self-invites, fake accounts and duplicate devices are not eligible.</li>
          <li>X Pay may update these rules at any time. Final interpretation applies.</li>
        </ol>
      </div>

      <button class="invite-big-btn" data-action="open-share" aria-label="Invite Now">
        <img src="${A("inviteReward/btn.png")}" alt="Invite Now" />
      </button>
      <div class="version">Invitation campaign valid until 31 Dec 2026</div>
    </div>`;
  };

  /* ---------- ranking ---------- */
  MP.screens.ranking = function () {
    const tabKey = MP.ui.rankTab || "daily";
    const data = S.ranking[tabKey] || S.ranking.daily;
    const top = data.slice(0, 3);
    const rest = data.slice(3);
    const maskName = (name) => {
      const parts = String(name || "").trim().split(/\s+/);
      if (parts.length === 1) return parts[0];
      return `${parts[0]} ${parts[parts.length - 1][0]}.`;
    };
    const myIndex = S.user.name ? data.findIndex((p) => p.name === maskName(S.user.name)) : -1;
    const myRank = myIndex >= 0 ? myIndex + 1 : 0;
    const medals = ["rank/r1.png", "rank/r2.png", "rank/r3.png"];
    const frames = ["rank/r1c.png", "rank/r2c.png", "rank/r3c.png"];
    const order = [1, 0, 2]; // 2nd, 1st, 3rd
    return `<div class="screen-inner rank-page">
      <div class="rank-top">
      <div class="rank-appbar">
        <button class="back-btn" data-back>${MP.icon("back", 20)}</button>
        <div class="appbar-title">Rankings</div>
        <div class="appbar-right"><button class="icon-btn ghost" data-action="rank-rewards">${MP.icon("gift", 18)}</button></div>
      </div>
      <div class="rank-hero">
        <img class="trophy" src="${A("rank/entrance.png")}" alt="" />
        <div class="rh-title">Top Traders</div>
        <div class="rh-sub">Trade more · climb higher · win rewards every week</div>
      </div>
      <div class="rank-tabs">
        <button class="tab ${tabKey === "daily" ? "active" : ""}" data-rank-tab="daily">Daily</button>
        <button class="tab ${tabKey === "weekly" ? "active" : ""}" data-rank-tab="weekly">Weekly</button>
        <button class="tab ${tabKey === "all" ? "active" : ""}" data-rank-tab="all">All time</button>
      </div>

      <div class="rank-podium">
        ${order.map((i) => {
          const p = top[i];
          const pos = i + 1;
          if (!p) {
            return `<div class="podium empty ${["first", "second", "third"][i]}">
              <div class="p-frame"><img class="p-crown" src="${A(frames[i])}" alt="" /><div class="p-avatar">–</div></div>
              <div class="p-name">Open slot</div>
              <div class="p-amt">—</div>
              <div class="p-base">${pos}</div>
            </div>`;
          }
          return `<div class="podium ${["first", "second", "third"][i]}">
            <div class="p-frame">
              <img class="p-crown" src="${A(frames[i])}" alt="" />
              <div class="p-avatar">${MP.initials(p.name)}</div>
            </div>
            <div class="p-name">${MP.esc(p.name)}</div>
            <div class="p-amt">₹${MP.fmtInt(p.amount)}</div>
            <div class="p-base">${pos}</div>
          </div>`;
        }).join("")}
      </div>
      </div>

      <div class="rank-list">
        <div class="row between" style="padding:4px 16px 10px"><span class="tiny muted">Rank · Trader</span><span class="tiny muted">Volume</span></div>
        ${rest.map((p, idx) => `
          <div class="rank-row">
            <span class="rank-no">${idx + 4}</span>
            <span class="avatar avatar-sm">${MP.initials(p.name)}</span>
            <span><span style="font-size:12.5px;font-weight:700;display:block">${MP.esc(p.name)}</span><span class="tiny muted">Verified trader</span></span>
            <span class="rank-amt">₹${MP.fmtInt(p.amount)}<small>trading volume</small></span>
          </div>`).join("")}
        ${!rest.length ? MP.empty("rank/emptyImg.png", "No ranking data", "Start trading to enter the leaderboard.") : ""}
      </div>

      <div class="my-rank">
        <span class="avatar avatar-sm" style="background:#ffd66b;color:#6b3c00">${MP.initials(S.user.name)}</span>
        <div class="grow"><div style="font-size:11.5px;font-weight:700">${MP.esc(S.user.name || "You")} (You)</div><div style="font-size:9.5px;opacity:.6">Keep trading to climb</div></div>
        <div class="mr-no">${myRank ? "#" + myRank : "—"}</div>
      </div>
      <div class="version" style="color:#b8bdd0">Rankings update every 10 minutes</div>
    </div>`;
  };

  /* ---------- newcomer award ---------- */
  MP.screens.award = function () {
    const amounts = [10, 15, 20, 25, 30, 40, 80];
    const claimed = S.rewards.claimedDays || [];
    const today = Math.min(7, (MP.remote && S.rewards.nextDay) || claimed.length + 1);
    const canClaim = MP.remote ? !!S.rewards.canClaimToday : today <= 7;
    return `<div class="screen-inner award-page">
      <div class="award-hero">
        <img class="award-hero-img" src="${A("newAward/bg.png")}" alt="" />
        <div class="award-head">
          <button class="back-btn" data-back>${MP.icon("back", 20)}</button>
          <div class="appbar-title">Newcomer Bonus</div>
          <div class="appbar-right"><button class="icon-btn ghost" data-action="award-rules">${MP.icon("info", 18)}</button></div>
        </div>
        <img class="award-logo" src="${A("newAward/logo.png")}" alt="" />
        <div class="award-title">
          <h2>Up to ₹220 Bonus</h2>
          <p>Check in for 7 days · claim bigger rewards</p>
        </div>
      </div>

      <div class="award-summary">
        <div class="row between">
          <div><div style="font-size:14px;font-weight:800">7-Day Check-in</div><div class="tiny muted mt4">Day ${Math.min(today, 7)} of 7 · keep the streak alive</div></div>
          <span class="chip gold">${claimed.length}/7 claimed</span>
        </div>
        <div class="progress gold mt12"><span style="width:${(claimed.length / 7) * 100}%"></span></div>
        <div class="award-days">
          ${amounts.map((amt, i) => {
            const day = i + 1;
            const isClaimed = claimed.includes(day);
            const isToday = day === today && !isClaimed;
            return `<div class="day-cell ${isClaimed ? "claimed" : ""} ${isToday ? "claimable" : ""}">
              ${isClaimed ? `<span class="d-check">${MP.icon("check", 9)}</span>` : isToday ? `<img class="get" src="${A("newAward/get.png")}" alt="" />` : ""}
              <div class="d-num">Day ${day}</div>
              <img class="d-coin" src="${A(day % 2 ? "newAward/coin.png" : "newAward/coin1.png")}" alt="" />
              <div class="d-amt">+₹${amt}</div>
            </div>`;
          }).join("")}
        </div>
        <button class="award-btn" data-action="claim-day" data-day="${today}" ${canClaim ? "" : "disabled"}>
          <span style="position:relative;display:block">
            <img src="${A("newAward/btn.png")}" alt="" style="width:100%" />
            <span style="position:absolute;inset:0;display:grid;place-items:center;color:#fff;font-size:14px;font-weight:800">${claimed.length >= 7 ? "All rewards claimed" : `Claim ₹${amounts[Math.min(today - 1, 6)]} · Day ${Math.min(today, 7)}`}</span>
          </span>
        </button>
      </div>

      <div class="award-rules">
        <div class="section-head" style="margin-bottom:8px"><div class="section-title" style="font-size:13px">How it works</div><span class="chip primary">Streak ${claimed.length} days</span></div>
        <ul class="bullet-list">
          <li>Log in daily and tap Claim to collect that day's bonus.</li>
          <li>Missing a day resets your streak to Day 1.</li>
          <li>Bonus is credited to your RP balance and can be used directly.</li>
          <li>One account per mobile number and device. Abuse may void rewards.</li>
        </ul>
        <div class="divider"></div>
        <div class="row between"><span class="tiny muted">Total earned so far</span><span class="bold">₹${claimed.reduce((a, c) => a + amounts[c - 1], 0)}</span></div>
      </div>
    </div>`;
  };

  /* ---------- records ---------- */
  MP.screens.records = function () {
    const tab = MP.ui.recTab || "all";
    const tabs = [["all", "All"], ["buy", "Buy"], ["recharge", "Recharge"], ["withdraw", "Withdraw"], ["reward", "Rewards"]];
    const list = (tab === "all" ? S.transactions : S.transactions.filter((t) => t.type === tab)).slice().sort((a, b) => b.createdAt - a.createdAt);
    const toInr = (t) => (t.currency === "USDT" ? t.amount * MP.RATE_USDT : t.amount);
    const totalIn = list.filter((t) => t.delta > 0 && t.status === "success").reduce((a, t) => a + toInr(t), 0);
    const totalOut = list.filter((t) => t.delta < 0 && t.status === "success").reduce((a, t) => a + toInr(t), 0);
    return `<div class="screen-inner">
      ${MP.appbar("Transaction Records", { sub: "All your wallet activity" })}
      <div class="page" style="padding-bottom:8px">
        <div class="card-grad">
          <div class="row between" style="position:relative;z-index:2">
            <div><div class="tiny" style="opacity:.72">Money in</div><div style="font-size:18px;font-weight:800;margin-top:2px">₹${MP.fmt(totalIn)}</div></div>
            <div style="text-align:right"><div class="tiny" style="opacity:.72">Money out</div><div style="font-size:18px;font-weight:800;margin-top:2px">₹${MP.fmt(totalOut)}</div></div>
          </div>
          <div class="tiny" style="opacity:.65;margin-top:12px;position:relative;z-index:2">${list.length} transactions · last updated just now</div>
        </div>
      </div>
      <div class="rec-tabs">
        ${tabs.map(([k, label]) => `<button class="pill ${tab === k ? "active" : ""}" data-rec-tab="${k}">${label}</button>`).join("")}
      </div>
      <div class="page" style="padding-top:0">
        ${list.length ? `<div class="list">${list.map((t) => `
          <div class="rec-row" data-action="tx-detail" data-id="${MP.esc(t.id)}" role="button" tabindex="0">
            <span class="tx-icon ${MP.typeMeta(t.type)[0]}">${MP.icon(MP.typeMeta(t.type)[1], 18)}</span>
            <span class="rec-main">
              <span class="rec-top"><span class="rec-title">${MP.esc(t.title)}</span>${MP.statusChip(t.status)}</span>
              <span class="rec-id" style="display:block">${MP.esc(t.id)}</span>
              <span class="rec-meta"><span>${MP.esc(t.meta.method || t.meta.network || "Wallet")}</span><span>${MP.dateTime(t.createdAt)}</span></span>
            </span>
            <span class="rec-right">
              <span class="rec-amt ${t.delta > 0 ? "pos" : "neg"}">${t.delta > 0 ? "+" : t.delta < 0 ? "-" : ""}${t.currency === "USDT" ? MP.fmt(Math.abs(t.amount)) : "₹" + MP.fmt(Math.abs(t.amount), 0)}</span>
              <span class="rec-time" style="display:block">${MP.esc(t.currency)}</span>
            </span>
          </div>`).join("")}</div>` : MP.empty("emptyData/ic_no_order.png", "No transactions", "Transactions in this category will appear here.", `<button class="btn btn-sm btn-light mt12" data-nav="home">Back to home</button>`)}
      </div>
    </div>`;
  };

  /* ---------- tutorial ---------- */
  MP.screens.tutorial = function () {
    const items = [
      { img: "usdt/t2.png", title: "How to deposit USDT", sub: "Step-by-step crypto deposit guide" },
      { img: "buyRP/uTu.png", title: "How to buy RP", sub: "UPI payment & UTR verification" },
      { img: "usdt/t3.png", title: "How to withdraw", sub: "Cash out RP to your bank" },
      { img: "usdt/t4.png", title: "Withdraw to UPI", sub: "UPI withdrawal walkthrough" },
    ];
    return `<div class="screen-inner">
      ${MP.appbar("Video Tutorials", { sub: "Learn in under 3 minutes" })}
      <div class="page">
        <div class="banner-card"><img src="${A("usdt/videoCover.png")}" alt="Video tutorials" /></div>
        <div class="section">
          <div class="section-head"><div class="section-title">All tutorials</div><span class="chip primary">${items.length} videos</span></div>
          <div class="list">
            ${items.map((it, i) => `
              <button class="list-row" data-action="open-tutorial-img" data-img="${it.img}">
                <span class="li-icon" style="width:64px;height:52px;flex:0 0 64px;border-radius:12px;overflow:hidden;background:#eef0ff;position:relative">
                  <img src="${A(it.img)}" alt="" style="width:100%;height:100%;object-fit:cover;object-position:top" />
                  <span style="position:absolute;inset:0;background:rgba(20,24,60,.28);display:grid;place-items:center;color:#fff">${MP.icon("play", 16)}</span>
                </span>
                <span class="grow"><span class="li-title" style="display:block">${it.title}</span><span class="li-sub" style="display:block">${it.sub}</span></span>
                <span class="chev">${MP.icon("chevron", 17)}</span>
              </button>`).join("")}
          </div>
        </div>
        <div class="section">
          <div class="info-note blue">${MP.icon("info", 15)}<span>Screenshots may vary slightly by app version. Use the in-app screens for the exact steps.</span></div>
        </div>
      </div>
    </div>`;
  };

  /* ---------- notifications ---------- */
  MP.screens.notifications = function () {
    const icons = { success: ["check", "green"], gift: ["gift", "gold"], pending: ["hourglass", ""], team: ["users", "green"], info: ["shield", "gray"] };
    return `<div class="screen-inner">
      ${MP.appbar("Notifications", { sub: `${MP.unreadCount()} unread`, right: `<button class="btn btn-xs btn-light" data-action="mark-all-read">Mark all read</button>` })}
      <div class="page">
        ${S.notifications.length ? `<div class="list">
          ${S.notifications.map((n) => {
            const [ic, color] = icons[n.type] || ["bell", ""];
            return `<button class="list-row" data-action="read-notification" data-id="${MP.esc(n.id)}" style="align-items:flex-start;${n.read ? "opacity:.7" : ""}">
              <span class="li-icon ${color}" style="margin-top:1px">${MP.icon(ic, 17)}</span>
              <span class="grow">
                <span class="li-title" style="display:flex;align-items:center;gap:6px">${MP.esc(n.title)}${n.read ? "" : '<span style="width:6px;height:6px;border-radius:50%;background:var(--primary);display:inline-block"></span>'}</span>
                <span class="li-sub" style="display:block;line-height:1.5;margin-top:3px">${MP.esc(n.body)}</span>
                <span class="tiny" style="color:var(--muted-2);display:block;margin-top:5px">${MP.timeAgo(n.time)}</span>
              </span>
            </button>`;
          }).join("")}
        </div>` : MP.empty("emptyData/ic_no_message.png", "No notifications", "You're all caught up!")}
      </div>
    </div>`;
  };
})();
