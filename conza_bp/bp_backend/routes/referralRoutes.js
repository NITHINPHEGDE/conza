const router = require('express').Router();
const { protect, requireActive } = require('../middleware/auth');
const { getSummary, getTransactions, getCommissions } = require('../controllers/referralController');

router.use(protect, requireActive);

router.get('/summary',      getSummary);
router.get('/transactions', getTransactions);
router.get('/commissions',  getCommissions);

module.exports = router;
