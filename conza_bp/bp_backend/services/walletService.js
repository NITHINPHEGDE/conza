// conza_bp/bp_backend/services/walletService.js
//
// Centralised, atomic wallet mutation service for workers.

'use strict';

const Worker            = require('../models/Worker');
const WalletTransaction = require('../models/WalletTransaction');

const debitWallet = async ({
  workerId,
  amount,
  referenceType,
  referenceId,
  description = '',
  idempotencyKey = null,
  metadata = {},
  session,
}) => {
  if (!session) throw new Error('walletService.debitWallet requires a MongoDB session');
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Debit amount must be a positive number');

  if (idempotencyKey) {
    const existing = await WalletTransaction.findOne({ idempotencyKey }).session(session).lean();
    if (existing) {
      return { ledger: existing, balanceAfter: existing.balanceAfter, idempotentReplay: true };
    }
  }

  const updatedWorker = await Worker.findOneAndUpdate(
    {
      _id:           workerId,
      walletBalance: { $gte: amount },
    },
    { $inc: { walletBalance: -amount } },
    { session, new: true }
  ).select('walletBalance').lean();

  if (!updatedWorker) {
    const exists = await Worker.exists({ _id: workerId }).session(session);
    if (!exists) throw new Error('Worker not found');
    throw new Error('Insufficient wallet balance');
  }

  const balanceAfter  = updatedWorker.walletBalance;
  const balanceBefore = balanceAfter + amount;

  const [ledger] = await WalletTransaction.create(
    [
      {
        worker:         workerId,
        type:           'debit',
        direction:      'out',
        amount,
        balanceBefore,
        balanceAfter,
        referenceType:  referenceType || null,
        referenceId:    referenceId ? String(referenceId) : null,
        description,
        status:         'completed',
        idempotencyKey: idempotencyKey || undefined,
        metadata,
      },
    ],
    { session }
  );

  return { ledger, balanceAfter };
};

const creditWallet = async ({
  workerId,
  amount,
  referenceType,
  referenceId,
  description = '',
  idempotencyKey = null,
  metadata = {},
  session,
}) => {
  if (!session) throw new Error('walletService.creditWallet requires a MongoDB session');
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Credit amount must be a positive number');

  if (idempotencyKey) {
    const existing = await WalletTransaction.findOne({ idempotencyKey }).session(session).lean();
    if (existing) {
      return { ledger: existing, balanceAfter: existing.balanceAfter, idempotentReplay: true };
    }
  }

  const updatedWorker = await Worker.findOneAndUpdate(
    { _id: workerId },
    { $inc: { walletBalance: amount } },
    { session, new: true }
  ).select('walletBalance').lean();

  if (!updatedWorker) throw new Error('Worker not found');

  const balanceAfter  = updatedWorker.walletBalance;
  const balanceBefore = balanceAfter - amount;

  const [ledger] = await WalletTransaction.create(
    [
      {
        worker:         workerId,
        type:           'credit',
        direction:      'in',
        amount,
        balanceBefore,
        balanceAfter,
        referenceType:  referenceType || null,
        referenceId:    referenceId ? String(referenceId) : null,
        description,
        status:         'completed',
        idempotencyKey: idempotencyKey || undefined,
        metadata,
      },
    ],
    { session }
  );

  return { ledger, balanceAfter };
};

const refundWallet = async ({
  workerId,
  amount,
  originalLedgerId,
  referenceType,
  referenceId,
  description = 'Refund',
  idempotencyKey = null,
  session,
}) => {
  if (!session) throw new Error('walletService.refundWallet requires a MongoDB session');

  if (idempotencyKey) {
    const existing = await WalletTransaction.findOne({ idempotencyKey }).session(session).lean();
    if (existing) {
      return { ledger: existing, balanceAfter: existing.balanceAfter, idempotentReplay: true };
    }
  }

  const updatedWorker = await Worker.findOneAndUpdate(
    { _id: workerId },
    { $inc: { walletBalance: amount } },
    { session, new: true }
  ).select('walletBalance').lean();

  if (!updatedWorker) throw new Error('Worker not found');

  const balanceAfter  = updatedWorker.walletBalance;
  const balanceBefore = balanceAfter - amount;

  const [ledger] = await WalletTransaction.create(
    [
      {
        worker:         workerId,
        type:           'refund',
        direction:      'in',
        amount,
        balanceBefore,
        balanceAfter,
        referenceType:  referenceType || null,
        referenceId:    referenceId ? String(referenceId) : null,
        description,
        status:         'completed',
        idempotencyKey: idempotencyKey || undefined,
        metadata:       { originalLedgerId: originalLedgerId ? String(originalLedgerId) : null },
      },
    ],
    { session }
  );

  return { ledger, balanceAfter };
};

// Referral wallet movement and its ledger row, in the caller's transaction.
const applyReferralEntry = async ({
  workerId, type, amountPaise, referenceId, description, idempotencyKey, metadata, session,
}) => {
  if (!session) throw new Error('walletService.applyReferralEntry requires a MongoDB session');
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) throw new Error('Amount must be positive integer paise');
  if (!['credit', 'debit'].includes(type)) throw new Error('Invalid referral entry type');
  if (!idempotencyKey) throw new Error('idempotencyKey is required');

  const existing = await WalletTransaction.findOne({ idempotencyKey }).session(session).lean();
  if (existing) return { ledger: existing, idempotentReplay: true };

  const delta = type === 'credit' ? amountPaise : -amountPaise;
  const worker = await Worker.findOneAndUpdate(
    { _id: workerId, ...(delta < 0 && { referralBalancePaise: { $gte: amountPaise } }) },
    { $inc: { referralBalancePaise: delta } },
    { session, new: true }
  ).select('referralBalancePaise').lean();

  // A referrer deleted by admin has no wallet left to reverse from.
  if (!worker) {
    if (delta < 0 && !(await Worker.exists({ _id: workerId }).session(session))) return { ledger: null };
    throw new Error(delta < 0 ? 'Insufficient referral balance' : 'Worker not found');
  }

  const after = worker.referralBalancePaise;
  const before = after - delta;

  const [ledger] = await WalletTransaction.create(
    [{
      worker: workerId,
      bucket: 'referral',
      type,
      direction: type === 'credit' ? 'in' : 'out',
      amount: amountPaise / 100,
      amountPaise,
      balanceBefore: before / 100,
      balanceAfter: after / 100,
      balanceBeforePaise: before,
      balanceAfterPaise: after,
      referenceType: 'Referral',
      referenceId: String(referenceId),
      description,
      status: 'completed',
      idempotencyKey,
      metadata,
    }],
    { session }
  );
  return { ledger };
};

module.exports = { debitWallet, creditWallet, refundWallet, applyReferralEntry };
