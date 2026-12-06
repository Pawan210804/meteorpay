"use strict";

const USDT = 1_000_000; // micro-USDT per USDT
const INR = 100; // paise per rupee

const toPaise = (rupees) => Math.round(Number(rupees || 0) * INR);
const fromPaise = (paise) => Number(paise || 0) / INR;
const toMicro = (usdt) => Math.round(Number(usdt || 0) * USDT);
const fromMicro = (micro) => Number(micro || 0) / USDT;

/** percentage of an integer amount, rounded half-up, never negative */
function pct(amount, percentage) {
  const p = Number(percentage || 0);
  if (!Number.isFinite(p) || p <= 0) return 0;
  return Math.round((amount * p) / 100);
}

/** INR value (paise) of a USDT amount (micro) at a rate expressed in paise per USDT */
function usdtToPaise(micro, ratePaise) {
  return Math.round((micro * ratePaise) / USDT);
}

/** USDT (micro) equivalent of an INR amount (paise) at a rate expressed in paise per USDT */
function paiseToUsdt(paise, ratePaise) {
  if (!ratePaise) return 0;
  return Math.round((paise * USDT) / ratePaise);
}

const fmtInr = (paise, dec = 2) =>
  fromPaise(paise).toLocaleString("en-IN", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });

const fmtUsdt = (micro, dec = 2) =>
  fromMicro(micro).toLocaleString("en-IN", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });

const major = (minor, currency) => (currency === "USDT" ? fromMicro(minor) : fromPaise(minor));

module.exports = {
  USDT,
  INR,
  toPaise,
  fromPaise,
  toMicro,
  fromMicro,
  pct,
  usdtToPaise,
  paiseToUsdt,
  fmtInr,
  fmtUsdt,
  major,
};
