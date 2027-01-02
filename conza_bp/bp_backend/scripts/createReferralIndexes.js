// Run once before starting the new version: node scripts/createReferralIndexes.js
'use strict';

require('dotenv').config();
const mongoose = require('mongoose');

const MODELS = [
  '../models/Worker',
  '../models/Booking',
  '../models/WalletTransaction',
  '../models/ReferralCommission',
  '../models/ReferralRefund',
  '../models/ReferralLock',
];

const run = async () => {
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false });
  const ledger = require('../models/WalletTransaction');
  await ledger.createCollection();

  // The old non-unique idempotencyKey index has the same name as the unique one.
  const indexes = await ledger.collection.indexes();
  if (indexes.some((i) => i.name === 'idempotencyKey_1' && !i.unique)) {
    await ledger.collection.dropIndex('idempotencyKey_1');
  }

  for (const path of MODELS) {
    const model = require(path);
    await model.createCollection();
    await model.createIndexes();
    console.log(`Indexes ready: ${model.modelName}`);
  }
  await mongoose.disconnect();
};

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
