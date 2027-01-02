// Roberto C Kakui
// Checks for two concerns raised on PR #15: concurrent count submit/close, and access for users with several roles.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { type Company, createCompany, createCounter, seedStock, startServer, type TestServer } from './helpers.js';

let api: TestServer;

beforeAll(async () => {
  api = await startServer();
});

afterAll(async () => {
  await api.close();
});

/** Opens a count at the store, records 7 against a balance of 10 (variance -3) and leaves it OPEN. */
async function openCountWithVariance(c: Company, countedQty = 7) {
  const counter = await createCounter(c);
  await seedStock(c, c.storeId, 10);
  const count = await api.call('POST', '/api/counts', { userId: counter, body: { locationId: c.storeId } });
  const line = await api.call('POST', `/api/counts/${count.body.id}/lines`, {
    userId: counter,
    body: { variantId: c.variantId, countedQty },
  });
  return { countId: count.body.id as string, lineId: line.body.id as string };
}

async function userWithRoles(c: Company, roles: { role: 'ADMIN' | 'WAREHOUSE_MANAGER' | 'PICKER'; locationId: string | null }[]) {
  const user = await prisma.user.create({
    data: { tenantId: c.tenantId, email: `${randomUUID()}@test.local`, name: 'Multi-role user' },
  });
  for (const r of roles) {
    await prisma.userRole.create({ data: { userId: user.id, role: r.role, locationId: r.locationId } });
  }
  return user.id;
}

describe('count submit and close under concurrency (PR #15 concern 1)', () => {
  it('submits a count once when 20 submits arrive at the same time', async () => {
    const c = await createCompany('Parallel submit');
    const { countId } = await openCountWithVariance(c);

    const results = await Promise.all(
      Array.from({ length: 20 }, () => api.call('POST', `/api/counts/${countId}/submit`, { userId: c.adminId })),
    );

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(19);
  });

  it('closes a count once when 20 closes arrive at the same time', async () => {
    const c = await createCompany('Parallel close');
    const { countId, lineId } = await openCountWithVariance(c);
    await api.call('POST', `/api/counts/${countId}/submit`, { userId: await createCounter(c) });
    await api.call('POST', `/api/counts/${countId}/lines/${lineId}/decision`, {
      userId: c.adminId,
      body: { decision: 'REJECTED' },
    });

    const results = await Promise.all(
      Array.from({ length: 20 }, () => api.call('POST', `/api/counts/${countId}/close`, { userId: c.adminId })),
    );

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(19);
  });
});

describe('access for users with several roles (PR #15 concern 2)', () => {
  it('a manager of the warehouse who is only a picker in the store cannot decide variances in the store', async () => {
    const c = await createCompany('Mixed roles');
    // Extra units (13 against 10): a shortage would be the central store's to approve (BRD rule 6).
    const { countId, lineId } = await openCountWithVariance(c, 13);
    await api.call('POST', `/api/counts/${countId}/submit`, { userId: await createCounter(c) });
    const mixed = await userWithRoles(c, [
      { role: 'WAREHOUSE_MANAGER', locationId: c.warehouseId },
      { role: 'PICKER', locationId: c.storeId },
    ]);

    const res = await api.call('POST', `/api/counts/${countId}/lines/${lineId}/decision`, {
      userId: mixed,
      body: { decision: 'APPROVED', reason: 'MISCOUNT' },
    });

    expect(res.status).toBe(403);
    expect(await prisma.stockMovement.count({ where: { tenantId: c.tenantId, type: 'ADJUSTMENT' } })).toBe(0);
  });

  it('an admin scoped to the store cannot decide variances in the warehouse', async () => {
    const c = await createCompany('Scoped admin');
    await seedStock(c, c.warehouseId, 10);
    const scopedAdmin = await userWithRoles(c, [{ role: 'ADMIN', locationId: c.storeId }]);

    // A submitted count at the warehouse with one pending variance, decided by an admin who only has the store.
    const warehouseCount = await prisma.stockCount.create({
      data: { tenantId: c.tenantId, locationId: c.warehouseId, status: 'SUBMITTED' },
    });
    const warehouseLine = await prisma.countLine.create({
      data: {
        countId: warehouseCount.id,
        variantId: c.variantId,
        expectedQty: 10,
        countedQty: 7,
        variance: -3,
        varianceStatus: 'PENDING',
      },
    });

    const res = await api.call('POST', `/api/counts/${warehouseCount.id}/lines/${warehouseLine.id}/decision`, {
      userId: scopedAdmin,
      body: { decision: 'APPROVED', reason: 'MISCOUNT' },
    });

    expect(res.status).toBe(403);
  });
});
