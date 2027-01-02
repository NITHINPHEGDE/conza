// src/services/referralService.js
import { api } from './apiClient';

export const referralService = {
  getSummary: () => api.get('/referrals/summary'),
  getTransactions: (page = 1, limit = 20) => api.get(`/referrals/transactions?page=${page}&limit=${limit}`),
  getCommissions: (page = 1, limit = 20) => api.get(`/referrals/commissions?page=${page}&limit=${limit}`),
};
