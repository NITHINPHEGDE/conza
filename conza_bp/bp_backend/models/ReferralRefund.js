'use strict';

const mongoose = require('mongoose');

// Refunds reported by the customer backend. worker = null means the whole booking.
const schema = new mongoose.Schema(
  {
    booking:     { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true },
    refundKey:   { type: String, required: true },
    worker:      { type: mongoose.Schema.Types.ObjectId, ref: 'Worker', default: null },
    full:        { type: Boolean, default: false },
    amountPaise: { type: Number, default: 0, min: 0 },
    ofPaise:     { type: Number, default: 0, min: 0 }, // customer amount the refund is part of
  },
  { timestamps: true }
);

schema.index({ booking: 1, refundKey: 1 }, { unique: true });

module.exports = mongoose.model('ReferralRefund', schema);
