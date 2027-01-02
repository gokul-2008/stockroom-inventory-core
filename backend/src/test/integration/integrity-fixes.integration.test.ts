// Roberto C Kakui
// Regression tests for integrity and access rules in counts, transfers, serials and locations.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { balance, createCompany, createCounter, seedStock, startServer, type Company, type TestServer, trackSerials } from './helpers.js';

let api: TestServer;

beforeAll(async () => {
  api = await startServer();
});

afterAll(async () => {
  await api.close();
});

/** Opens a count at the store, records 7 against a balance of 10 and submits it. */
async function submittedCountWithVariance(c: Company) {
  const counter = await createCounter(c);
  await seedStock(c, c.storeId, 10);
  const count = await api.call('POST', '/api/counts', { userId: counter, body: { locationId: c.storeId } });
  const line = await api.call('POST', `/api/counts/${count.body.id}/lines`, {
    userId: counter,
    body: { variantId: c.variantId, countedQty: 7 },
  });
  await api.call('POST', `/api/counts/${count.body.id}/submit`, { userId: counter });
  return { countId: count.body.id as string, lineId: line.body.id as string };
}

async function managerAt(c: Company, locationId: string) {
  const user = await prisma.user.create({
    data: { tenantId: c.tenantId, email: `${randomUUID()}@test.local`, name: 'Location manager' },
  });
  await prisma.userRole.create({ data: { userId: user.id, role: 'WAREHOUSE_MANAGER', locationId } });
  return user.id;
}

describe('counts', () => {
  it('approves a variance once when 20 approvals arrive at the same time', async () => {
    const c = await createCompany('Parallel approval');
    const { countId, lineId } = await submittedCountWithVariance(c);

    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        api.call('POST', `/api/counts/${countId}/lines/${lineId}/decision`, {
          userId: c.adminId,
          body: { decision: 'APPROVED', reason: 'MISCOUNT' },
        }),
      ),
    );

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(19);
    const adjustments = await prisma.stockMovement.count({ where: { tenantId: c.tenantId, type: 'ADJUSTMENT' } });
    expect(adjustments).toBe(1);
    expect(await balance(c, c.storeId)).toBe(7);
  });

  it('refuses a variance decision from a manager of another location', async () => {
    const c = await createCompany('Count access');
    const { countId, lineId } = await submittedCountWithVariance(c);
    // Another store: the central warehouse manager may approve shortages anywhere (BRD rule 6).
    const otherStore = await prisma.location.create({
      data: { tenantId: c.tenantId, type: 'STORE', name: 'Other store', code: `ST-${randomUUID().slice(0, 8)}` },
    });
    const otherManager = await managerAt(c, otherStore.id);

    const res = await api.call('POST', `/api/counts/${countId}/lines/${lineId}/decision`, {
      userId: otherManager,
      body: { decision: 'APPROVED', reason: 'MISCOUNT' },
    });

    expect(res.status).toBe(403);
    expect(await balance(c, c.storeId)).toBe(10);
  });

  it('refuses submit and close from a user of another location', async () => {
    const c = await createCompany('Count submit access');
    const count = await api.call('POST', '/api/counts', { userId: c.adminId, body: { locationId: c.storeId } });
    const warehouseManager = await managerAt(c, c.warehouseId);

    const submit = await api.call('POST', `/api/counts/${count.body.id}/submit`, { userId: warehouseManager });
    expect(submit.status).toBe(403);

    await api.call('POST', `/api/counts/${count.body.id}/submit`, { userId: c.adminId });
    const close = await api.call('POST', `/api/counts/${count.body.id}/close`, { userId: warehouseManager });
    expect(close.status).toBe(403);
  });
});

describe('transfers', () => {
  it('rejects the same serial listed twice in one dispatch', async () => {
    const c = await createCompany('Repeated serial');
    await prisma.serial.create({
      data: { tenantId: c.tenantId, variantId: c.variantId, serialNumber: 'IMEI-REPEAT', locationId: c.warehouseId },
    });
    await seedStock(c, c.warehouseId, 5);

    const res = await api.call('POST', '/api/transfers', {
      userId: c.adminId,
      body: {
        fromLocationId: c.warehouseId,
        toLocationId: c.storeId,
        lines: [
          { variantId: c.variantId, qty: 1, serialNumbers: ['IMEI-REPEAT'] },
          { variantId: c.variantId, qty: 1, serialNumbers: ['IMEI-REPEAT'] },
        ],
      },
    });

    expect(res.status).toBe(422);
    expect(await balance(c, c.warehouseId)).toBe(5);
  });
});

describe('serial registration', () => {
  it('registers serials at a location so they can be transferred', async () => {
    const c = await createCompany('Serial at location');
    await trackSerials(c);
    await seedStock(c, c.warehouseId, 1);

    const reg = await api.call('POST', `/api/items/variants/${c.variantId}/serials`, {
      userId: c.adminId,
      body: { serialNumbers: ['IMEI-API-1'], locationId: c.warehouseId },
    });
    expect(reg.status).toBe(201);

    const dispatch = await api.call('POST', '/api/transfers', {
      userId: c.adminId,
      body: {
        fromLocationId: c.warehouseId,
        toLocationId: c.storeId,
        lines: [{ variantId: c.variantId, qty: 1, serialNumbers: ['IMEI-API-1'] }],
      },
    });
    expect(dispatch.status).toBe(201);
  });

  it('rejects a location from another company', async () => {
    const a = await createCompany('Serial company A');
    await trackSerials(a);
    const b = await createCompany('Serial company B');

    const res = await api.call('POST', `/api/items/variants/${a.variantId}/serials`, {
      userId: a.adminId,
      body: { serialNumbers: ['IMEI-CROSS'], locationId: b.warehouseId },
    });

    expect(res.status).toBe(404);
    expect(await prisma.serial.count({ where: { tenantId: a.tenantId } })).toBe(0);
  });

  it('rejects a location the user has no access to', async () => {
    const c = await createCompany('Serial access');
    await trackSerials(c);
    const storeManager = await managerAt(c, c.storeId);

    const res = await api.call('POST', `/api/items/variants/${c.variantId}/serials`, {
      userId: storeManager,
      body: { serialNumbers: [`IMEI-${randomUUID().slice(0, 8)}`], locationId: c.warehouseId },
    });

    expect(res.status).toBe(403);
  });
});

describe('locations', () => {
  it('rejects a parent location from another company', async () => {
    const a = await createCompany('Parent A');
    const b = await createCompany('Parent B');
    await prisma.userRole.create({ data: { userId: a.adminId, role: 'ADMIN', locationId: null } });

    const res = await api.call('POST', '/api/organisation/locations', {
      userId: a.adminId,
      body: { type: 'STORE', name: 'Cross parent', code: `CP-${randomUUID().slice(0, 8)}`, parentId: b.warehouseId },
    });

    expect(res.status).toBe(404);
  });
});
