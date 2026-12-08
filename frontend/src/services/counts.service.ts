import { api } from './api';
import type { StockCountSession } from '../types/inventory';

export const countsService = {
  async createCount(locationId: string): Promise<StockCountSession> {
    const res = await api.post<StockCountSession>('/counts', { locationId });
    return res.data;
  },

  async addCountLine(countId: string, variantId: string, countedQty: number): Promise<void> {
    await api.post(`/counts/${countId}/lines`, { variantId, countedQty });
  },

  async submitCount(countId: string): Promise<void> {
    await api.post(`/counts/${countId}/submit`);
  },

  async decideLineVariance(countId: string, lineId: string, decision: 'APPROVED' | 'REJECTED'): Promise<void> {
    await api.post(`/counts/${countId}/lines/${lineId}/decision`, { decision });
  },

  async closeCount(countId: string): Promise<void> {
    await api.post(`/counts/${countId}/close`);
  },
};
