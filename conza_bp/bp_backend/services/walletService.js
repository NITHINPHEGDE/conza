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

module.exports = { debitWallet, creditWallet, refundWallet };
