// Roberto C Kakui
// Concurrency: two operations at the same time on the same stock must not both succeed.
import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { recordMovement } from '../../modules/stock-ledger-bridge/index.js';
import { balance, createCompany, seedStock, startServer, type TestServer } from './helpers.js';

let api: TestServer;

beforeAll(async () => {
  api = await startServer();
});

afterAll(async () => {
  await api.close();
  await prisma.$disconnect();
});

describe('concurrent dispatch', () => {
  it('25 simultaneous dispatches of 1 unit each for 10 units in stock: exactly 10 pass, stock never goes negative', async () => {
    const c = await createCompany('Concurrent dispatch');
    await seedStock(c, c.warehouseId, 10);

    const dispatch = () =>
      api.call('POST', '/api/transfers', {
        userId: c.adminId,
        body: { fromLocationId: c.warehouseId, toLocationId: c.storeId, lines: [{ variantId: c.variantId, qty: 1 }] },
      });

    // Many requests at once, so that the race window is actually exercised.
    const results = await Promise.all(Array.from({ length: 25 }, dispatch));
    const passed = results.filter((r) => r.status === 201).length;
    const refused = results.filter((r) => r.status === 422).length;

    expect(passed).toBe(10);
    expect(refused).toBe(15);
    expect(await balance(c, c.warehouseId)).toBe(0);
  });
});

describe('concurrent receipt', () => {
  it('10 simultaneous receipts of the same transfer: only one is recorded', async () => {
    const c = await createCompany('Concurrent receipt');
    await seedStock(c, c.warehouseId, 5);

    const sent = await api.call('POST', '/api/transfers', {
      userId: c.adminId,
      body: { fromLocationId: c.warehouseId, toLocationId: c.storeId, lines: [{ variantId: c.variantId, qty: 5 }] },
    });
    expect(sent.status).toBe(201);
    const transferId: string = sent.body.id;

    const receive = () => api.call('POST', `/api/transfers/${transferId}/receive`, { userId: c.adminId });
    const results = await Promise.all(Array.from({ length: 10 }, receive));

    expect(results.filter((r) => r.status === 200).length).toBe(1);
    expect(results.filter((r) => r.status === 409).length).toBe(9);

    const receipts = await prisma.stockMovement.count({
      where: { tenantId: c.tenantId, reference: transferId, type: 'TRANSFER_IN' },
    });
    expect(receipts).toBe(1);
    expect(await balance(c, c.storeId)).toBe(5);
  });
});

describe('idempotency key in the ledger bridge', () => {
  it('two movements with the same key at the same time: only one is stored', async () => {
    const c = await createCompany('Idempotency');
    const key = `req-${Date.now()}`;
    const write = () =>
      prisma.$transaction((tx) =>
        recordMovement(tx, {
          tenantId: c.tenantId,
          variantId: c.variantId,
          locationId: c.warehouseId,
          type: 'RECEIPT',
          qty: 4,
          actorId: c.adminId,
          idempotencyKey: key,
        }),
      );

    const results = await Promise.allSettled([write(), write()]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled').length;
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

    expect(fulfilled).toBe(1);
    expect(rejected.length).toBe(1);
    expect(rejected[0].reason.code).toBe('P2002');
    expect(await balance(c, c.warehouseId)).toBe(4);
  });
});

describe('acceptance: 50 parallel stock movements on one item', () => {
  it('50 movements written at the same time on one item and location are all stored and the balance is exact', async () => {
    const c = await createCompany('Fifty movements');
    const writes = Array.from({ length: 50 }, (_, i) =>
      prisma.$transaction((tx) =>
        recordMovement(tx, {
          tenantId: c.tenantId,
          variantId: c.variantId,
          locationId: c.warehouseId,
          type: 'RECEIPT',
          qty: 1,
          actorId: c.adminId,
          idempotencyKey: `fifty-${Date.now()}-${i}`,
        }),
      ),
    );

    const results = await Promise.allSettled(writes);
    expect(results.filter((r) => r.status === 'fulfilled').length).toBe(50);
    expect(await balance(c, c.warehouseId)).toBe(50);
  });

  it('50 simultaneous dispatches of 1 unit on one item with 30 in stock: exactly 30 pass, stock ends at zero', async () => {
    const c = await createCompany('Fifty dispatches');
    await seedStock(c, c.warehouseId, 30);
    const dispatch = () =>
      api.call('POST', '/api/transfers', {
        userId: c.adminId,
        body: { fromLocationId: c.warehouseId, toLocationId: c.storeId, lines: [{ variantId: c.variantId, qty: 1 }] },
      });

    const results = await Promise.all(Array.from({ length: 50 }, dispatch));
    expect(results.filter((r) => r.status === 201).length).toBe(30);
    expect(results.filter((r) => r.status === 422).length).toBe(20);
    expect(await balance(c, c.warehouseId)).toBe(0);
    // Stock is in transit until received, so the store balance is still zero and 30 transfers are dispatched.
    expect(await balance(c, c.storeId)).toBe(0);
    expect(await prisma.transfer.count({ where: { tenantId: c.tenantId, status: 'DISPATCHED' } })).toBe(30);
  });
});
