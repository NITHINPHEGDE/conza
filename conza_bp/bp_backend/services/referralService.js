'use strict';

const mongoose           = require('mongoose');
const Worker             = require('../models/Worker');
const Booking            = require('../models/Booking');
const ServiceCategory    = require('../models/ServiceCategory');
const WalletTransaction  = require('../models/WalletTransaction');
const ReferralCommission = require('../models/ReferralCommission');
const ReferralRefund     = require('../models/ReferralRefund');
const ReferralLock       = require('../models/ReferralLock');
const walletService      = require('./walletService');
const AppError           = require('../utils/AppError');
const logger             = require('../utils/logger');
const { toPaise, mulDivRound, referralCommissionPaise } = require('../utils/money');
const { DEFAULT_COMMISSION_PERCENT } = require('../utils/earningEstimate');

const PAID_STATUSES    = ['paid', 'cash_collected'];
const BLOCKED_STATUSES = ['failed', 'refunded', 'cancelled', 'rejected'];

// ── Registration ──────────────────────────────────────────────────────────
const resolveReferrer = async (code, applicant = {}) => {
  if (code === undefined || code === null || code === '') return null;
  if (typeof code !== 'string') throw new AppError('Invalid referral code.', 400);
  const labourId = code.trim().toLowerCase();
  if (!labourId) return null;

  const referrer = await Worker.findOne({ labourId })
    .select('_id labourId phone username email status')
    .lean();
  if (!referrer || referrer.status === 'suspended') {
    throw new AppError('Invalid referral code.', 400);
  }

  const same = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
  if (
    same(referrer.phone, applicant.phone) ||
    same(referrer.username, applicant.username) ||
    same(referrer.email, applicant.email)
  ) {
    throw new AppError('Self-referral code is not allowed.', 400);
  }
  return referrer;
};

// ── Transaction helper ────────────────────────────────────────────────────
const withBookingLock = async (bookingId, work) => {
  for (let attempt = 1; ; attempt += 1) {
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        await ReferralLock.updateOne(
          { _id: String(bookingId) },
          { $inc: { v: 1 } },
          { upsert: true, session }
        );
        result = await work(session);
      });
      return result;
    } catch (err) {
      if (err.code !== 11000 || attempt >= 5) throw err;
    } finally {
      await session.endSession();
    }
  }
};

// ── Eligibility ───────────────────────────────────────────────────────────
const isPaymentConfirmed = (booking, entry, hasRefunds) => {
  const parts = entry ? [booking, entry] : [booking];
  if (parts.some((p) => BLOCKED_STATUSES.includes(p.paymentStatus))) return false;
  if (parts.some((p) => p.paymentStatus === 'partially_refunded')) return hasRefunds;
  return parts.some((p) => PAID_STATUSES.includes(p.paymentStatus) || p.cashCollected === true);
};

const splitByWeight = (totalPaise, weights) => {
  const safe = weights.some((w) => w > 0) ? weights : weights.map(() => 1);
  const sum = safe.reduce((a, b) => a + b, 0);
  const shares = safe.map((w) => Math.floor((totalPaise * w) / sum));
  let left = totalPaise - shares.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % shares.length, left -= 1) shares[i] += 1;
  return shares;
};

// Each completed worker's own finalized bill, in paise.
const completedWorkerBills = (booking) => {
  if (booking.bookingType !== 'labour' || booking.status === 'cancelled') return [];

  if (booking.isAutobook) {
    return (booking.workerStatuses || [])
      .filter(
        (e) =>
          e.status === 'completed' ||
          (booking.status === 'completed' && e.status === 'awaiting_customer_confirmation')
      )
      .map((e) => ({ workerId: String(e.worker), entry: e, paise: toPaise(e.subtotal || e.total) }));
  }

  if (booking.status !== 'completed') return [];
  const workerIds = (booking.workers || []).map(String);
  if (!workerIds.length) return [];

  const weights = workerIds.map((id, i) => {
    const snapshots = booking.workerSnapshot || [];
    const snap =
      snapshots.find((s) => [s?._id, s?.id, s?.workerId].some((v) => v && String(v) === id)) ||
      snapshots[i] ||
      {};
    return toPaise(snap.pricePerDay || snap.minCharge || snap.baseCharge);
  });
  const shares = splitByWeight(toPaise(booking.subtotal), weights);
  return workerIds.map((workerId, i) => ({ workerId, entry: null, paise: shares[i] }));
};

