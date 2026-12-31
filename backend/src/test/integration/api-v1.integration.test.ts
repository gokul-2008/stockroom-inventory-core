// Rc2 Kakui
// Fixed addresses from the BRD, Annexure A.3: the platform calls these on the live system.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { hashPassword } from '../../modules/auth/password.js';
import { balance, type Company, createCompany, createCounter, seedStock, startServer, type TestServer } from './helpers.js';

let api: TestServer;

beforeAll(async () => {
  api = await startServer();
});

afterAll(async () => {
  await api.close();
});

async function submittedCount(c: Company, countedQty: number) {
  const counter = await createCounter(c);
  await seedStock(c, c.storeId, 10);
  const count = await api.call('POST', '/api/v1/counts', { userId: counter, body: { locationId: c.storeId } });
  const id = count.body.id as string;
  await api.call('POST', `/api/v1/counts/${id}/lines`, {
    userId: counter,
    body: { variantId: c.variantId, countedQty },
  });
  await api.call('POST', `/api/v1/counts/${id}/submit`, { userId: counter });
  return id;
}

describe('/api/v1 fixed addresses', () => {
  it('answers the health check without a login', async () => {
    const res = await api.call('GET', '/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('signs in', async () => {
    const c = await createCompany('V1 login');
    const email = `v1-${randomUUID()}@test.local`;
    await prisma.user.create({
      data: { tenantId: c.tenantId, email, name: 'V1 user', passwordHash: await hashPassword('v1-password-1') },
    });

    const res = await api.call('POST', '/api/v1/auth/login', { body: { email, password: 'v1-password-1' } });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
  });

  it('asks for a login on everything else', async () => {
    const res = await api.call('GET', '/api/v1/products?search=phone');
    expect(res.status).toBe(401);
  });

  it('searches items by name, code and the last five digits of a serial, inside the company only', async () => {
    const c = await createCompany('V1 search');
    const other = await createCompany('V1 search other');
    const variant = await prisma.variant.findUniqueOrThrow({ where: { id: c.variantId } });
    await prisma.serial.create({
      data: { tenantId: c.tenantId, variantId: c.variantId, serialNumber: '356938035643809' },
    });

    const search = (term: string, userId = c.adminId) =>
      api.call('GET', `/api/v1/products?search=${encodeURIComponent(term)}`, { userId });
    const ids = (body: { id: string }[]) => body.map((p) => p.id);

    for (const term of ['phone', variant.sku, variant.barcode, '356938035643809', '43809']) {
      const res = await search(term);
      expect(res.status).toBe(200);
      expect(ids(res.body)).toEqual([variant.productId]);
    }
    expect((await search('no such item')).body).toEqual([]);
    expect((await search('43809', other.adminId)).body).toEqual([]);
  });

  it('dispatches and receives a transfer', async () => {
    const c = await createCompany('V1 transfer');
    await seedStock(c, c.warehouseId, 5);

    const sent = await api.call('POST', '/api/v1/transfers', {
      userId: c.adminId,
      body: {
        fromLocationId: c.warehouseId,
        toLocationId: c.storeId,
        lines: [{ variantId: c.variantId, qty: 2 }],
      },
    });
    expect(sent.status).toBe(201);

    const received = await api.call('POST', `/api/v1/transfers/${sent.body.id}/receive`, {
      userId: c.adminId,
    });
    expect(received.status).toBe(200);
    expect(await balance(c, c.storeId)).toBe(2);
  });

  it('approves every pending difference of a count', async () => {
    const c = await createCompany('V1 approve');
    const id = await submittedCount(c, 7);

    const res = await api.call('POST', `/api/v1/counts/${id}/approve`, { userId: c.adminId, body: { reason: 'MISCOUNT' } });

    expect(res.status).toBe(200);
    expect(res.body.lines).toEqual([expect.objectContaining({ variance: -3, varianceStatus: 'APPROVED' })]);
    expect(await balance(c, c.storeId)).toBe(7);
  });

  it('adjusts stock once when 20 approvals arrive at the same time', async () => {
    const c = await createCompany('V1 approve parallel');
    const id = await submittedCount(c, 7);

    const results = await Promise.all(
      Array.from({ length: 20 }, () => api.call('POST', `/api/v1/counts/${id}/approve`, { userId: c.adminId, body: { reason: 'MISCOUNT' } })),
    );

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(19);
    expect(await balance(c, c.storeId)).toBe(7);
  });

  it('does not let another company approve a count', async () => {
    const c = await createCompany('V1 approve owner');
    const other = await createCompany('V1 approve outsider');
    const id = await submittedCount(c, 7);

    const res = await api.call('POST', `/api/v1/counts/${id}/approve`, { userId: other.adminId, body: { reason: 'MISCOUNT' } });

    expect(res.status).toBe(404);
    expect(await balance(c, c.storeId)).toBe(10);
  });
});
