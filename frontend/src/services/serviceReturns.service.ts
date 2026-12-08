import { api } from './api';
import type { ServiceRepairRecord } from '../types/inventory';

export const serviceReturnsService = {
  async dispatchServiceReturn(payload: { originLocationId: string; serviceCentreId: string; items: Array<{ variantId: string; serialNumbers: string[] }> }): Promise<ServiceRepairRecord> {
    const res = await api.post<ServiceRepairRecord>('/service-returns/dispatch', payload);
    return res.data;
  },

  async receiveServiceReturn(transferId: string, payload: { items: Array<{ variantId: string; serialNumbers: string[] }> }): Promise<void> {
    await api.post(`/service-returns/${transferId}/receive`, payload);
  },

  async updateOrderStatus(id: string, status: string): Promise<void> {
    await api.post(`/service-returns/orders/${id}/status`, { status });
  },

  async createReturn(payload: any): Promise<ServiceRepairRecord> {
    const res = await api.post<ServiceRepairRecord>('/service-returns/returns', payload);
    return res.data;
  },

  async getOrders(status?: string): Promise<ServiceRepairRecord[]> {
    const url = status ? `/service-returns/orders?status=${status}` : '/service-returns/orders';
    const res = await api.get<{ orders: ServiceRepairRecord[] } | ServiceRepairRecord[]>(url);
    return Array.isArray(res.data) ? res.data : res.data.orders || [];
  },

  async getOrderById(id: string): Promise<ServiceRepairRecord> {
    const res = await api.get<ServiceRepairRecord>(`/service-returns/orders/${id}`);
    return res.data;
  },
};
