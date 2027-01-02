'use strict';

const test   = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'referral-test-secret-0123456789';
process.env.MONGO_URI = 'mongodb://unused';
process.env.REFERRAL_INTERNAL_SECRET = 'internal-test-secret';
process.env.CUSTOMER_BACKEND_INTERNAL_URL = 'http://127.0.0.1:9';
process.env.LOG_LEVEL = 'silent';

// In-memory stand-in so the tests need no Redis server
const redisPath = require.resolve('../config/redis');
const fakeRedis = {
  get: async () => null, set: async () => 'OK', del: async () => 0, zrem: async () => 0,
  scan: async () => ['0', []], eval: async () => 0, keys: async () => [],
};
require.cache[redisPath] = {
  id: redisPath, filename: redisPath, loaded: true,
  exports: { getRedis: () => fakeRedis, getSubscriber: () => fakeRedis },
};

const express  = require('express');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

const Worker             = require('../models/Worker');
const Booking            = require('../models/Booking');
const Counter            = require('../models/Counter');
const ServiceCategory    = require('../models/ServiceCategory');
const WalletTransaction  = require('../models/WalletTransaction');
const ReferralCommission = require('../models/ReferralCommission');
const ReferralRefund     = require('../models/ReferralRefund');
const ReferralLock       = require('../models/ReferralLock');
const svc                = require('../services/referralService');
const { toPaise, referralCommissionPaise } = require('../utils/money');

const MODELS = [Worker, Booking, Counter, ServiceCategory, WalletTransaction, ReferralCommission, ReferralRefund, ReferralLock];
let replSet, server, base, seq = 0;

test.before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri('referral_test'));
  const app = express();
  app.use(express.json());
  app.use('/api/workers', require('../routes/authRoutes'));
  app.use('/api/bookings', require('../routes/bookingRoutes'));
  app.use('/api/wallet', require('../routes/walletRoutes'));
  app.use('/api/referrals', require('../routes/referralRoutes'));
  app.use('/api/internal', require('../routes/internalRoutes'));
  app.use(require('../middleware/errorHandler'));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});

test.beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  await Promise.all(MODELS.map(async (m) => { await m.createCollection(); await m.syncIndexes(); }));
  // 0% platform commission: eligible earnings equal the job value
  await ServiceCategory.create({ name: 'Plumber', image: 'x', commission: 0 });
});

test.after(async () => {
  server.close();
  await mongoose.disconnect();
  await replSet.stop();
});

