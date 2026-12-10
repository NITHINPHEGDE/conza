const express = require('express');
const router  = express.Router();
const {
  signup,
  login,
  refreshToken,
  getMe,
  updateLocation,
  updateProfile,
  reverseGeocode,
  searchPlaces,
  getSavedAddresses,
  addSavedAddress,
  updateSavedAddress,
  deleteSavedAddress,
} = require('../controllers/authController');
const { protect, checkSuspended } = require('../middleware/authMiddleware');
const { publicReadLimiter } = require('../middleware/rateLimiter');

router.post('/signup',          signup);
router.post('/login',           login);
router.post('/refresh',         refreshToken);
router.get('/me',               protect, getMe);
router.get('/reverse-geocode',  publicReadLimiter, reverseGeocode);
router.get('/search-places',    publicReadLimiter, searchPlaces);
router.put('/update-location',  protect, checkSuspended, updateLocation);
router.put('/update-profile',   protect, checkSuspended, updateProfile);

// ── Saved Addresses ──────────────────────────────────────────────────────────
router.get   ('/addresses',              protect, getSavedAddresses);
router.post  ('/addresses',              protect, checkSuspended, addSavedAddress);
router.put   ('/addresses/:addressId',   protect, checkSuspended, updateSavedAddress);
router.delete('/addresses/:addressId',   protect, checkSuspended, deleteSavedAddress);

module.exports = router;
