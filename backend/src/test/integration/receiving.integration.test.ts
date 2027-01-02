import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { onHand } from '../../modules/stock-ledger-bridge/index.js';
import { balance, createCompany, startServer, type Company, type TestServer } from './helpers.js';

let api: TestServer;

beforeAll(async () => {
  api = await startServer();
});

afterAll(async () => {
  await api.close();
  await prisma.$disconnect();
});

async function createUserWithRole(
  tenantId: string,
  role: 'ADMIN' | 'WAREHOUSE_MANAGER' | 'PICKER' | 'STORE_STAFF' | 'READ_ONLY',
  locationId: string | null = null,
) {
  const user = await prisma.user.create({
    data: {
      tenantId,
      email: `${role.toLowerCase()}-${randomUUID()}@test.local`,
      name: `${role} user`,
    },
  });
  await prisma.userRole.create({ data: { userId: user.id, role, locationId } });
  return user.id;
}

async function createOpenPo(
  c: Company,
  overrides: { variantId?: string; qtyOrdered?: number; locationId?: string } = {},
) {
  const res = await api.call('POST', '/api/v1/purchase-orders', {
    userId: c.adminId,
    body: {
      locationId: overrides.locationId ?? c.warehouseId,
      poNumber: `PO-${randomUUID().slice(0, 8)}`,
      supplierName: 'Zenmark Supply Co',
      lines: [
        {
          variantId: overrides.variantId ?? c.variantId,
          qtyOrdered: overrides.qtyOrdered ?? 10,
        },
      ],
    },
  });
  expect(res.status).toBe(201);
  return res.body as {
    id: string;
    locationId: string;
    status: string;
    lines: Array<{ id: string; variantId: string; qtyOrdered: number }>;
  };
}

