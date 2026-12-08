// RECEIVING MODULE – MOCK DATA ADAPTER (API contract pending)
import { SAMPLE_PURCHASE_ORDERS, SAMPLE_RECEIVING_RECORDS } from '../data/sampleData';
import type { PurchaseOrder, ReceivingRecord } from '../types/inventory';

export const receivingMockService = {
  getPurchaseOrders(): Promise<PurchaseOrder[]> {
    return Promise.resolve(SAMPLE_PURCHASE_ORDERS);
  },

  getReceivingRecords(): Promise<ReceivingRecord[]> {
    return Promise.resolve(SAMPLE_RECEIVING_RECORDS);
  },

  async verifyAndReceivePO(poId: string, receivedLines: Array<{ variantId: string; receivedQty: number; damagedQty: number }>): Promise<ReceivingRecord> {
    const po = SAMPLE_PURCHASE_ORDERS.find((p) => p.id === poId);
    const ref = `GRN-${new Date().toISOString().slice(0, 10)}-${Math.floor(100 + Math.random() * 900)}`;
    const record: ReceivingRecord = {
      id: `rec-${Date.now()}`,
      purchaseOrderId: poId,
      poNumber: po?.poNumber || 'PO-SAMPLE',
      grnNumber: ref,
      receivedDate: new Date().toISOString(),
      receivedBy: 'Verified Operator (Mock Adapter)',
      status: 'VERIFIED',
      lines: receivedLines.map((l) => ({
        variantId: l.variantId,
        orderedQty: l.receivedQty + l.damagedQty,
        receivedQty: l.receivedQty,
        damagedQty: l.damagedQty,
      })),
      notes: 'Received via isolated mock receiving adapter.',
    };
    SAMPLE_RECEIVING_RECORDS.unshift(record);
    return Promise.resolve(record);
  },
};
