// RECEIVING MODULE – MOCK DATA ADAPTER (API contract pending)
import { INITIAL_PURCHASE_ORDERS, INITIAL_RECEIVING_RECORDS } from '../data/sampleData';
import type { PurchaseOrder, ReceivingRecord } from '../types/inventory';

export const receivingMockService = {
  getPurchaseOrders(): Promise<PurchaseOrder[]> {
    return Promise.resolve(INITIAL_PURCHASE_ORDERS);
  },

  getReceivingRecords(): Promise<ReceivingRecord[]> {
    return Promise.resolve(INITIAL_RECEIVING_RECORDS);
  },

  async verifyAndReceivePO(poId: string, receivedLines: Array<{ variantId: string; receivedQty: number; damagedQty: number }>): Promise<ReceivingRecord> {
    const po = INITIAL_PURCHASE_ORDERS.find((p) => p.id === poId);
    const ref = `GRN-${new Date().toISOString().slice(0, 10)}-${Math.floor(100 + Math.random() * 900)}`;
    const record: ReceivingRecord = {
      id: `rec-${Date.now()}`,
      companyId: 'comp-zenmark',
      poId: poId,
      poNumber: po?.poNumber || 'PO-SAMPLE',
      grnReference: ref,
      warehouseId: po?.destinationWarehouseId || 'loc-cwh-01',
      receivedAt: new Date().toISOString(),
      receivedByEmployeeId: 'emp-001',
      receivedByEmployeeName: 'Verified Operator (Mock Adapter)',
      lines: receivedLines.map((l, idx) => ({
        poLineId: `line-${idx}`,
        productId: 'prod-sample',
        variantId: l.variantId,
        sku: 'SKU-SAMPLE',
        orderedQty: l.receivedQty + l.damagedQty,
        receivedQty: l.receivedQty,
        damagedQty: l.damagedQty,
        condition: 'NEW',
        serialNumbers: [],
      })),
      notes: 'Received via isolated mock receiving adapter.',
    };
    INITIAL_RECEIVING_RECORDS.unshift(record);
    return Promise.resolve(record);
  },
};
