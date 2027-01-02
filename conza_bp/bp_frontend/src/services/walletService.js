// src/services/walletService.js
import { api } from './apiClient';

export const walletService = {
  getBalance: async () => {
    return api.get('/wallet/balance');
  },
  getTransactions: async (page = 1, limit = 20) => {
    return api.get(`/wallet/transactions?page=${page}&limit=${limit}`);
  },
};