// Earnings = labour bill minus the platform commission of the job's category.
const platformCommissionBps = async (categoryName, session) => {
  const name = String(categoryName || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const category = name
    ? await ServiceCategory.findOne({ name: new RegExp(`^${name}$`, 'i') })
        .select('commission')
        .session(session)
        .lean()
    : null;
  const percent = Number.isFinite(category?.commission) ? category.commission : DEFAULT_COMMISSION_PERCENT;
  return Math.round(Math.min(Math.max(percent, 0), 100) * 100);
};

// ── Reversal maths ────────────────────────────────────────────────────────
const targetReversalPaise = (commission, refunds, booking) => {
  if (booking.paymentStatus === 'refunded') return commission.commissionPaise;

  const entry = booking.isAutobook
    ? (booking.workerStatuses || []).find((e) => String(e.worker) === String(commission.referredWorker))
    : null;
  if (entry?.paymentStatus === 'refunded') return commission.commissionPaise;

  const own = refunds.filter((r) => !r.worker || String(r.worker) === String(commission.referredWorker));
  if (own.some((r) => r.full)) return commission.commissionPaise;

  // Sum refunds that share a denominator before rounding, so 100% reverses exactly.
  const groups = new Map();
  own.forEach((r) => {
    if (r.ofPaise > 0) groups.set(r.ofPaise, (groups.get(r.ofPaise) || 0) + r.amountPaise);
  });
  let target = 0;
  groups.forEach((amount, of) => {
    target += mulDivRound(commission.commissionPaise, Math.min(amount, of), of);
  });
  return Math.min(target, commission.commissionPaise);
};

const statusFor = (c) => {
  if (c.reversedPaise >= c.commissionPaise) return 'reversed';
  if (!c.walletPosted) return 'held';
  return c.reversedPaise > 0 ? 'partially_reversed' : 'credited';
};

const postEntry = (commission, type, amountPaise, idempotencyKey, description, session) =>
  walletService.applyReferralEntry({
    workerId: commission.referrer,
    type,
    amountPaise,
    referenceId: commission.booking,
    idempotencyKey,
    description,
    metadata: {
      commissionId: String(commission._id),
      referredWorkerId: String(commission.referredWorker),
      referredName: commission.referredName,
      referredLabourId: commission.referredLabourId,
    },
    session,
  });

const creditKey = (c) => `referral:credit:${c.booking}:${c.referredWorker}`;

const applyReversal = async (commission, target, session) => {
  const delta = target - commission.reversedPaise;
  if (delta <= 0) return false;
  commission.reversedPaise = target;
  commission.status = statusFor(commission);
  await commission.save({ session });
  if (commission.walletPosted) {
    await postEntry(
      commission,
      'debit',
      delta,
      `referral:reversal:${commission.booking}:${commission.referredWorker}:${target}`,
      'Referral commission reversed (refund)',
      session
    );
  }
  return true;
};

// ── Settlement: safe to call any number of times for any job ──────────────
const settleInSession = async (bookingId, session) => {
  const result = { credited: 0, held: 0, reversed: 0 };
  const booking = await Booking.findById(bookingId).session(session).lean();
  if (!booking) return result;

  const refunds  = await ReferralRefund.find({ booking: booking._id }).session(session).lean();
  const existing = await ReferralCommission.find({ booking: booking._id }).session(session);
  const done     = new Set(existing.map((c) => String(c.referredWorker)));

  for (const bill of completedWorkerBills(booking)) {
    if (done.has(bill.workerId) || bill.paise <= 0) continue;
    if (!isPaymentConfirmed(booking, bill.entry, refunds.length > 0)) continue;

    const worker = await Worker.findById(bill.workerId)
      .select('referredBy fullName labourId')
      .session(session)
      .lean();
    if (!worker?.referredBy || String(worker.referredBy) === bill.workerId) continue;

    const referrer = await Worker.findById(worker.referredBy).select('status').session(session).lean();
    if (!referrer) continue;

    const bps = await platformCommissionBps(booking.category, session);
    const eligible = bill.paise - mulDivRound(bill.paise, bps, 10000);
    const commissionPaise = referralCommissionPaise(eligible);
    if (commissionPaise <= 0) continue;

    const walletPosted = referrer.status !== 'suspended';
    const [commission] = await ReferralCommission.create(
      [{
        booking: booking._id,
        referrer: referrer._id,
        referredWorker: bill.workerId,
        referredName: worker.fullName,
        referredLabourId: worker.labourId,
        labourAmountPaise: bill.paise,
        eligibleEarningsPaise: eligible,
        commissionPaise,
        walletPosted,
        status: walletPosted ? 'credited' : 'held',
      }],
      { session }
    );
    if (walletPosted) {
      await postEntry(commission, 'credit', commissionPaise, creditKey(commission), 'Referral commission', session);
      result.credited += 1;
    } else {
      result.held += 1;
    }
    existing.push(commission);
  }

  for (const commission of existing) {
    // Release commissions that were held while the referrer was suspended.
    if (!commission.walletPosted) {
      const referrer = await Worker.findById(commission.referrer).select('status').session(session).lean();
      const due = commission.commissionPaise - commission.reversedPaise;
      if (referrer && referrer.status !== 'suspended' && due > 0) {
        commission.walletPosted = true;
        commission.status = statusFor(commission);
        await commission.save({ session });
        await postEntry(commission, 'credit', due, creditKey(commission), 'Referral commission', session);
        result.credited += 1;
      }
    }
    if (await applyReversal(commission, targetReversalPaise(commission, refunds, booking), session)) {
      result.reversed += 1;
    }
  }
  return result;
};

const settleBooking = (bookingId) =>
  withBookingLock(bookingId, (session) => settleInSession(bookingId, session));

// Used inside existing request handlers: a referral failure never breaks the job flow.
// Anything missed is retried by the reconciliation sweep.
const settleBookingSafely = async (bookingId) => {
  try {
    const booking = await Booking.findById(bookingId).select('bookingType workers').lean();
    if (!booking || booking.bookingType !== 'labour') return;
    const referred = await Worker.exists({ _id: { $in: booking.workers }, referredBy: { $ne: null } });
    if (referred) await settleBooking(bookingId);
  } catch (err) {
    logger.error({ err, bookingId: String(bookingId) }, 'Referral settlement failed, will retry');
  }
};

// ── Refunds (trusted server-to-server only) ───────────────────────────────
const recordRefund = async ({ bookingId, refundId, refundAmount, fullRefund, workerId }) => {
  if (!mongoose.isValidObjectId(bookingId)) throw new AppError('Invalid booking id.', 400);
  if (typeof refundId !== 'string' || !refundId.trim()) throw new AppError('refundId is required.', 400);
  if (workerId && !mongoose.isValidObjectId(workerId)) throw new AppError('Invalid worker id.', 400);
  const full = fullRefund === true;

  return withBookingLock(bookingId, async (session) => {
    const booking = await Booking.findById(bookingId).session(session).lean();
    if (!booking) throw new AppError('Booking not found.', 404);

    const key = refundId.trim();
    const seen = await ReferralRefund.exists({ booking: booking._id, refundKey: key }).session(session);
    if (!seen) {
      let ofPaise = toPaise(booking.total);
      if (workerId && booking.isAutobook) {
        const entry = (booking.workerStatuses || []).find((e) => String(e.worker) === String(workerId));
        if (!entry) throw new AppError('Worker is not on this booking.', 400);
        ofPaise = toPaise(entry.total || entry.subtotal);
      }
      const amountPaise = full ? ofPaise : toPaise(refundAmount);
      if (!full && (amountPaise <= 0 || amountPaise > ofPaise)) {
        throw new AppError('Invalid refund amount.', 400);
      }
      await ReferralRefund.create(
        [{ booking: booking._id, refundKey: key, worker: workerId || null, full, amountPaise, ofPaise }],
        { session }
      );
    }
    return settleInSession(bookingId, session);
  });
};

// ── Reconciliation ────────────────────────────────────────────────────────
// Catches payments/refunds written straight to the shared database, failed
// transactions and released suspensions.
const reconcile = async ({ sinceMs } = {}) => {
  const hours = Number(process.env.REFERRAL_RECONCILE_HOURS) || 72;
  const since = new Date(Date.now() - (sinceMs ?? hours * 3600 * 1000));

  const cursor = Booking.find({
    bookingType: 'labour',
    updatedAt: { $gte: since },
    $or: [
      { status: 'completed' },
      { isAutobook: true, 'workerStatuses.status': 'completed' },
      { paymentStatus: 'refunded' },
    ],
  }).select('_id').lean().cursor();

  for await (const booking of cursor) await settleBookingSafely(booking._id);

  const activeIds = await Worker.find({
    _id: { $in: await ReferralCommission.distinct('referrer', { walletPosted: false }) },
    status: { $ne: 'suspended' },
  }).distinct('_id');
  const heldBookings = await ReferralCommission.distinct('booking', {
    walletPosted: false,
    referrer: { $in: activeIds },
  });
  for (const bookingId of heldBookings) {
    await settleBooking(bookingId).catch((err) => logger.error({ err }, 'Held referral release failed'));
  }
};

let sweeper = null;
const startReferralReconciler = () => {
  if (sweeper) return;
  const every = Number(process.env.REFERRAL_RECONCILE_INTERVAL_MS) || 60000;
  let running = false;
  sweeper = setInterval(async () => {
    if (running || mongoose.connection.readyState !== 1) return;
    running = true;
    try {
      await reconcile();
    } catch (err) {
      logger.error({ err }, 'Referral reconciliation failed');
    } finally {
      running = false;
    }
  }, every);
  sweeper.unref();
};

// ── Dashboard queries ─────────────────────────────────────────────────────
const getSummary = async (workerId) => {
  const id = new mongoose.Types.ObjectId(String(workerId));
  const [me, referredIds, totals] = await Promise.all([
    Worker.findById(id).select('labourId referralBalancePaise').lean(),
    Worker.find({ referredBy: id }).distinct('_id'),
    ReferralCommission.aggregate([
      { $match: { referrer: id } },
      {
        $group: {
          _id: '$walletPosted',
          net: { $sum: { $subtract: ['$commissionPaise', '$reversedPaise'] } },
        },
      },
    ]),
  ]);
  if (!me) throw new AppError('Worker not found.', 404);

  const [manual, auto] = await Promise.all([
    Booking.distinct('workers', {
      workers: { $in: referredIds },
      bookingType: 'labour',
      isAutobook: { $ne: true },
      status: 'completed',
    }),
    Booking.aggregate([
      { $match: { bookingType: 'labour', isAutobook: true, 'workerStatuses.worker': { $in: referredIds } } },
      { $unwind: '$workerStatuses' },
      { $match: { 'workerStatuses.status': 'completed', 'workerStatuses.worker': { $in: referredIds } } },
      { $group: { _id: '$workerStatuses.worker' } },
    ]),
  ]);
  const referred = new Set(referredIds.map(String));
  const completed = new Set(
    [...manual, ...auto.map((a) => a._id)].map(String).filter((w) => referred.has(w))
  );

  return {
    referralCode: (me.labourId || '').toUpperCase(),
    totalReferred: referredIds.length,
    completedWorkers: completed.size,
    totalEarningsPaise: totals.find((t) => t._id === true)?.net || 0,
    availableBalancePaise: me.referralBalancePaise || 0,
    heldPaise: totals.find((t) => t._id === false)?.net || 0,
  };
};

const pageArgs = (query) => {
  const page  = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 20));
  return { page, limit, skip: (page - 1) * limit };
};

