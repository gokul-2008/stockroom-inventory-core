import { api } from './api';
import type { ServiceRecord } from '../types/inventory';

export const serviceReturnsService = {
  async dispatchServiceReturn(payload: { originLocationId: string; serviceCentreId: string; items: Array<{ variantId: string; serialNumbers: string[] }> }): Promise<ServiceRecord> {
    const res = await api.post<ServiceRecord>('/service-returns/dispatch', payload);
    return res.data;
  },

  async receiveServiceReturn(transferId: string, payload: { items: Array<{ variantId: string; serialNumbers: string[] }> }): Promise<void> {
    await api.post(`/service-returns/${transferId}/receive`, payload);
  },

  async updateOrderStatus(id: string, status: string): Promise<void> {
    await api.post(`/service-returns/orders/${id}/status`, { status });
  },

  async createReturn(payload: any): Promise<ServiceRecord> {
    const res = await api.post<ServiceRecord>('/service-returns/returns', payload);
    return res.data;
  },

  async getOrders(status?: string): Promise<ServiceRecord[]> {
    const url = status ? `/service-returns/orders?status=${status}` : '/service-returns/orders';
    const res = await api.get<{ orders: ServiceRecord[] } | ServiceRecord[]>(url);
    return Array.isArray(res.data) ? res.data : res.data.orders || [];
  },

  async getOrderById(id: string): Promise<ServiceRecord> {
    const res = await api.get<ServiceRecord>(`/service-returns/orders/${id}`);
    return res.data;
  },
};
