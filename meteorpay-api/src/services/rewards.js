"use strict";
const { run, get, all, tx } = require("../db");
const ledger = require("./ledger");
const notifications = require("./notifications");
const team = require("./team");
const settings = require("./settings");
const { errors } = require("../lib/errors");

const DAY = 86_400_000;

const startOfDay = (ts) => {
  const d = new Date(Number(ts));
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

function newcomerClaims(userId) {
  return all(
    "SELECT slot, amount, created_at FROM reward_claims WHERE user_id = ? AND kind = 'newcomer' ORDER BY slot",
    userId
  );
}

function inviteClaims(userId) {
  return all(
    "SELECT slot, amount, created_at FROM reward_claims WHERE user_id = ? AND kind = 'invite' ORDER BY slot",
    userId
  );
}

function claimNewcomer(userId) {
  return tx(() => {
    const s = settings.load();
    let claims = newcomerClaims(userId);
    const last = claims.length ? Number(claims[claims.length - 1].created_at) : 0;

    // A missed day resets the streak (compare calendar days, not 24h windows).
    if (claims.length && startOfDay(Date.now()) - startOfDay(last) > DAY) {
      run("DELETE FROM reward_claims WHERE user_id = ? AND kind = 'newcomer'", userId);
      claims = [];
    }

    if (claims.length && startOfDay(last) === startOfDay(Date.now())) {
      throw errors.conflict("You have already claimed today's reward. Come back tomorrow.");
    }

    const day = claims.length + 1;
    if (day > s.daily_rewards.length) {
      throw errors.conflict("You have completed the 7-day newcomer streak.");
    }

    const amount = Number(s.daily_rewards[day - 1]);

    run(
      `INSERT INTO reward_claims (user_id, kind, slot, amount, created_at)
       VALUES (?, 'newcomer', ?, ?, ?)`,
      userId,
      day,
      amount,
      Date.now()
    );

    ledger.creditUser(userId, "INR", amount, {
      contra: "reward_expense",
      ref: `reward:newcomer:${userId}:${day}`,
      kind: "reward",
      memo: `Newcomer day ${day} reward`,
    });

    notifications.push(userId, "Newcomer reward claimed", `₹${(amount / 100).toFixed(0)} has been added to your RP balance.`, "gift");

    return { day, amount, claimed: day, total: s.daily_rewards.length };
  });
}

function claimInvite(userId, slot) {
  return tx(() => {
    const s = settings.load();
    const index = Number(slot) - 1;
    const milestone = s.invite_milestones[index];
    if (!milestone) throw errors.badRequest("Unknown invitation milestone.");

    const already = get(
      "SELECT id FROM reward_claims WHERE user_id = ? AND kind = 'invite' AND slot = ?",
      userId,
      Number(slot)
    );
    if (already) throw errors.conflict("This milestone reward has already been claimed.");

    const referrals = team.teamSize(userId);
    if (referrals < milestone.count) {
      throw errors.conflict(`Invite ${milestone.count} friends to unlock this reward.`);
    }

    const amount = Number(milestone.amount);
    run(
      `INSERT INTO reward_claims (user_id, kind, slot, amount, created_at)
       VALUES (?, 'invite', ?, ?, ?)`,
      userId,
      Number(slot),
      amount,
      Date.now()
    );

    ledger.creditUser(userId, "INR", amount, {
      contra: "reward_expense",
      ref: `reward:invite:${userId}:${slot}`,
      kind: "reward",
      memo: `Invitation milestone ${milestone.count} reward`,
    });

    notifications.push(userId, "Invitation reward claimed", `₹${(amount / 100).toFixed(0)} milestone bonus added to your balance.`, "gift");

    return { slot: Number(slot), amount };
  });
}

function summary(userId) {
  const s = settings.load();
  const newcomer = newcomerClaims(userId);
  const invite = inviteClaims(userId);
  const last = newcomer.length ? Number(newcomer[newcomer.length - 1].created_at) : 0;
  const claimedToday = !!last && startOfDay(last) === startOfDay(Date.now());
  const nextDay = newcomer.length >= s.daily_rewards.length ? null : newcomer.length + 1;
  const referrals = team.teamSize(userId);

  return {
    claimedDays: newcomer.map((c) => c.slot),
    inviteClaimed: invite.map((c) => c.slot),
    lastClaim: last || null,
    canClaimToday: !claimedToday && nextDay !== null,
    nextDay,
    streak: newcomer.length,
    referrals,
    dailyRewards: s.daily_rewards,
    milestones: s.invite_milestones.map((m, i) => ({
      slot: i + 1,
      count: m.count,
      amount: m.amount,
      unlocked: referrals >= m.count,
      claimed: invite.some((c) => c.slot === i + 1),
    })),
  };
}

module.exports = { claimNewcomer, claimInvite, summary, newcomerClaims, inviteClaims };
