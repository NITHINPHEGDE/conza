'use strict';

const mongoose = require('mongoose');

// Written first in every referral transaction, so all work on one job is serialised.
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  v:   { type: Number, default: 0 },
});

module.exports = mongoose.model('ReferralLock', schema);
