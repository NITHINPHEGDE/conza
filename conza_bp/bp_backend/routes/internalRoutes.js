// Server-to-server endpoints for the customer backend. Never call these from an app.
const crypto          = require('crypto');
const mongoose        = require('mongoose');
const router          = require('express').Router();
const asyncHandler    = require('../utils/asyncHandler');
const AppError        = require('../utils/AppError');
const referralService = require('../services/referralService');

const digest = (v) => crypto.createHash('sha256').update(String(v)).digest();

const requireInternalSecret = (req, res, next) => {
  const secret = process.env.REFERRAL_INTERNAL_SECRET || process.env.INTERNAL_SOCKET_SECRET;
  const given = req.get('x-internal-secret');
  if (!secret || !given || !crypto.timingSafeEqual(digest(given), digest(secret))) {
    return next(new AppError('Forbidden.', 403));
  }
  next();
};

// Call after writing a confirmed payment to the booking. Amounts are read from the database.
router.post('/referrals/payment-confirmed', requireInternalSecret, asyncHandler(async (req, res) => {
  const { bookingId } = req.body;
  if (!mongoose.isValidObjectId(bookingId)) throw new AppError('Invalid booking id.', 400);
  const result = await referralService.settleBooking(bookingId);
  res.json({ success: true, result });
}));

router.post('/referrals/refund', requireInternalSecret, asyncHandler(async (req, res) => {
  const result = await referralService.recordRefund(req.body);
  res.json({ success: true, result });
}));

module.exports = router;