const http = async (method, path, { body, token, headers = {} } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

const signupBody = (extra = {}) => {
  seq += 1;
  return {
    fullName: `Worker ${seq}`, username: `worker${seq}`, password: 'secret123',
    phone: `9${String(100000000 + seq)}`, categories: ['Plumber'], locationText: 'Blr',
    govtDocumentImage: 'https://example.com/doc.png', ...extra,
  };
};

const makeWorkers = async (count, extra = {}) => {
  const docs = Array.from({ length: count }, () => {
    seq += 1;
    return {
      labourId: `cbl${9000 + seq}`, fullName: `W${seq}`, username: `u${seq}`, password: 'hashedxx',
      phone: `8${String(100000000 + seq)}`, categories: [{ name: 'Plumber' }], status: 'active', ...extra,
    };
  });
  return Worker.insertMany(docs);
};

const userId = new mongoose.Types.ObjectId();
const job = (workerId, rupees = 100, extra = {}) => ({
  user: userId, bookingType: 'labour', category: 'Plumber', workers: [workerId],
  city: 'Blr', pincode: '560001', subtotal: rupees, total: rupees,
  status: 'completed', paymentStatus: 'paid', isImmediate: false, ...extra,
});

const inBatches = async (items, fn) => {
  for (let i = 0; i < items.length; i += 5) await Promise.all(items.slice(i, i + 5).map(fn));
};

const balance = async (id) => (await Worker.findById(id).lean()).referralBalancePaise;

const setup = async (rupees = 100, extra = {}) => {
  const [a] = await makeWorkers(1);
  const [b] = await makeWorkers(1, { referredBy: a._id });
  const booking = await Booking.create(job(b._id, rupees, extra));
  return { a, b, booking };
};

test('money: integer paise and half-up rounding', () => {
  assert.equal(toPaise(100), 10000);
  assert.equal(toPaise(1.005), 101);
  for (const [rupees, paise] of [[100, 50], [500, 250], [1000, 500], [2000, 1000], [1, 1], [0.99, 0], [123.45, 62]]) {
    assert.equal(referralCommissionPaise(toPaise(rupees)), paise, `₹${rupees}`);
  }
});

for (const [name, jobs, expected] of [['Test 1: 100 workers x 1 job', 1, 5000], ['Test 2: 100 workers x 10 jobs', 10, 50000]]) {
  test(name, async () => {
    const [a] = await makeWorkers(1);
    const referred = await makeWorkers(100, { referredBy: a._id });
    const bookings = await Booking.insertMany(
      referred.flatMap((w) => Array.from({ length: jobs }, () => job(w._id)))
    );
    await inBatches(bookings, (b) => svc.settleBooking(b._id));

    assert.equal(await balance(a._id), expected);
    assert.equal(await ReferralCommission.countDocuments(), 100 * jobs);
    const summary = await svc.getSummary(a._id);
    assert.equal(summary.totalEarningsPaise, expected);
    assert.equal(summary.totalReferred, 100);
    assert.equal(summary.completedWorkers, 100);
  });
}

test('Test 3: concurrent and repeated confirmations credit once', async () => {
  const { a, booking } = await setup();
  await Promise.all(Array.from({ length: 15 }, () => svc.settleBooking(booking._id)));
  await svc.settleBooking(booking._id);
  assert.equal(await balance(a._id), 50);
  assert.equal(await ReferralCommission.countDocuments(), 1);
  assert.equal(await WalletTransaction.countDocuments({ bucket: 'referral' }), 1);
});

test('Test 4: failed, pending, cancelled and unreferred jobs earn nothing', async () => {
  const { a, b, booking } = await setup(100, { paymentStatus: 'failed' });
  const others = await Booking.insertMany([
    job(b._id, 100, { paymentStatus: 'unpaid' }),
    job(b._id, 100, { status: 'cancelled' }),
    job(b._id, 100, { status: 'in_progress' }),
    job(b._id, 100, { status: 'awaiting_customer_confirmation' }),
    job(a._id, 100),
  ]);
  for (const x of [booking, ...others]) await svc.settleBooking(x._id);
  assert.equal(await balance(a._id), 0);
  assert.equal(await ReferralCommission.countDocuments(), 0);
});

test('Test 5: full refund reverses once through a separate ledger row', async () => {
  const { a, booking } = await setup(1000);
  await svc.settleBooking(booking._id);
  const refund = { bookingId: String(booking._id), refundId: 'r1', fullRefund: true };
  await Promise.all([svc.recordRefund(refund), svc.recordRefund(refund), svc.recordRefund(refund)]);

  assert.equal(await balance(a._id), 0);
  const rows = await WalletTransaction.find({ bucket: 'referral' }).sort({ createdAt: 1 }).lean();
  assert.deepEqual(rows.map((r) => [r.direction, r.amountPaise]), [['in', 500], ['out', 500]]);
  assert.equal((await ReferralCommission.findOne()).status, 'reversed');
});

test('partial refunds are proportional and reach exactly 100%', async () => {
  const { a, booking } = await setup(100);
  await svc.settleBooking(booking._id);
  const part = (refundId, refundAmount) => svc.recordRefund({ bookingId: String(booking._id), refundId, refundAmount });
  await part('p1', 33.33);
  assert.equal(await balance(a._id), 33);
  await Promise.all([part('p2', 33.33), part('p3', 33.34)]);
  assert.equal(await balance(a._id), 0);
  await assert.rejects(part('p4', 500), /Invalid refund amount/);
});

test('refund reported before the credit still nets out', async () => {
  const { a, booking } = await setup(100, { status: 'in_progress' });
  await svc.recordRefund({ bookingId: String(booking._id), refundId: 'early', refundAmount: 50 });
  await Booking.updateOne({ _id: booking._id }, { status: 'completed' });
  await svc.settleBooking(booking._id);
  assert.equal(await balance(a._id), 25);
});

test('platform commission is removed before the referral rate; decimals work', async () => {
  await ServiceCategory.updateOne({ name: 'Plumber' }, { commission: 15 });
  const { a, booking } = await setup(1000.5);
  await svc.settleBooking(booking._id);
  const c = await ReferralCommission.findOne().lean();
  assert.equal(c.eligibleEarningsPaise, 85042);
  assert.equal(await balance(a._id), 425);
});

test('autobook and multi-worker jobs pay only on each referred share', async () => {
  const [a] = await makeWorkers(1);
  const [b] = await makeWorkers(1, { referredBy: a._id });
  const [c] = await makeWorkers(1);
  const auto = await Booking.create(job(b._id, 300, {
    isAutobook: true, status: 'accepted', paymentStatus: 'unpaid', workers: [b._id, c._id],
    workerStatuses: [
      { worker: b._id, status: 'completed', subtotal: 100, cashCollected: true },
      { worker: c._id, status: 'completed', subtotal: 200, cashCollected: true },
    ],
  }));
  const manual = await Booking.create(job(b._id, 400, {
    workers: [b._id, c._id],
    workerSnapshot: [{ _id: b._id, pricePerDay: 100 }, { _id: c._id, pricePerDay: 300 }],
  }));
  await svc.settleBooking(auto._id);
  await svc.settleBooking(manual._id);
  assert.equal(await balance(a._id), 100);
});

test('suspended referrer is held, then released by reconciliation', async () => {
  const { a, booking } = await setup(100);
  await Worker.updateOne({ _id: a._id }, { status: 'suspended' });
  await svc.settleBooking(booking._id);
  assert.equal(await balance(a._id), 0);
  assert.equal((await svc.getSummary(a._id)).heldPaise, 50);
  await Worker.updateOne({ _id: a._id }, { status: 'active' });
  await svc.reconcile();
  await svc.reconcile();
  assert.equal(await balance(a._id), 50);
});

test('deleted referrer is ignored', async () => {
  const { a, booking } = await setup();
  await Worker.deleteOne({ _id: a._id });
  await svc.settleBooking(booking._id);
  assert.equal(await ReferralCommission.countDocuments(), 0);
});

test('a failed ledger write rolls the whole credit back', async (t) => {
  const { a, booking } = await setup();
  const mock = t.mock.method(WalletTransaction, 'create', async () => { throw new Error('disk full'); });
  await assert.rejects(svc.settleBooking(booking._id), /disk full/);
  assert.equal(await balance(a._id), 0);
  assert.equal(await ReferralCommission.countDocuments(), 0);
  mock.mock.restore();
  await svc.reconcile();
  assert.equal(await balance(a._id), 50);
});

test('signup: code validation, self-referral, duplicates, immutability', async () => {
  const first = await http('POST', '/workers/signup', { body: signupBody() });
  assert.equal(first.status, 201);
  const code = first.body.worker.labourId;

  assert.equal((await http('POST', '/workers/signup', { body: signupBody({ referralCode: 'cbl0000' }) })).status, 400);
  assert.equal((await http('POST', '/workers/signup', { body: signupBody({ referralCode: [code] }) })).status, 400);
  const self = await http('POST', '/workers/signup', {
    body: signupBody({ referralCode: code, phone: first.body.worker.phone }),
  });
  assert.equal(self.status, 400);

  const body = signupBody({ referralCode: code.toUpperCase() });
  const both = await Promise.all([1, 2].map(() => http('POST', '/workers/signup', { body })));
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 400]);
  assert.equal(await Worker.countDocuments({ referredBy: first.body.worker._id }), 1);

  const child = await Worker.findOne({ username: body.username });
  await Worker.updateOne({ _id: child._id }, { referredBy: new mongoose.Types.ObjectId() });
  child.referredBy = null;
  await child.save();
  assert.equal(String((await Worker.findById(child._id)).referredBy), first.body.worker._id);
});

