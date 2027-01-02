'use strict';

const mongoose = require('mongoose');

// One document per (job, referred labour). The unique index is the final duplicate guard.
const integer = { validator: Number.isInteger, message: '{PATH} must be integer paise' };
const paise = { type: Number, required: true, min: 0, validate: integer };

const schema = new mongoose.Schema(
  {
    booking:               { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, immutable: true },
    referrer:              { type: mongoose.Schema.Types.ObjectId, ref: 'Worker', required: true, immutable: true },
    referredWorker:        { type: mongoose.Schema.Types.ObjectId, ref: 'Worker', required: true, immutable: true },
    referredName:          { type: String, default: '' },
    referredLabourId:      { type: String, default: '' },
    labourAmountPaise:     { ...paise, immutable: true }, // labour's bill before platform commission
    eligibleEarningsPaise: { ...paise, immutable: true }, // what the labour earns
    commissionPaise:       { ...paise, immutable: true },
    reversedPaise:         { ...paise, default: 0 },
    walletPosted:          { type: Boolean, default: true }, // false while referrer is suspended
    status: {
      type: String,
      enum: ['credited', 'held', 'partially_reversed', 'reversed'],
      required: true,
    },
  },
  { timestamps: true }
);

schema.index({ booking: 1, referredWorker: 1 }, { unique: true });
schema.index({ referrer: 1, createdAt: -1 });
schema.index({ walletPosted: 1, referrer: 1 });

module.exports = mongoose.model('ReferralCommission', schema);