describe('receiving module integration', () => {
  it('creates a purchase order and retrieves it with derived quantities', async () => {
    const c = await createCompany('Receiving PO');
    const poNumber = `PO-${randomUUID().slice(0, 8)}`;

    const created = await api.call('POST', '/api/v1/purchase-orders', {
      userId: c.adminId,
      body: {
        locationId: c.warehouseId,
        poNumber,
        supplierName: 'Zenmark Central',
        reference: 'REF-100',
        lines: [{ variantId: c.variantId, qtyOrdered: 12, notes: 'Initial order' }],
      },
    });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('OPEN');
    expect(created.body.poNumber).toBe(poNumber);
    expect(created.body.lines).toHaveLength(1);

    const fetched = await api.call('GET', `/api/v1/purchase-orders/${created.body.id}`, {
      userId: c.adminId,
    });
    expect(fetched.status).toBe(200);
    expect(fetched.body.id).toBe(created.body.id);
    expect(fetched.body.lines[0]).toMatchObject({
      variantId: c.variantId,
      qtyOrdered: 12,
      qtyReceived: 0,
      qtyRemaining: 12,
    });
  });

  it('rejects purchase order creation using another tenant variant or location', async () => {
    const tenantA = await createCompany('Receiving Cross A');
    const tenantB = await createCompany('Receiving Cross B');

    const badLocation = await api.call('POST', '/api/v1/purchase-orders', {
      userId: tenantA.adminId,
      body: {
        locationId: tenantB.warehouseId,
        poNumber: `PO-${randomUUID().slice(0, 8)}`,
        supplierName: 'Supplier',
        lines: [{ variantId: tenantA.variantId, qtyOrdered: 5 }],
      },
    });
    expect(badLocation.status).toBe(404);
    expect(badLocation.body.error.code).toBe('NOT_FOUND');

    const badVariant = await api.call('POST', '/api/v1/purchase-orders', {
      userId: tenantA.adminId,
      body: {
        locationId: tenantA.warehouseId,
        poNumber: `PO-${randomUUID().slice(0, 8)}`,
        supplierName: 'Supplier',
        lines: [{ variantId: tenantB.variantId, qtyOrdered: 5 }],
      },
    });
    expect(badVariant.status).toBe(404);
    expect(badVariant.body.error.code).toBe('NOT_FOUND');
  });

  it('creates a draft receipt, retrieves its lines, and deletes it when DRAFT', async () => {
    const c = await createCompany('Receiving Draft');
    const po = await createOpenPo(c, { qtyOrdered: 10 });

    const draft = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 4, qtyRejected: 1 }],
      },
    });
    expect(draft.status).toBe(201);
    expect(draft.body.status).toBe('DRAFT');
    expect(draft.body.lines).toHaveLength(1);
    expect(draft.body.lines[0]).toMatchObject({
      purchaseOrderLineId: po.lines[0].id,
      qtyAccepted: 4,
      qtyRejected: 1,
    });

    const fetched = await api.call('GET', `/api/v1/receipts/${draft.body.id}`, {
      userId: c.adminId,
    });
    expect(fetched.status).toBe(200);
    expect(fetched.body.lines).toHaveLength(1);

    const deleted = await api.call('DELETE', `/api/v1/receipts/${draft.body.id}`, {
      userId: c.adminId,
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ deleted: true, id: draft.body.id });

    const afterDelete = await api.call('GET', `/api/v1/receipts/${draft.body.id}`, {
      userId: c.adminId,
    });
    expect(afterDelete.status).toBe(404);
    expect(afterDelete.body.error.code).toBe('NOT_FOUND');
  });

  it('submits a receipt, approves via a second user, records RECEIPT movement, and updates PO status', async () => {
    const c = await createCompany('Receiving Approve');
    const receiverId = await createUserWithRole(c.tenantId, 'STORE_STAFF', c.warehouseId);
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const po = await createOpenPo(c, { qtyOrdered: 10 });

    const draft = await api.call('POST', '/api/v1/receipts', {
      userId: receiverId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 6, qtyRejected: 2 }],
      },
    });
    expect(draft.status).toBe(201);

    const submitted = await api.call('POST', `/api/v1/receipts/${draft.body.id}/submit`, {
      userId: receiverId,
    });
    expect(submitted.status).toBe(200);
    expect(submitted.body.status).toBe('SUBMITTED');

    const approved = await api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, {
      userId: approverId,
    });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('APPROVED');
    expect(approved.body.purchaseOrderStatus).toBe('PARTIALLY_RECEIVED');
    expect(approved.body.movementIds).toHaveLength(1);

    // Only qtyAccepted (6) enters stock, never qtyRejected (2)
    expect(await balance(c, c.warehouseId)).toBe(6);
    const movement = await prisma.stockMovement.findUniqueOrThrow({
      where: { id: approved.body.movementIds[0] },
    });
    expect(movement.type).toBe('RECEIPT');
    expect(movement.qty).toBe(6);
    expect(movement.reference).toBe(draft.body.id);

    const poAfter = await api.call('GET', `/api/v1/purchase-orders/${po.id}`, {
      userId: approverId,
    });
    expect(poAfter.status).toBe(200);
    expect(poAfter.body.status).toBe('PARTIALLY_RECEIVED');
    expect(poAfter.body.lines[0]).toMatchObject({ qtyReceived: 6, qtyRemaining: 4 });
  });

  it('rejects a submitted receipt with reason and adds no stock', async () => {
    const c = await createCompany('Receiving Reject');
    const receiverId = await createUserWithRole(c.tenantId, 'PICKER', c.warehouseId);
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const po = await createOpenPo(c, { qtyOrdered: 5 });

    const draft = await api.call('POST', '/api/v1/receipts', {
      userId: receiverId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 5, qtyRejected: 0 }],
      },
    });
    await api.call('POST', `/api/v1/receipts/${draft.body.id}/submit`, {
      userId: receiverId,
    });

    const rejected = await api.call('POST', `/api/v1/receipts/${draft.body.id}/reject`, {
      userId: approverId,
      body: { reason: 'Damaged cartons on arrival' },
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body.status).toBe('REJECTED');
    expect(rejected.body.rejectedById).toBe(approverId);
    expect(rejected.body.rejectionReason).toBe('Damaged cartons on arrival');
    expect(await balance(c, c.warehouseId)).toBe(0);
  });

  it('prevents the receiver from approving their own receipt (403 FORBIDDEN)', async () => {
    const c = await createCompany('Receiving Self Approve');
    const po = await createOpenPo(c, { qtyOrdered: 5 });

    const draft = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 3, qtyRejected: 0 }],
      },
    });
    await api.call('POST', `/api/v1/receipts/${draft.body.id}/submit`, {
      userId: c.adminId,
    });

    const selfApprove = await api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, {
      userId: c.adminId,
    });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.error.code).toBe('FORBIDDEN');
    expect(await balance(c, c.warehouseId)).toBe(0);
  });

  it('stages serials in GoodsReceiptSerial and creates live Serial records only on approval', async () => {
    const c = await createCompany('Receiving Serials');
    const approverId = await createUserWithRole(c.tenantId, 'ADMIN', null);
    const product = await prisma.product.create({
      data: { tenantId: c.tenantId, name: 'Serial Phone' },
    });
    const serialVariant = await prisma.variant.create({
      data: {
        tenantId: c.tenantId,
        productId: product.id,
        sku: `SER-${randomUUID().slice(0, 8)}`,
        barcode: `SBC-${randomUUID().slice(0, 10)}`,
        requiresSerial: true,
      },
    });
    const po = await createOpenPo(c, { variantId: serialVariant.id, qtyOrdered: 2 });
    const serials = [`IMEI-${randomUUID().slice(0, 8)}`, `IMEI-${randomUUID().slice(0, 8)}`];

    const draft = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [
          {
            purchaseOrderLineId: po.lines[0].id,
            qtyAccepted: 2,
            qtyRejected: 0,
            serialNumbers: serials,
          },
        ],
      },
    });
    expect(draft.status).toBe(201);

    // No live Serial rows before approval; staged in GoodsReceiptSerial
    expect(
      await prisma.serial.count({
        where: { tenantId: c.tenantId, serialNumber: { in: serials } },
      }),
    ).toBe(0);
    expect(
      await prisma.goodsReceiptSerial.count({
        where: { tenantId: c.tenantId, serialNumber: { in: serials }, serialId: null },
      }),
    ).toBe(2);

    await api.call('POST', `/api/v1/receipts/${draft.body.id}/submit`, {
      userId: c.adminId,
    });
    const approved = await api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, {
      userId: approverId,
    });
    expect(approved.status).toBe(200);
    expect(approved.body.createdSerialCount).toBe(2);
    expect(approved.body.purchaseOrderStatus).toBe('RECEIVED');

    const liveSerials = await prisma.serial.findMany({
      where: { tenantId: c.tenantId, serialNumber: { in: serials } },
    });
    expect(liveSerials).toHaveLength(2);
    for (const s of liveSerials) {
      expect(s.status).toBe('IN_STOCK');
      expect(s.locationId).toBe(c.warehouseId);
      expect(s.variantId).toBe(serialVariant.id);
    }

    const linkedStaged = await prisma.goodsReceiptSerial.findMany({
      where: { tenantId: c.tenantId, serialNumber: { in: serials } },
    });
    expect(linkedStaged.every((st) => st.serialId !== null)).toBe(true);
    expect(await onHand(prisma, c.tenantId, serialVariant.id, c.warehouseId)).toBe(2);
  });

  it('rejects invalid serial counts and duplicate serial numbers', async () => {
    const c = await createCompany('Receiving Invalid Serials');
    const product = await prisma.product.create({
      data: { tenantId: c.tenantId, name: 'Serial Laptop' },
    });
    const serialVariant = await prisma.variant.create({
      data: {
        tenantId: c.tenantId,
        productId: product.id,
        sku: `LAP-${randomUUID().slice(0, 8)}`,
        barcode: `LBC-${randomUUID().slice(0, 10)}`,
        requiresSerial: true,
      },
    });
    const po = await createOpenPo(c, { variantId: serialVariant.id, qtyOrdered: 3 });

    // Mismatched count (qtyAccepted = 2, 1 serial)
    const countMismatch = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [
          {
            purchaseOrderLineId: po.lines[0].id,
            qtyAccepted: 2,
            qtyRejected: 0,
            serialNumbers: [`SN-${randomUUID().slice(0, 8)}`],
          },
        ],
      },
    });
    expect(countMismatch.status).toBe(422);
    expect(countMismatch.body.error.code).toBe('UNPROCESSABLE_ENTITY');

    // Duplicate serial within same request
    const dupSerial = `DUP-${randomUUID().slice(0, 8)}`;
    const dupInReq = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [
          {
            purchaseOrderLineId: po.lines[0].id,
            qtyAccepted: 2,
            qtyRejected: 0,
            serialNumbers: [dupSerial, dupSerial],
          },
        ],
      },
    });
    expect(dupInReq.status).toBe(422);
    expect(dupInReq.body.error.code).toBe('UNPROCESSABLE_ENTITY');
  });

  it('prevents over-receiving beyond ordered quantity', async () => {
    const c = await createCompany('Receiving Over');
    const po = await createOpenPo(c, { qtyOrdered: 5 });

    const over = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 6, qtyRejected: 0 }],
      },
    });
    expect(over.status).toBe(422);
    expect(over.body.error.code).toBe('UNPROCESSABLE_ENTITY');
  });

  it('enforces tenant isolation on purchase orders and receipts (404)', async () => {
    const tenantA = await createCompany('Receiving Iso A');
    const tenantB = await createCompany('Receiving Iso B');
    const poA = await createOpenPo(tenantA, { qtyOrdered: 5 });

    const draftA = await api.call('POST', '/api/v1/receipts', {
      userId: tenantA.adminId,
      body: {
        purchaseOrderId: poA.id,
        lines: [{ purchaseOrderLineId: poA.lines[0].id, qtyAccepted: 2, qtyRejected: 0 }],
      },
    });
    expect(draftA.status).toBe(201);

    const poFromB = await api.call('GET', `/api/v1/purchase-orders/${poA.id}`, {
      userId: tenantB.adminId,
    });
    expect(poFromB.status).toBe(404);

    const receiptFromB = await api.call('GET', `/api/v1/receipts/${draftA.body.id}`, {
      userId: tenantB.adminId,
    });
    expect(receiptFromB.status).toBe(404);
  });

  it('enforces role-based permissions on purchase orders, receipts, and approvals', async () => {
    const c = await createCompany('Receiving RBAC');
    const readOnlyId = await createUserWithRole(c.tenantId, 'READ_ONLY', null);
    const staffId = await createUserWithRole(c.tenantId, 'STORE_STAFF', c.warehouseId);

    const roCreatePo = await api.call('POST', '/api/v1/purchase-orders', {
      userId: readOnlyId,
      body: {
        locationId: c.warehouseId,
        poNumber: `PO-${randomUUID().slice(0, 8)}`,
        supplierName: 'Supplier',
        lines: [{ variantId: c.variantId, qtyOrdered: 5 }],
      },
    });
    expect(roCreatePo.status).toBe(403);
    expect(roCreatePo.body.error.code).toBe('FORBIDDEN');

    const po = await createOpenPo(c, { qtyOrdered: 5 });

    const roReadPo = await api.call('GET', `/api/v1/purchase-orders/${po.id}`, {
      userId: readOnlyId,
    });
    expect(roReadPo.status).toBe(200);

    const staffDraft = await api.call('POST', '/api/v1/receipts', {
      userId: staffId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 2, qtyRejected: 0 }],
      },
    });
    expect(staffDraft.status).toBe(201);
    await api.call('POST', `/api/v1/receipts/${staffDraft.body.id}/submit`, {
      userId: staffId,
    });

    const anotherStaffId = await createUserWithRole(c.tenantId, 'STORE_STAFF', c.warehouseId);
    const staffApprove = await api.call(
      'POST',
      `/api/v1/receipts/${staffDraft.body.id}/approve`,
      { userId: anotherStaffId },
    );
    expect(staffApprove.status).toBe(403);
    expect(staffApprove.body.error.code).toBe('FORBIDDEN');
  });

  it('rejects duplicate receipt creation with the same Idempotency-Key (409 DUPLICATE_REQUEST)', async () => {
    const c = await createCompany('Receiving Idem');
    const po = await createOpenPo(c, { qtyOrdered: 10 });
    const key = `idem-rcv-${randomUUID()}`;

    const first = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      headers: { 'idempotency-key': key },
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 3, qtyRejected: 0 }],
      },
    });
    expect(first.status).toBe(201);

    const duplicate = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      headers: { 'idempotency-key': key },
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 3, qtyRejected: 0 }],
      },
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('DUPLICATE_REQUEST');
  });

  it('prevents concurrent approvals against the same PO line from over-receiving', async () => {
    const c = await createCompany('Receiving Concurrent');
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const po = await createOpenPo(c, { qtyOrdered: 5 });

    const r1 = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 4, qtyRejected: 0 }],
      },
    });
    const r2 = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 4, qtyRejected: 0 }],
      },
    });
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);

    await api.call('POST', `/api/v1/receipts/${r1.body.id}/submit`, { userId: c.adminId });
    await api.call('POST', `/api/v1/receipts/${r2.body.id}/submit`, { userId: c.adminId });

    const [a1, a2] = await Promise.all([
      api.call('POST', `/api/v1/receipts/${r1.body.id}/approve`, { userId: approverId }),
      api.call('POST', `/api/v1/receipts/${r2.body.id}/approve`, { userId: approverId }),
    ]);

    const statuses = [a1.status, a2.status].sort();
    expect(statuses).toEqual([200, 422]);
    expect(await balance(c, c.warehouseId)).toBe(4);
  });

  it('approves an all-rejected receipt (qtyAccepted = 0) without creating stock movements or serials and keeps PO OPEN', async () => {
    const c = await createCompany('Receiving All Rejected');
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const po = await createOpenPo(c, { qtyOrdered: 5 });

    const draft = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 0, qtyRejected: 3 }],
      },
    });
    expect(draft.status).toBe(201);

    const submitted = await api.call('POST', `/api/v1/receipts/${draft.body.id}/submit`, {
      userId: c.adminId,
    });
    expect(submitted.status).toBe(200);

    const approved = await api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, {
      userId: approverId,
    });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('APPROVED');
    expect(approved.body.purchaseOrderStatus).toBe('OPEN');
    expect(approved.body.createdSerialCount).toBe(0);
    expect(approved.body.movementIds).toEqual([]);

    expect(
      await prisma.stockMovement.count({ where: { tenantId: c.tenantId } }),
    ).toBe(0);
    expect(
      await prisma.serial.count({ where: { tenantId: c.tenantId } }),
    ).toBe(0);
    const poDb = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(poDb.status).toBe('OPEN');
  });

  it('receives a batch-tracked receipt and records batchId on the RECEIPT StockMovement', async () => {
    const c = await createCompany('Receiving Batch');
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const batch = await prisma.batch.create({
      data: {
        tenantId: c.tenantId,
        variantId: c.variantId,
        batchNumber: `BATCH-${randomUUID().slice(0, 8)}`,
        expiresAt: new Date(Date.now() + 86_400_000 * 90),
      },
    });
    const po = await createOpenPo(c, { qtyOrdered: 10 });

    const draft = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [
          {
            purchaseOrderLineId: po.lines[0].id,
            batchId: batch.id,
            qtyAccepted: 7,
            qtyRejected: 0,
          },
        ],
      },
    });
    expect(draft.status).toBe(201);
    expect(draft.body.lines[0].batchId).toBe(batch.id);

    await api.call('POST', `/api/v1/receipts/${draft.body.id}/submit`, {
      userId: c.adminId,
    });
    const approved = await api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, {
      userId: approverId,
    });
    expect(approved.status).toBe(200);
    expect(approved.body.movementIds).toHaveLength(1);

    const movement = await prisma.stockMovement.findUniqueOrThrow({
      where: { id: approved.body.movementIds[0] },
    });
    expect(movement.type).toBe('RECEIPT');
    expect(movement.batchId).toBe(batch.id);
    expect(movement.qty).toBe(7);
    expect(await balance(c, c.warehouseId)).toBe(7);
  });

  it('rejects location-restricted users from accessing unauthorized location PO and receipt operations (403)', async () => {
    const c = await createCompany('Receiving Loc Restriction');
    const storeManagerId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.storeId);
    const poAtWarehouse = await createOpenPo(c, { locationId: c.warehouseId, qtyOrdered: 5 });

    const poCreateUnauthorized = await api.call('POST', '/api/v1/purchase-orders', {
      userId: storeManagerId,
      body: {
        locationId: c.warehouseId,
        poNumber: `PO-${randomUUID().slice(0, 8)}`,
        supplierName: 'Supplier',
        lines: [{ variantId: c.variantId, qtyOrdered: 3 }],
      },
    });
    expect(poCreateUnauthorized.status).toBe(403);
    expect(poCreateUnauthorized.body.error.code).toBe('FORBIDDEN');

    const poReadUnauthorized = await api.call(
      'GET',
      `/api/v1/purchase-orders/${poAtWarehouse.id}`,
      { userId: storeManagerId },
    );
    expect(poReadUnauthorized.status).toBe(403);

    const receiptCreateUnauthorized = await api.call('POST', '/api/v1/receipts', {
      userId: storeManagerId,
      body: {
        purchaseOrderId: poAtWarehouse.id,
        lines: [{ purchaseOrderLineId: poAtWarehouse.lines[0].id, qtyAccepted: 2 }],
      },
    });
    expect(receiptCreateUnauthorized.status).toBe(403);

    const warehouseDraft = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: poAtWarehouse.id,
        lines: [{ purchaseOrderLineId: poAtWarehouse.lines[0].id, qtyAccepted: 2 }],
      },
    });
    expect(warehouseDraft.status).toBe(201);

    const receiptReadUnauthorized = await api.call(
      'GET',
      `/api/v1/receipts/${warehouseDraft.body.id}`,
      { userId: storeManagerId },
    );
    expect(receiptReadUnauthorized.status).toBe(403);

    const receiptSubmitUnauthorized = await api.call(
      'POST',
      `/api/v1/receipts/${warehouseDraft.body.id}/submit`,
      { userId: storeManagerId },
    );
    expect(receiptSubmitUnauthorized.status).toBe(403);

    await api.call('POST', `/api/v1/receipts/${warehouseDraft.body.id}/submit`, {
      userId: c.adminId,
    });
    const receiptApproveUnauthorized = await api.call(
      'POST',
      `/api/v1/receipts/${warehouseDraft.body.id}/approve`,
      { userId: storeManagerId },
    );
    expect(receiptApproveUnauthorized.status).toBe(403);
  });

  it('rejects serialNumbers supplied for a non-serial variant (422)', async () => {
    const c = await createCompany('Receiving Non-Serial');
    // Default createCompany variant has requiresSerial = false
    const po = await createOpenPo(c, { qtyOrdered: 5 });

    const res = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [
          {
            purchaseOrderLineId: po.lines[0].id,
            qtyAccepted: 1,
            qtyRejected: 0,
            serialNumbers: [`UNEXPECTED-${randomUUID().slice(0, 8)}`],
          },
        ],
      },
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('UNPROCESSABLE_ENTITY');
  });

  it('rejects receiving an already-live serial number (409 CONFLICT)', async () => {
    const c = await createCompany('Receiving Live Serial');
    const product = await prisma.product.create({
      data: { tenantId: c.tenantId, name: 'Serial Tablet' },
    });
    const serialVariant = await prisma.variant.create({
      data: {
        tenantId: c.tenantId,
        productId: product.id,
        sku: `TAB-${randomUUID().slice(0, 8)}`,
        barcode: `TBC-${randomUUID().slice(0, 10)}`,
        requiresSerial: true,
      },
    });
    const existingSerial = `LIVE-${randomUUID().slice(0, 8)}`;
    await prisma.serial.create({
      data: {
        tenantId: c.tenantId,
        variantId: serialVariant.id,
        serialNumber: existingSerial,
        status: 'IN_STOCK',
        locationId: c.warehouseId,
      },
    });

    const po = await createOpenPo(c, { variantId: serialVariant.id, qtyOrdered: 3 });
    const res = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [
          {
            purchaseOrderLineId: po.lines[0].id,
            qtyAccepted: 1,
            qtyRejected: 0,
            serialNumbers: [existingSerial],
          },
        ],
      },
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('rejects invalid lifecycle transitions (delete non-DRAFT, approve/reject non-SUBMITTED) with 409', async () => {
    const c = await createCompany('Receiving Lifecycle');
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const po = await createOpenPo(c, { qtyOrdered: 5 });

    const draft = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 2, qtyRejected: 0 }],
      },
    });
    expect(draft.status).toBe(201);

    // Approve / reject on DRAFT (non-SUBMITTED) -> 409
    const approveDraft = await api.call(
      'POST',
      `/api/v1/receipts/${draft.body.id}/approve`,
      { userId: approverId },
    );
    expect(approveDraft.status).toBe(409);
    expect(approveDraft.body.error.code).toBe('CONFLICT');

    const rejectDraft = await api.call(
      'POST',
      `/api/v1/receipts/${draft.body.id}/reject`,
      { userId: approverId, body: { reason: 'Not submitted yet' } },
    );
    expect(rejectDraft.status).toBe(409);
    expect(rejectDraft.body.error.code).toBe('CONFLICT');

    // Submit -> delete non-DRAFT -> 409
    const submitted = await api.call('POST', `/api/v1/receipts/${draft.body.id}/submit`, {
      userId: c.adminId,
    });
    expect(submitted.status).toBe(200);

    const deleteSubmitted = await api.call('DELETE', `/api/v1/receipts/${draft.body.id}`, {
      userId: c.adminId,
    });
    expect(deleteSubmitted.status).toBe(409);
    expect(deleteSubmitted.body.error.code).toBe('CONFLICT');
  });

  it('returns 409 DUPLICATE_REQUEST when retrying approval with the same Idempotency-Key without duplicating stock or serials', async () => {
    const c = await createCompany('Receiving Approve Idem Same');
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const product = await prisma.product.create({
      data: { tenantId: c.tenantId, name: 'Idem Serial Phone' },
    });
    const serialVariant = await prisma.variant.create({
      data: {
        tenantId: c.tenantId,
        productId: product.id,
        sku: `IDM-${randomUUID().slice(0, 8)}`,
        barcode: `IBC-${randomUUID().slice(0, 10)}`,
        requiresSerial: true,
      },
    });
    const po = await createOpenPo(c, { variantId: serialVariant.id, qtyOrdered: 5 });
    const serials = [`IMEI-${randomUUID().slice(0, 8)}`, `IMEI-${randomUUID().slice(0, 8)}`];

    const draft = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [
          {
            purchaseOrderLineId: po.lines[0].id,
            qtyAccepted: 2,
            qtyRejected: 0,
            serialNumbers: serials,
          },
        ],
      },
    });
    expect(draft.status).toBe(201);
    await api.call('POST', `/api/v1/receipts/${draft.body.id}/submit`, {
      userId: c.adminId,
    });

    const idemKey = `approve-idem-${randomUUID()}`;
    const first = await api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, {
      userId: approverId,
      headers: { 'idempotency-key': idemKey },
    });
    expect(first.status).toBe(200);

    const retry = await api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, {
      userId: approverId,
      headers: { 'idempotency-key': idemKey },
    });
    expect(retry.status).toBe(409);
    expect(retry.body.error.code).toBe('DUPLICATE_REQUEST');

    expect(
      await prisma.stockMovement.count({ where: { tenantId: c.tenantId, reference: draft.body.id } }),
    ).toBe(1);
    expect(await prisma.serial.count({ where: { tenantId: c.tenantId } })).toBe(2);
    expect(await onHand(prisma, c.tenantId, serialVariant.id, c.warehouseId)).toBe(2);
  });

  it('returns 409 CONFLICT when retrying approval with a different Idempotency-Key', async () => {
    const c = await createCompany('Receiving Approve Idem Diff');
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const po = await createOpenPo(c, { qtyOrdered: 5 });

    const draft = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 3, qtyRejected: 0 }],
      },
    });
    expect(draft.status).toBe(201);
    await api.call('POST', `/api/v1/receipts/${draft.body.id}/submit`, {
      userId: c.adminId,
    });

    const first = await api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, {
      userId: approverId,
      headers: { 'idempotency-key': `approve-k1-${randomUUID()}` },
    });
    expect(first.status).toBe(200);

    const second = await api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, {
      userId: approverId,
      headers: { 'idempotency-key': `approve-k2-${randomUUID()}` },
    });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('CONFLICT');
    expect(await balance(c, c.warehouseId)).toBe(3);
  });

  it('handles 5 simultaneous approval requests with the same Idempotency-Key (1x 200, 4x 409 DUPLICATE_REQUEST)', async () => {
    const c = await createCompany('Receiving Approve Idem Concurrent');
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const product = await prisma.product.create({
      data: { tenantId: c.tenantId, name: 'Concurrent Serial Phone' },
    });
    const serialVariant = await prisma.variant.create({
      data: {
        tenantId: c.tenantId,
        productId: product.id,
        sku: `CON-${randomUUID().slice(0, 8)}`,
        barcode: `CBC-${randomUUID().slice(0, 10)}`,
        requiresSerial: true,
      },
    });
    const po = await createOpenPo(c, { variantId: serialVariant.id, qtyOrdered: 5 });
    const serials = [`IMEI-${randomUUID().slice(0, 8)}`, `IMEI-${randomUUID().slice(0, 8)}`];

    const draft = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [
          {
            purchaseOrderLineId: po.lines[0].id,
            qtyAccepted: 2,
            qtyRejected: 0,
            serialNumbers: serials,
          },
        ],
      },
    });
    expect(draft.status).toBe(201);
    await api.call('POST', `/api/v1/receipts/${draft.body.id}/submit`, {
      userId: c.adminId,
    });

    const idemKey = `approve-conc-${randomUUID()}`;
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, {
          userId: approverId,
          headers: { 'idempotency-key': idemKey },
        }),
      ),
    );

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const rejected = results.filter((r) => r.status === 409);
    expect(rejected).toHaveLength(4);
    expect(rejected.every((r) => r.body.error.code === 'DUPLICATE_REQUEST')).toBe(true);

    expect(
      await prisma.stockMovement.count({ where: { tenantId: c.tenantId, reference: draft.body.id } }),
    ).toBe(1);
    expect(await prisma.serial.count({ where: { tenantId: c.tenantId } })).toBe(2);
    expect(await onHand(prisma, c.tenantId, serialVariant.id, c.warehouseId)).toBe(2);
  });

  it('completes a purchase order through two partial deliveries (3 + 2 of 5 units)', async () => {
    const c = await createCompany('Receiving Two Partials');
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const po = await createOpenPo(c, { qtyOrdered: 5 });

    const r1 = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 3, qtyRejected: 0 }],
      },
    });
    expect(r1.status).toBe(201);
    expect(
      (await api.call('POST', `/api/v1/receipts/${r1.body.id}/submit`, { userId: c.adminId }))
        .status,
    ).toBe(200);
    const a1 = await api.call('POST', `/api/v1/receipts/${r1.body.id}/approve`, {
      userId: approverId,
    });
    expect(a1.status).toBe(200);
    expect(a1.body.purchaseOrderStatus).toBe('PARTIALLY_RECEIVED');

    const poMid = await api.call('GET', `/api/v1/purchase-orders/${po.id}`, {
      userId: c.adminId,
    });
    expect(poMid.status).toBe(200);
    expect(poMid.body.status).toBe('PARTIALLY_RECEIVED');
    expect(poMid.body.lines[0]).toMatchObject({
      qtyOrdered: 5,
      qtyReceived: 3,
      qtyRemaining: 2,
    });

    const r2 = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 2, qtyRejected: 0 }],
      },
    });
    expect(r2.status).toBe(201);
    expect(
      (await api.call('POST', `/api/v1/receipts/${r2.body.id}/submit`, { userId: c.adminId }))
        .status,
    ).toBe(200);
    const a2 = await api.call('POST', `/api/v1/receipts/${r2.body.id}/approve`, {
      userId: approverId,
    });
    expect(a2.status).toBe(200);
    expect(a2.body.purchaseOrderStatus).toBe('RECEIVED');

    const poDone = await api.call('GET', `/api/v1/purchase-orders/${po.id}`, {
      userId: c.adminId,
    });
    expect(poDone.status).toBe(200);
    expect(poDone.body.status).toBe('RECEIVED');
    expect(poDone.body.lines[0]).toMatchObject({
      qtyOrdered: 5,
      qtyReceived: 5,
      qtyRemaining: 0,
    });

    const movements = await prisma.stockMovement.findMany({
      where: {
        tenantId: c.tenantId,
        type: 'RECEIPT',
        reference: { in: [r1.body.id, r2.body.id] },
      },
    });
    expect(movements).toHaveLength(2);
    expect(movements.reduce((sum, m) => sum + m.qty, 0)).toBe(5);
    expect(await balance(c, c.warehouseId)).toBe(5);
  });

  it('prevents cumulative over-receiving after a partial delivery (422 UNPROCESSABLE_ENTITY)', async () => {
    const c = await createCompany('Receiving Cumulative Over');
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const po = await createOpenPo(c, { qtyOrdered: 5 });

    const r1 = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 3, qtyRejected: 0 }],
      },
    });
    expect(r1.status).toBe(201);
    await api.call('POST', `/api/v1/receipts/${r1.body.id}/submit`, { userId: c.adminId });
    const a1 = await api.call('POST', `/api/v1/receipts/${r1.body.id}/approve`, {
      userId: approverId,
    });
    expect(a1.status).toBe(200);

    const over = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 3, qtyRejected: 0 }],
      },
    });
    expect(over.status).toBe(422);
    expect(over.body.error.code).toBe('UNPROCESSABLE_ENTITY');

    const poAfter = await api.call('GET', `/api/v1/purchase-orders/${po.id}`, {
      userId: c.adminId,
    });
    expect(poAfter.status).toBe(200);
    expect(poAfter.body.status).toBe('PARTIALLY_RECEIVED');
    expect(poAfter.body.lines[0]).toMatchObject({
      qtyOrdered: 5,
      qtyReceived: 3,
      qtyRemaining: 2,
    });

    expect(await prisma.stockMovement.count({ where: { tenantId: c.tenantId } })).toBe(1);
    expect(await balance(c, c.warehouseId)).toBe(3);
  });

  it('rejects creating a receipt against a fully received purchase order (409 CONFLICT)', async () => {
    const c = await createCompany('Receiving Fully Received');
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const po = await createOpenPo(c, { qtyOrdered: 5 });

    const r1 = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 5, qtyRejected: 0 }],
      },
    });
    expect(r1.status).toBe(201);
    await api.call('POST', `/api/v1/receipts/${r1.body.id}/submit`, { userId: c.adminId });
    const a1 = await api.call('POST', `/api/v1/receipts/${r1.body.id}/approve`, {
      userId: approverId,
    });
    expect(a1.status).toBe(200);
    expect(a1.body.purchaseOrderStatus).toBe('RECEIVED');

    const extra = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 1, qtyRejected: 0 }],
      },
    });
    expect(extra.status).toBe(409);
    expect(extra.body.error.code).toBe('CONFLICT');

    const poAfter = await api.call('GET', `/api/v1/purchase-orders/${po.id}`, {
      userId: c.adminId,
    });
    expect(poAfter.status).toBe(200);
    expect(poAfter.body.status).toBe('RECEIVED');
    expect(poAfter.body.lines[0]).toMatchObject({
      qtyOrdered: 5,
      qtyReceived: 5,
      qtyRemaining: 0,
    });
    expect(await balance(c, c.warehouseId)).toBe(5);
  });

  it('releases staged serials on rejection while preserving rejected history, allows reuse, and keeps approved serials reserved', async () => {
    const c = await createCompany('Receiving Rejected Serial Reuse');
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const product = await prisma.product.create({
      data: { tenantId: c.tenantId, name: 'Tracked Modem' },
    });
    const serialVariant = await prisma.variant.create({
      data: {
        tenantId: c.tenantId,
        productId: product.id,
        sku: `MOD-${randomUUID().slice(0, 8)}`,
        barcode: `MBC-${randomUUID().slice(0, 10)}`,
        requiresSerial: true,
      },
    });
    const po = await createOpenPo(c, { variantId: serialVariant.id, qtyOrdered: 4 });
    const serials = [`REJ-${randomUUID().slice(0, 8)}`, `REJ-${randomUUID().slice(0, 8)}`];

    // 1. Create, submit, and reject first receipt
    const r1 = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [
          {
            purchaseOrderLineId: po.lines[0].id,
            qtyAccepted: 2,
            qtyRejected: 0,
            serialNumbers: serials,
          },
        ],
      },
    });
    expect(r1.status).toBe(201);
    await api.call('POST', `/api/v1/receipts/${r1.body.id}/submit`, { userId: c.adminId });
    const rej = await api.call('POST', `/api/v1/receipts/${r1.body.id}/reject`, {
      userId: approverId,
      body: { reason: 'Wrong packaging' },
    });
    expect(rej.status).toBe(200);
    expect(rej.body.status).toBe('REJECTED');

    // Rejected receipt and its serial rows remain preserved with releasedAt set
    const rejGet = await api.call('GET', `/api/v1/receipts/${r1.body.id}`, { userId: c.adminId });
    expect(rejGet.status).toBe(200);
    expect(rejGet.body.status).toBe('REJECTED');
    expect(rejGet.body.lines[0].serialNumbers).toEqual([...serials].sort());
    const releasedRows = await prisma.goodsReceiptSerial.findMany({
      where: { tenantId: c.tenantId, serialNumber: { in: serials } },
    });
    expect(releasedRows).toHaveLength(2);
    expect(releasedRows.every((r) => r.releasedAt !== null && r.serialId === null)).toBe(true);

    // Rejected receipt remains final
    const resubmit = await api.call('POST', `/api/v1/receipts/${r1.body.id}/submit`, {
      userId: c.adminId,
    });
    expect(resubmit.status).toBe(409);

    // 2. Reuse the same serials on a new receipt and approve
    const r2 = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [
          {
            purchaseOrderLineId: po.lines[0].id,
            qtyAccepted: 2,
            qtyRejected: 0,
            serialNumbers: serials,
          },
        ],
      },
    });
    expect(r2.status).toBe(201);
    await api.call('POST', `/api/v1/receipts/${r2.body.id}/submit`, { userId: c.adminId });
    const app = await api.call('POST', `/api/v1/receipts/${r2.body.id}/approve`, {
      userId: approverId,
    });
    expect(app.status).toBe(200);
    expect(app.body.createdSerialCount).toBe(2);

    // History preserved (2 released + 2 active/linked = 4 rows)
    const allStaged = await prisma.goodsReceiptSerial.findMany({
      where: { tenantId: c.tenantId, serialNumber: { in: serials } },
    });
    expect(allStaged).toHaveLength(4);
    expect(allStaged.filter((r) => r.releasedAt === null && r.serialId !== null)).toHaveLength(2);

    // 3. Approved serials remain reserved and cannot be reused
    const r3 = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [
          {
            purchaseOrderLineId: po.lines[0].id,
            qtyAccepted: 1,
            qtyRejected: 0,
            serialNumbers: [serials[0]],
          },
        ],
      },
    });
    expect(r3.status).toBe(409);
    expect(r3.body.error.code).toBe('CONFLICT');
  });

  it('records submittedById and enforces approver != creator and approver != submitter, while preserving legacy receipts', async () => {
    const c = await createCompany('Receiving Submitter Separation');
    const creatorManagerId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const submitterManagerId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const independentApproverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const po = await createOpenPo(c, { qtyOrdered: 10 });

    // Creator creates draft, submitter submits it
    const draft = await api.call('POST', '/api/v1/receipts', {
      userId: creatorManagerId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 3, qtyRejected: 0 }],
      },
    });
    expect(draft.status).toBe(201);

    const submitted = await api.call('POST', `/api/v1/receipts/${draft.body.id}/submit`, {
      userId: submitterManagerId,
    });
    expect(submitted.status).toBe(200);
    expect(submitted.body.submittedById).toBe(submitterManagerId);

    const fetched = await api.call('GET', `/api/v1/receipts/${draft.body.id}`, {
      userId: creatorManagerId,
    });
    expect(fetched.status).toBe(200);
    expect(fetched.body.submittedById).toBe(submitterManagerId);

    // Approver cannot equal draft creator
    const creatorApprove = await api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, {
      userId: creatorManagerId,
    });
    expect(creatorApprove.status).toBe(403);
    expect(creatorApprove.body.error.code).toBe('FORBIDDEN');

    // Approver cannot equal submitter
    const submitterApprove = await api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, {
      userId: submitterManagerId,
    });
    expect(submitterApprove.status).toBe(403);
    expect(submitterApprove.body.error.code).toBe('FORBIDDEN');

    // Independent approver succeeds
    const okApprove = await api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, {
      userId: independentApproverId,
    });
    expect(okApprove.status).toBe(200);
    expect(okApprove.body.submittedById).toBe(submitterManagerId);

    // Legacy receipt compatibility: submittedById = null can still be approved by a different user
    const legacyDraft = await api.call('POST', '/api/v1/receipts', {
      userId: creatorManagerId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 2, qtyRejected: 0 }],
      },
    });
    await api.call('POST', `/api/v1/receipts/${legacyDraft.body.id}/submit`, {
      userId: submitterManagerId,
    });
    await prisma.goodsReceipt.update({
      where: { id: legacyDraft.body.id },
      data: { submittedById: null },
    });
    const legacyApprove = await api.call(
      'POST',
      `/api/v1/receipts/${legacyDraft.body.id}/approve`,
      { userId: independentApproverId },
    );
    expect(legacyApprove.status).toBe(200);
    expect(legacyApprove.body.status).toBe('APPROVED');
  });

  it('prevents cross-location role escalation when a user has WAREHOUSE_MANAGER at another location', async () => {
    const c = await createCompany('Receiving Cross Location RBAC');
    // User is WAREHOUSE_MANAGER at storeId, but only STORE_STAFF at warehouseId
    const staffAtWarehouse = await prisma.user.create({
      data: {
        tenantId: c.tenantId,
        email: `cross-loc-staff-${randomUUID()}@test.local`,
        name: 'Cross Location Staff',
      },
    });
    await prisma.userRole.createMany({
      data: [
        { userId: staffAtWarehouse.id, role: 'WAREHOUSE_MANAGER', locationId: c.storeId },
        { userId: staffAtWarehouse.id, role: 'STORE_STAFF', locationId: c.warehouseId },
      ],
    });

    // User is WAREHOUSE_MANAGER at storeId, but only READ_ONLY at warehouseId
    const readOnlyAtWarehouse = await prisma.user.create({
      data: {
        tenantId: c.tenantId,
        email: `cross-loc-ro-${randomUUID()}@test.local`,
        name: 'Cross Location ReadOnly',
      },
    });
    await prisma.userRole.createMany({
      data: [
        { userId: readOnlyAtWarehouse.id, role: 'WAREHOUSE_MANAGER', locationId: c.storeId },
        { userId: readOnlyAtWarehouse.id, role: 'READ_ONLY', locationId: c.warehouseId },
      ],
    });

    const po = await createOpenPo(c, { locationId: c.warehouseId, qtyOrdered: 5 });

    // STORE_STAFF at warehouse cannot create PO at warehouse despite WAREHOUSE_MANAGER at store
    const poAttempt = await api.call('POST', '/api/v1/purchase-orders', {
      userId: staffAtWarehouse.id,
      body: {
        locationId: c.warehouseId,
        poNumber: `PO-${randomUUID().slice(0, 8)}`,
        supplierName: 'Supplier',
        lines: [{ variantId: c.variantId, qtyOrdered: 2 }],
      },
    });
    expect(poAttempt.status).toBe(403);

    // READ_ONLY at warehouse cannot create receipt at warehouse despite WAREHOUSE_MANAGER at store
    const roReceiptAttempt = await api.call('POST', '/api/v1/receipts', {
      userId: readOnlyAtWarehouse.id,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 2, qtyRejected: 0 }],
      },
    });
    expect(roReceiptAttempt.status).toBe(403);

    // Create and submit receipt as admin at warehouse
    const draft = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderLineId: po.lines[0].id, qtyAccepted: 2, qtyRejected: 0 }],
      },
    });
    expect(draft.status).toBe(201);

    // READ_ONLY at warehouse cannot read, delete, or submit warehouse receipt
    expect(
      (await api.call('GET', `/api/v1/receipts/${draft.body.id}`, { userId: readOnlyAtWarehouse.id })).status,
    ).toBe(403);
    expect(
      (await api.call('DELETE', `/api/v1/receipts/${draft.body.id}`, { userId: readOnlyAtWarehouse.id })).status,
    ).toBe(403);
    expect(
      (await api.call('POST', `/api/v1/receipts/${draft.body.id}/submit`, { userId: readOnlyAtWarehouse.id })).status,
    ).toBe(403);

    await api.call('POST', `/api/v1/receipts/${draft.body.id}/submit`, { userId: c.adminId });

    // STORE_STAFF at warehouse cannot approve or reject warehouse receipt
    expect(
      (await api.call('POST', `/api/v1/receipts/${draft.body.id}/approve`, { userId: staffAtWarehouse.id })).status,
    ).toBe(403);
    expect(
      (await api.call('POST', `/api/v1/receipts/${draft.body.id}/reject`, {
        userId: staffAtWarehouse.id,
        body: { reason: 'Unauthorized' },
      })).status,
    ).toBe(403);
  });

  it('returns 409 CONFLICT for concurrent duplicate serial staging, duplicate live serial on approval, and duplicate PO number', async () => {
    const c = await createCompany('Receiving P2002 Conflicts');
    const approverId = await createUserWithRole(c.tenantId, 'WAREHOUSE_MANAGER', c.warehouseId);
    const product = await prisma.product.create({
      data: { tenantId: c.tenantId, name: 'Conflict Serial Item' },
    });
    const serialVariant = await prisma.variant.create({
      data: {
        tenantId: c.tenantId,
        productId: product.id,
        sku: `CONF-${randomUUID().slice(0, 8)}`,
        barcode: `CBC-${randomUUID().slice(0, 10)}`,
        requiresSerial: true,
      },
    });

    // 1. Duplicate PO number -> 409 CONFLICT
    const dupPoNumber = `PO-DUP-${randomUUID().slice(0, 8)}`;
    const po1 = await api.call('POST', '/api/v1/purchase-orders', {
      userId: c.adminId,
      body: {
        locationId: c.warehouseId,
        poNumber: dupPoNumber,
        supplierName: 'Supplier A',
        lines: [{ variantId: serialVariant.id, qtyOrdered: 4 }],
      },
    });
    expect(po1.status).toBe(201);

    const po2 = await api.call('POST', '/api/v1/purchase-orders', {
      userId: c.adminId,
      body: {
        locationId: c.warehouseId,
        poNumber: dupPoNumber,
        supplierName: 'Supplier A',
        lines: [{ variantId: serialVariant.id, qtyOrdered: 4 }],
      },
    });
    expect(po2.status).toBe(409);
    expect(po2.body.error.code).toBe('CONFLICT');

    // 2. Concurrent duplicate serial staging -> 201 and 409 CONFLICT (never 500)
    const sharedSerial = `CONC-SN-${randomUUID().slice(0, 8)}`;
    const [s1, s2] = await Promise.all([
      api.call('POST', '/api/v1/receipts', {
        userId: c.adminId,
        body: {
          purchaseOrderId: po1.body.id,
          lines: [
            {
              purchaseOrderLineId: po1.body.lines[0].id,
              qtyAccepted: 1,
              qtyRejected: 0,
              serialNumbers: [sharedSerial],
            },
          ],
        },
      }),
      api.call('POST', '/api/v1/receipts', {
        userId: c.adminId,
        body: {
          purchaseOrderId: po1.body.id,
          lines: [
            {
              purchaseOrderLineId: po1.body.lines[0].id,
              qtyAccepted: 1,
              qtyRejected: 0,
              serialNumbers: [sharedSerial],
            },
          ],
        },
      }),
    ]);
    const stageStatuses = [s1.status, s2.status].sort();
    expect(stageStatuses).toEqual([201, 409]);
    const stageConflict = s1.status === 409 ? s1 : s2;
    expect(stageConflict.body.error.code).toBe('CONFLICT');

    // 3. Duplicate live serial during approval -> 409 CONFLICT
    const liveConflictSerial = `LIVE-APP-${randomUUID().slice(0, 8)}`;
    const rLive = await api.call('POST', '/api/v1/receipts', {
      userId: c.adminId,
      body: {
        purchaseOrderId: po1.body.id,
        lines: [
          {
            purchaseOrderLineId: po1.body.lines[0].id,
            qtyAccepted: 1,
            qtyRejected: 0,
            serialNumbers: [liveConflictSerial],
          },
        ],
      },
    });
    expect(rLive.status).toBe(201);
    await api.call('POST', `/api/v1/receipts/${rLive.body.id}/submit`, { userId: c.adminId });

    // Simulate a concurrent non-receiving operation inserting the live Serial before approval
    await prisma.serial.create({
      data: {
        tenantId: c.tenantId,
        variantId: serialVariant.id,
        serialNumber: liveConflictSerial,
        status: 'IN_STOCK',
        locationId: c.warehouseId,
      },
    });

    const approveDupLive = await api.call('POST', `/api/v1/receipts/${rLive.body.id}/approve`, {
      userId: approverId,
    });
    expect(approveDupLive.status).toBe(409);
    expect(approveDupLive.body.error.code).toBe('CONFLICT');
  });
});
