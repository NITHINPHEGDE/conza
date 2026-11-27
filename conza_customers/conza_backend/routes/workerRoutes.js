const express = require('express');
const router  = express.Router();
const { getNearbyWorkers, getCategories, searchWorkers } = require('../controllers/workerController');
const { publicReadLimiter } = require('../middleware/rateLimiter');

router.get('/nearby',     publicReadLimiter, getNearbyWorkers);
router.get('/categories', publicReadLimiter, getCategories);
router.get('/search',     publicReadLimiter, searchWorkers);

module.exports = router;
