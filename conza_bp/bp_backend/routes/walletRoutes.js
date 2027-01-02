const express           = require('express');
const router            = express.Router();
const { protect }       = require('../middleware/auth');
const Worker            = require('../models/Worker');
const WalletTransaction = require('../models/WalletTransaction');

// GET /api/wallet/balance — returns current worker wallet balance
router.get('/balance', protect, async (req, res) => {
  try {
    const worker = await Worker.findById(req.worker._id).select('walletBalance').lean();
    if (!worker) return res.status(404).json({ success: false, message: 'Worker not found' });
    res.json({ success: true, balance: worker.walletBalance ?? 0 });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/wallet/transactions — returns transaction ledger history
router.get('/transactions', protect, async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip  = (page - 1) * limit;

    // Referral entries have their own history at /api/referrals/transactions
    const filter = { worker: req.worker._id, bucket: { $ne: 'referral' } };

    const [transactions, total] = await Promise.all([
      WalletTransaction.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .select('-__v')
        .lean(),
      WalletTransaction.countDocuments(filter),
    ]);

    res.json({
      success: true,
      transactions,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
