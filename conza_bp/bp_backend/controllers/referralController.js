const asyncHandler    = require('../utils/asyncHandler');
const referralService = require('../services/referralService');
const workerService   = require('../services/workerService');

const getSummary = asyncHandler(async (req, res) => {
  await workerService.getWorkerProfile(req.worker._id); // back-fills labourId for old accounts
  const summary = await referralService.getSummary(req.worker._id);
  res.status(200).json({ success: true, summary });
});

const getTransactions = asyncHandler(async (req, res) => {
  const data = await referralService.getTransactions(req.worker._id, req.query);
  res.status(200).json({ success: true, ...data });
});

const getCommissions = asyncHandler(async (req, res) => {
  const data = await referralService.getCommissions(req.worker._id, req.query);
  res.status(200).json({ success: true, ...data });
});

module.exports = { getSummary, getTransactions, getCommissions };
