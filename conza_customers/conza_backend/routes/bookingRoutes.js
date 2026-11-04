const express = require('express');
const router  = express.Router();
const { createBooking, createBulkBookings, createAutobookBooking, getMyBookings, getBookingById, cancelBooking, confirmCompletion, reportIssue, submitReview, getLabourBillPreview, updateBookingNotes, getBookingPayment, payBooking } = require('../controllers/bookingController');
const { protect, checkSuspended } = require('../middleware/authMiddleware');

router.post('/',       protect, checkSuspended, createBooking);
router.post('/bulk',   protect, checkSuspended, createBulkBookings);
router.post('/autobook', protect, checkSuspended, createAutobookBooking);
router.post('/labour/bill-preview', protect, getLabourBillPreview);
router.get('/my',      protect, getMyBookings);
router.get('/:id',     protect, getBookingById);
router.get('/:id/payment', protect, getBookingPayment);
router.post('/:id/pay', protect, checkSuspended, payBooking);
router.patch('/:id/cancel', protect, checkSuspended, cancelBooking);
router.patch('/:id/confirm-completion', protect, checkSuspended, confirmCompletion);
router.patch('/:id/report-issue', protect, checkSuspended, reportIssue);
router.patch('/:id/review', protect, checkSuspended, submitReview);
router.patch('/:id/notes', protect, checkSuspended, updateBookingNotes);

module.exports = router;