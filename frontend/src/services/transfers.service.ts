import { api } from './api';
import type { TransferOrder } from '../types/inventory';

export interface DispatchTransferPayload {
  sourceLocationId: string;
  destinationLocationId: string;
  lines: Array<{ variantId: string; quantity: number }>;
}

export interface ReceiveTransferPayload {
  lines: Array<{ lineId: string; receivedQty: number; discrepancyQty: number }>;
}

export const transfersService = {
  async getTransfers(status?: string): Promise<TransferOrder[]> {
    const url = status ? `/transfers?status=${status}` : '/transfers';
    const res = await api.get<{ transfers: TransferOrder[] } | TransferOrder[]>(url);
    return Array.isArray(res.data) ? res.data : res.data.transfers || [];
  },

  async dispatchTransfer(payload: DispatchTransferPayload, idempotencyKey?: string): Promise<TransferOrder> {
    const headers = idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {};
    const res = await api.post<TransferOrder>('/transfers', payload, { headers });
    return res.data;
  },

  async receiveTransfer(id: string, payload: ReceiveTransferPayload, idempotencyKey?: string): Promise<void> {
    const headers = idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {};
    await api.post(`/transfers/${id}/receive`, payload, { headers });
  },
};