test('lifecycle: signup, job flow, cash collected, dashboard, webhook, refund', async () => {
  const a = (await http('POST', '/workers/signup', { body: signupBody() })).body;
  const b = (await http('POST', '/workers/signup', {
    body: signupBody({ referralCode: a.worker.labourId }),
  })).body;

  const booking = await Booking.create(job(b.worker._id, 500, { status: 'pending', paymentStatus: 'unpaid' }));
  const step = async (status, extra = {}) => {
    const res = await http('PATCH', `/bookings/${booking._id}/status`, { token: b.token, body: { status, ...extra } });
    assert.equal(res.status, 200, res.body.message);
  };
  await step('accepted');
  await step('arrived', { latitude: 0, longitude: 0 });
  await step('in_progress');
  await step('completed');
  assert.equal(await balance(a.worker._id), 0, 'no credit before payment');

  const paid = await http('PATCH', `/bookings/${booking._id}/cash-collected`, { token: b.token });
  assert.equal(paid.status, 200);

  const internal = { headers: { 'x-internal-secret': 'internal-test-secret' } };
  const hook = { bookingId: String(booking._id) };
  assert.equal((await http('POST', '/internal/referrals/payment-confirmed', { body: hook })).status, 403);
  await http('POST', '/internal/referrals/payment-confirmed', { body: hook, ...internal });
  await http('POST', '/internal/referrals/payment-confirmed', { body: { ...hook, commission: 999 }, ...internal });

  const summary = (await http('GET', '/referrals/summary', { token: a.token })).body.summary;
  assert.equal(summary.availableBalancePaise, 250);
  assert.equal(summary.referralCode, a.worker.labourId.toUpperCase());
  const history = (await http('GET', '/referrals/transactions', { token: a.token })).body.transactions;
  assert.equal(history.length, 1);
  assert.equal(history[0].jobId, String(booking._id));
  const regular = (await http('GET', '/wallet/transactions', { token: a.token })).body.transactions;
  assert.equal(regular.length, 0);
  assert.equal((await Worker.findById(a.worker._id)).walletBalance, 0);

  await http('POST', '/internal/referrals/refund', { body: { ...hook, refundId: 'rf1', fullRefund: true }, ...internal });
  assert.equal(await balance(a.worker._id), 0);
});
