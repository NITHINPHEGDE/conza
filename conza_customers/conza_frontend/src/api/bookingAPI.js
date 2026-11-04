import api from './axiosInstance';

export const bookingAPI = {
  // ── Labour bookings (unchanged) ─────────────────────────────────────────
  createBooking: async (data) => {
    const res = await api.post('/bookings', data);
    return res.data;
  },

  createBulkBookings: async (data) => {
    const headers = data?.idempotencyKey ? { 'idempotency-key': data.idempotencyKey } : {};
    const res = await api.post('/bookings/bulk', data, { headers });
    return res.data;
  },

  createAutobookBooking: async (data) => {
    const res = await api.post('/bookings/autobook', data);
    return res.data;
  },

  getLabourBillPreview: async (data) => {
    const res = await api.post('/bookings/labour/bill-preview', data);
    return res.data;
  },

  getMyBookings: async () => {
    const res = await api.get('/bookings/my');
    return res.data;
  },

  getBookingById: async (id) => {
    const res = await api.get(`/bookings/${id}`);
    return res.data;
  },

  cancelBooking: async (id) => {
    const res = await api.patch(`/bookings/${id}/cancel`);
    return res.data;
  },

  confirmCompletion: async (id, workerId) => {
    const res = await api.patch(`/bookings/${id}/confirm-completion`, workerId ? { workerId } : {});
    return res.data;
  },

  reportIssue: async (id, comment) => {
    const res = await api.patch(`/bookings/${id}/report-issue`, { comment });
    return res.data;
  },

  submitReview: async (id, { workerId, rating, comment }) => {
    const res = await api.patch(`/bookings/${id}/review`, { workerId, rating, comment });
    return res.data;
  },

  updateBookingNotes: async (id, notes) => {
    const res = await api.patch(`/bookings/${id}/notes`, { notes });
    return res.data;
  },

  // ── Labour payment (after the work is completed) ───────────────────────
  getBookingPayment: async (id) => {
    const res = await api.get(`/bookings/${id}/payment`);
    return res.data;
  },

  payBooking: async (id, paymentMethod) => {
    const res = await api.post(`/bookings/${id}/pay`, { paymentMethod });
    return res.data;
  },

  // ── Seller orders (material / rental) ──────────────────────────────────
  placeSellerOrder: async (data) => {
    const res = await api.post('/orders/seller', data);
    return res.data;
  },

  checkoutSellerOrders: async (data) => {
    const res = await api.post('/orders/seller/checkout', data);
    return res.data;
  },

  getMySellerOrders: async () => {
    const res = await api.get('/orders/seller/my');
    return res.data;
  },

  getSellerOrderById: async (id) => {
    const res = await api.get(`/orders/seller/${id}`);
    return res.data;
  },
};
