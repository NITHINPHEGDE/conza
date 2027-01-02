// conza_bp/bp_backend/models/WalletTransaction.js
//
// Immutable wallet ledger for the labour/worker database.

'use strict';

const mongoose = require('mongoose');

const walletTransactionSchema = new mongoose.Schema(
  {
    worker: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'Worker',
      required: true,
      index:    true,
    },

    type: {
      type:     String,
      enum:     ['debit', 'credit', 'refund', 'adjustment'],
      required: true,
    },

    direction: {
      type:     String,
      enum:     ['in', 'out'],
      required: true,
    },

    amount: {
      type:     Number,
      required: true,
      min:      0,
    },

    balanceBefore: { type: Number, required: true },
    balanceAfter:  { type: Number, required: true },

    referenceType: {
      type: String,
      enum: ['Booking', 'Admin', 'System', 'Referral', null],
      default: null,
    },
    referenceId: { type: String, default: null },

    description: { type: String, default: '' },

    // Which balance the entry belongs to. Referral entries also carry exact paise.
    bucket:             { type: String, enum: ['earnings', 'referral'], default: 'earnings' },
    amountPaise:        { type: Number },
    balanceBeforePaise: { type: Number },
    balanceAfterPaise:  { type: Number },

    status: {
      type:    String,
      enum:    ['completed', 'failed', 'reversed'],
      default: 'completed',
    },

    // Indexed below (unique). A second field-level index would block the unique one.
    idempotencyKey: {
      type:   String,
    },

    metadata: {
      type:    mongoose.Schema.Types.Mixed,
      default: {},
    },

    createdAt: {
      type:      Date,
      default:   Date.now,
      immutable: true,
    },
  },
  {
    timestamps: false,
    strict: true,
  }
);

walletTransactionSchema.index({ worker: 1, createdAt: -1 });
walletTransactionSchema.index({ worker: 1, bucket: 1, createdAt: -1 });
walletTransactionSchema.index({ referenceType: 1, referenceId: 1 });
walletTransactionSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });

walletTransactionSchema.pre('findOneAndUpdate', function () {
  throw new Error('WalletTransaction records are immutable. Create a new record instead.');
});
walletTransactionSchema.pre('updateOne', function () {
  throw new Error('WalletTransaction records are immutable. Create a new record instead.');
});
walletTransactionSchema.pre('updateMany', function () {
  throw new Error('WalletTransaction records are immutable. Create a new record instead.');
});

module.exports = mongoose.model('WalletTransaction', walletTransactionSchema);
