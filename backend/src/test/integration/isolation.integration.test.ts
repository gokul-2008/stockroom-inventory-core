// Roberto C Kakui
// Tenant isolation: a company must never see or change another company's data.
import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { balance, createCompany, seedStock, startServer, type Company, type TestServer } from './helpers.js';

let api: TestServer;
let a: Company;
let b: Company;
let transferA: string;

beforeAll(async () => {
  api = await startServer();
  a = await createCompany('Company A');
  b = await createCompany('Company B');
  await seedStock(a, a.warehouseId, 10);
  const sent = await api.call('POST', '/api/transfers', {
    userId: a.adminId,
    body: { fromLocationId: a.warehouseId, toLocationId: a.storeId, lines: [{ variantId: a.variantId, qty: 4 }] },
  });
  expect(sent.status).toBe(201);
  transferA = sent.body.id;
});

afterAll(async () => {
  await api.close();
  await prisma.$disconnect();
});

describe('tenant isolation', () => {
  it('a transfer list only shows the company own transfers', async () => {
    const res = await api.call('GET', '/api/transfers', { userId: b.adminId });
    expect(res.status).toBe(200);
    const ids = res.body.map((t: { id: string }) => t.id);
    expect(ids).not.toContain(transferA);
  });

  it('dispatching from another company location is refused with 404 and nothing is created', async () => {
    const before = await prisma.transfer.count({ where: { tenantId: b.tenantId } });
    const res = await api.call('POST', '/api/transfers', {
      userId: b.adminId,
      body: { fromLocationId: a.warehouseId, toLocationId: b.storeId, lines: [{ variantId: b.variantId, qty: 1 }] },
    });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(await prisma.transfer.count({ where: { tenantId: b.tenantId } })).toBe(before);
  });

  it('dispatching another company variant is refused with 404', async () => {
    const res = await api.call('POST', '/api/transfers', {
      userId: b.adminId,
      body: { fromLocationId: b.warehouseId, toLocationId: b.storeId, lines: [{ variantId: a.variantId, qty: 1 }] },
    });
    expect(res.status).toBe(404);
  });

  it('receiving another company transfer is refused with 404 and its stock does not move', async () => {
    const storeBefore = await balance(a, a.storeId);
    const res = await api.call('POST', `/api/transfers/${transferA}/receive`, { userId: b.adminId });
    expect(res.status).toBe(404);
    expect(await balance(a, a.storeId)).toBe(storeBefore);
  });

  it('the product catalogue only lists the company own products', async () => {
    const res = await api.call('GET', '/api/items/products', { userId: b.adminId });
    expect(res.status).toBe(200);
    const variantIds = res.body.flatMap((p: { variants: { id: string }[] }) => p.variants.map((v) => v.id));
    expect(variantIds).not.toContain(a.variantId);
    expect(variantIds).toContain(b.variantId);
  });

  it('a stock count cannot be opened on another company location', async () => {
    const res = await api.call('POST', '/api/counts', {
      userId: b.adminId,
      body: { locationId: a.warehouseId },
    });
    expect(res.status).not.toBe(201);
    expect(await prisma.stockCount.count({ where: { tenantId: b.tenantId, locationId: a.warehouseId } })).toBe(0);
  });

  it('company A stock is unchanged after all attempts from company B', async () => {
    expect(await balance(a, a.warehouseId)).toBe(6);
    expect(await balance(a, a.storeId)).toBe(0);
  });
});
