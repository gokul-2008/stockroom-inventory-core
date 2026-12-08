// Roberto C Kakui
// Idempotency-Key through the API: a repeated request must not move stock twice.
import { describe, expect, it, afterAll, beforeAll } from 'vitest';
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

function dispatch(c: Company, qty: number, key?: string) {
  return api.call('POST', '/api/transfers', {
    userId: c.adminId,
    headers: key ? { 'idempotency-key': key } : {},
    body: { fromLocationId: c.warehouseId, toLocationId: c.storeId, lines: [{ variantId: c.variantId, qty }] },
  });
}

const newKey = () => `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

describe('Idempotency-Key on dispatch', () => {
  it('the same request sent twice moves stock once; the second answer is 409 DUPLICATE_REQUEST', async () => {
    const c = await createCompany('Idem repeat');
    await seedStock(c, c.warehouseId, 10);
    const key = newKey();

    const first = await dispatch(c, 3, key);
    const second = await dispatch(c, 3, key);

    expect(first.status).toBe(201);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('DUPLICATE_REQUEST');
    expect(await balance(c, c.warehouseId)).toBe(7);
    expect(await prisma.transfer.count({ where: { tenantId: c.tenantId } })).toBe(1);
  });

  it('five simultaneous copies of one request: one passes, four are refused', async () => {
    const c = await createCompany('Idem concurrent');
    await seedStock(c, c.warehouseId, 10);
    const key = newKey();

    const results = await Promise.all(Array.from({ length: 5 }, () => dispatch(c, 2, key)));

    expect(results.filter((r) => r.status === 201).length).toBe(1);
    expect(results.filter((r) => r.status === 409).length).toBe(4);
    expect(await balance(c, c.warehouseId)).toBe(8);
    expect(await prisma.transfer.count({ where: { tenantId: c.tenantId } })).toBe(1);
  });

  it('different keys are different requests: both pass', async () => {
    const c = await createCompany('Idem different');
    await seedStock(c, c.warehouseId, 10);
    expect((await dispatch(c, 1, newKey())).status).toBe(201);
    expect((await dispatch(c, 1, newKey())).status).toBe(201);
    expect(await balance(c, c.warehouseId)).toBe(8);
  });

  it('the same key in two different companies does not clash', async () => {
    const a = await createCompany('Idem A');
    const b = await createCompany('Idem B');
    await seedStock(a, a.warehouseId, 5);
    await seedStock(b, b.warehouseId, 5);
    const key = newKey();
    expect((await dispatch(a, 1, key)).status).toBe(201);
    expect((await dispatch(b, 1, key)).status).toBe(201);
  });

  it('requests without a key keep working as before', async () => {
    const c = await createCompany('Idem none');
    await seedStock(c, c.warehouseId, 5);
    expect((await dispatch(c, 1)).status).toBe(201);
    expect((await dispatch(c, 1)).status).toBe(201);
  });

  it('a malformed key is refused with 400 before anything is written', async () => {
    const c = await createCompany('Idem bad key');
    await seedStock(c, c.warehouseId, 5);
    const res = await dispatch(c, 1, 'short');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await balance(c, c.warehouseId)).toBe(5);
  });
});

describe('Idempotency-Key on receipt', () => {
  it('a repeated receipt with the same key is refused and stock arrives once', async () => {
    const c = await createCompany('Idem receipt');
    await seedStock(c, c.warehouseId, 4);
    const sent = await dispatch(c, 4);
    const key = newKey();
    const path = `/api/transfers/${sent.body.id}/receive`;

    const first = await api.call('POST', path, { userId: c.adminId, headers: { 'idempotency-key': key } });
    const second = await api.call('POST', path, { userId: c.adminId, headers: { 'idempotency-key': key } });

    expect(first.status).toBe(200);
    expect(second.status).toBe(409);
    expect(await balance(c, c.storeId)).toBe(4);
  });
});
