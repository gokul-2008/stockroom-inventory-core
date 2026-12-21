// Roberto C Kakui
// Transfers in two steps (stock in transit, illegal step changes) and company isolation for stock reads.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { balance, createCompany, seedStock, startServer, type Company, type TestServer } from './helpers.js';

let api: TestServer;

beforeAll(async () => {
  api = await startServer();
});

afterAll(async () => {
  await api.close();
  await prisma.$disconnect();
});

async function dispatch(c: Company, qty: number) {
  return api.call('POST', '/api/transfers', {
    userId: c.adminId,
    body: {
      fromLocationId: c.warehouseId,
      toLocationId: c.storeId,
      lines: [{ variantId: c.variantId, qty }],
    },
  });
}

describe('transfers in two steps', () => {
  it('stock in transit is listed as DISPATCHED and has not reached the destination yet', async () => {
    const c = await createCompany('Transit');
    await seedStock(c, c.warehouseId, 10);

    const sent = await dispatch(c, 4);
    expect(sent.status).toBe(201);

    const transit = await api.call('GET', '/api/transfers?status=DISPATCHED', { userId: c.adminId });
    expect(transit.status).toBe(200);
    expect(transit.body.map((t: { id: string }) => t.id)).toContain(sent.body.id);
    expect(await balance(c, c.warehouseId)).toBe(6);
    expect(await balance(c, c.storeId)).toBe(0);
  });

  it('a received transfer is no longer in transit and stock arrives once', async () => {
    const c = await createCompany('Receive once');
    await seedStock(c, c.warehouseId, 10);
    const sent = await dispatch(c, 4);

    const first = await api.call('POST', `/api/transfers/${sent.body.id}/receive`, { userId: c.adminId });
    expect(first.status).toBe(200);

    const second = await api.call('POST', `/api/transfers/${sent.body.id}/receive`, { userId: c.adminId });
    expect(second.status).toBe(409);

    const transit = await api.call('GET', '/api/transfers?status=DISPATCHED', { userId: c.adminId });
    expect(transit.body.map((t: { id: string }) => t.id)).not.toContain(sent.body.id);
    expect(await balance(c, c.storeId)).toBe(4);
  });

  it('receiving a different quantity than dispatched is refused and stock does not move', async () => {
    const c = await createCompany('Wrong quantity');
    await seedStock(c, c.warehouseId, 10);
    const sent = await dispatch(c, 4);

    const res = await api.call('POST', `/api/transfers/${sent.body.id}/receive`, {
      userId: c.adminId,
      body: { lines: [{ variantId: c.variantId, qtyReceived: 3 }] },
    });

    expect(res.status).toBe(422);
    expect(await balance(c, c.storeId)).toBe(0);
  });
});

describe('stock reads are scoped to the company', () => {
  it('company B cannot read company A stock at A location', async () => {
    const a = await createCompany('Read A');
    const b = await createCompany('Read B');
    await seedStock(a, a.warehouseId, 10);

    const res = await api.call('GET', `/api/ledger/on-hand?locationId=${a.warehouseId}`, { userId: b.adminId });

    expect(res.status).not.toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(a.variantId);
  });
});