const getTransactions = async (workerId, query = {}) => {
  const { page, limit, skip } = pageArgs(query);
  const filter = { worker: workerId, bucket: 'referral' };
  const [rows, total] = await Promise.all([
    WalletTransaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    WalletTransaction.countDocuments(filter),
  ]);
  return {
    transactions: rows.map((t) => ({
      id: t._id,
      jobId: t.referenceId,
      direction: t.direction,
      amountPaise: t.amountPaise,
      status: t.status,
      date: t.createdAt,
      description: t.description,
      referredName: t.metadata?.referredName || '',
      referredLabourId: (t.metadata?.referredLabourId || '').toUpperCase(),
    })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  };
};

const getCommissions = async (workerId, query = {}) => {
  const { page, limit, skip } = pageArgs(query);
  const filter = { referrer: workerId };
  const [rows, total] = await Promise.all([
    ReferralCommission.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    ReferralCommission.countDocuments(filter),
  ]);
  return {
    commissions: rows.map((c) => ({
      id: c._id,
      jobId: String(c.booking),
      referredName: c.referredName,
      referredLabourId: (c.referredLabourId || '').toUpperCase(),
      eligibleEarningsPaise: c.eligibleEarningsPaise,
      commissionPaise: c.commissionPaise,
      reversedPaise: c.reversedPaise,
      status: c.status,
      date: c.createdAt,
    })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  };
};

module.exports = {
  resolveReferrer,
  settleBooking,
  settleBookingSafely,
  recordRefund,
  reconcile,
  startReferralReconciler,
  getSummary,
  getTransactions,
  getCommissions,
};
