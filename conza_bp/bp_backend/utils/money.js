'use strict';

// All referral money maths is done in integer paise. Rounding is half-up to 1 paisa.
const REFERRAL_RATE_BPS = 50; // 0.5% = 50 basis points

const toPaise = (rupees) => {
  const n = Number(rupees);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const paise = Math.round(Number((n * 100).toFixed(6)));
  return Number.isSafeInteger(paise) ? paise : 0;
};

const paiseToRupees = (paise) => paise / 100;

// round_half_up(a * b / c) for non-negative integers
const mulDivRound = (a, b, c) =>
  Number((BigInt(a) * BigInt(b) * 2n + BigInt(c)) / (BigInt(c) * 2n));

const referralCommissionPaise = (earningsPaise) =>
  mulDivRound(earningsPaise, REFERRAL_RATE_BPS, 10000);

module.exports = { REFERRAL_RATE_BPS, toPaise, paiseToRupees, mulDivRound, referralCommissionPaise };
