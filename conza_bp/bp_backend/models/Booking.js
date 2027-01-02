const mongoose = require('mongoose');

const bookingSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

    bookingType: {
      type: String, required: true, enum: ['labour', 'material', 'rental'],
    },

    // For labour bookings
    workers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Worker' }],
    workerSnapshot: [mongoose.Schema.Types.Mixed],  // stores name/price at time of booking
    category: { type: String, default: '' },

    // For material / rental bookings
    items: [mongoose.Schema.Types.Mixed],

    // Address
    houseNumber: { type: String, default: '' },
    houseName:   { type: String, default: '' },
    street:      { type: String, default: '' },
    address:     { type: String }, // optional combined field
    area:        { type: String, default: '' },
    city:        { type: String, required: true },
    district:    { type: String, default: '' },
    state:       { type: String, default: '' },
    pincode:     { type: String, required: true },
    latitude:    { type: Number, default: null },
    longitude:   { type: Number, default: null },

    // Financials
    subtotal:    { type: Number, required: true },
    platformFee: { type: Number, default: 0 },
    total:       { type: Number, required: true },
    paymentMethod: {
      type: String, enum: ['cod', 'upi', 'card', 'wallet', 'cash', 'pending'], default: 'cod',
    },

    // ── Payment settlement (labour) ───────────────────────────────────────
    // Set by the labour app when the worker collects cash from the customer.
    // Once cashCollected=true the customer's "Continue to Payment" button is hidden.
    paymentStatus:   { type: String, default: 'unpaid' }, // 'unpaid' | 'cash_collected' | 'paid'
    cashCollected:   { type: Boolean, default: false },
    cashCollectedAt: { type: Date, default: null },

    // Status
    status: {
      type: String,
      enum: ['pending', 'accepted', 'arrived', 'in_progress', 'awaiting_customer_confirmation', 'completed', 'cancelled'],
      default: 'pending',
    },

    scheduledDate:    { type: Date, default: null },
    scheduledEndDate: { type: Date, default: null },
    scheduledDates:   { type: [Date], default: [] },
    totalDays:        { type: Number, default: 1 },
    isImmediate:      { type: Boolean, default: true },
    acceptedAt:    { type: Date, default: null },
    checkInTime:   { type: Date, default: null },
    checkOutTime:  { type: Date, default: null },
    workStartTime: { type: Date, default: null },   // when worker actually starts the job (status → in_progress)
    hoursWorked:   { type: Number, default: null },  // billed hours for immediate/hourly bookings (0 = base fee applied)
    hourlyRate:    { type: Number, default: null },  // combined per-hour rate of assigned workers
    baseFeeApplied: { type: Boolean, default: false }, // true when work ≤ 1 hr and base charge was billed
    workerCancelled: { type: Boolean, default: false },
    notes:         { type: String, default: '' },
    description:   { type: String, default: '' },

    // ── Quick Auto Book ──────────────────────────────────────────────────
    isAutobook:      { type: Boolean, default: false },
    requiredWorkers: { type: Number, default: null },
    workerStatuses: [{
      worker:         { type: mongoose.Schema.Types.ObjectId, ref: 'Worker' },
      status: {
        type: String,
        enum: ['pending', 'accepted', 'expired', 'arrived', 'in_progress', 'awaiting_customer_confirmation', 'completed', 'cancelled'],
        default: 'pending',
      },
      workerSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
      acceptedAt:     { type: Date, default: null },
      checkInTime:    { type: Date, default: null },
      workStartTime:  { type: Date, default: null },
      checkOutTime:   { type: Date, default: null },
      hoursWorked:    { type: Number, default: null },
      hourlyRate:     { type: Number, default: null },
      baseFeeApplied: { type: Boolean, default: false },
      subtotal:       { type: Number, default: 0 },
      total:          { type: Number, default: 0 },
      paymentMethod:  { type: String, default: null },
      // Per-worker settlement fields for autobook
      paymentStatus:   { type: String, default: 'unpaid' },
      cashCollected:   { type: Boolean, default: false },
      cashCollectedAt: { type: Date, default: null },
    }],

    // Issue Reporting
    issueReport: {
      comment: { type: String, default: '' },
      reportedAt: { type: Date, default: null }
    }
  },
  { timestamps: true }
);

// getWorkerRequests: workers array + pending status, sorted by createdAt
bookingSchema.index({ workers: 1, status: 1, createdAt: -1 });

// getWorkerHistory: workers + completed/cancelled, sorted by updatedAt
bookingSchema.index({ workers: 1, status: 1, updatedAt: -1 });

// getBookingById: single lookup by _id (default _id index covers this — no extra needed)
// status-only dashboard queries
bookingSchema.index({ status: 1, createdAt: -1 });

// autobook: find this worker's pending candidate requests fast
bookingSchema.index({ isAutobook: 1, 'workerStatuses.worker': 1, 'workerStatuses.status': 1 });

// referral reconciliation sweep
bookingSchema.index({ bookingType: 1, updatedAt: -1 });

module.exports = mongoose.model('Booking', bookingSchema);
