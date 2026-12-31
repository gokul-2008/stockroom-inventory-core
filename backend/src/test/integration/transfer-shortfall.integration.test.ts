// Rc2 Kakui
// BRD R20 and rule 5: the destination records what arrived; a shortfall needs a reason and stays
// visible until the destination manager closes it with a note.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { balance, type Company, createCompany, seedStock, startServer, type TestServer } from './helpers.js';

let api: TestServer;

beforeAll(async () => {
  api = await startServer();
});

afterAll(async () => {
  await api.close();
});

async function dispatch(c: Company, qty: number, serialNumbers?: string[]) {
  await seedStock(c, c.warehouseId, qty);
  const res = await api.call('POST', '/api/transfers', {
    userId: c.adminId,
    body: {
      fromLocationId: c.warehouseId,
      toLocationId: c.storeId,
      lines: [{ variantId: c.variantId, qty, serialNumbers }],
    },
  });
  return res.body.id as string;
}

const receive = (c: Company, id: string, body: unknown, userId = c.adminId) =>
  api.call('POST', `/api/transfers/${id}/receive`, { userId, body });

const openShortfalls = async (c: Company) =>
  (await api.call('GET', '/api/transfers?shortfall=open', { userId: c.adminId })).body.map((t: any) => t.id);

describe('transfer shortfall', () => {
  it('needs a reason', async () => {
    const c = await createCompany('Short no reason');
    const id = await dispatch(c, 5);

    const res = await receive(c, id, { lines: [{ variantId: c.variantId, qtyReceived: 3 }] });

    expect(res.status).toBe(422);
    expect(await balance(c, c.storeId)).toBe(0);
  });

  it('adds only what arrived and stays visible until closed with a note', async () => {
    const c = await createCompany('Short recorded');
    const id = await dispatch(c, 5);

    const res = await receive(c, id, {
      lines: [{ variantId: c.variantId, qtyReceived: 3 }],
      shortfallReason: 'Two boxes not in the van',
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'RECEIVED', shortfallReason: 'Two boxes not in the van' });
    expect(res.body.lines[0]).toMatchObject({ qtyDispatched: 5, qtyReceived: 3 });
    expect(await balance(c, c.storeId)).toBe(3);
    expect(await openShortfalls(c)).toEqual([id]);

    const variant = await prisma.variant.findUniqueOrThrow({ where: { id: c.variantId } });
    const stock = await api.call('GET', `/api/v1/stock?productId=${variant.productId}`, { userId: c.adminId });
    expect(stock.body.shortfall).toBe(2);

    const close = (body: unknown) =>
      api.call('POST', `/api/transfers/${id}/close-shortfall`, { userId: c.adminId, body });
    expect((await close({})).status).toBe(400);
    expect((await close({ note: 'Driver confirmed the loss' })).status).toBe(200);
    expect((await close({ note: 'again' })).status).toBe(409);
    expect(await openShortfalls(c)).toEqual([]);
  });

  it('refuses more than was dispatched', async () => {
    const c = await createCompany('Short too many');
    const id = await dispatch(c, 2);

    const res = await receive(c, id, { lines: [{ variantId: c.variantId, qtyReceived: 3 }] });

    expect(res.status).toBe(422);
  });

  it('can only be closed by a manager of the destination', async () => {
    const c = await createCompany('Short close access');
    const id = await dispatch(c, 2);
    await receive(c, id, { lines: [{ variantId: c.variantId, qtyReceived: 0 }], shortfallReason: 'Nothing arrived' });
    const elsewhere = await prisma.user.create({
      data: { tenantId: c.tenantId, email: `${randomUUID()}@test.local`, name: 'Other manager' },
    });
    await prisma.userRole.create({
      data: { userId: elsewhere.id, role: 'WAREHOUSE_MANAGER', locationId: c.warehouseId },
    });

    const res = await api.call('POST', `/api/transfers/${id}/close-shortfall`, {
      userId: elsewhere.id,
      body: { note: 'not mine' },
    });

    expect(res.status).toBe(403);
  });

  it('keeps a missing serial in transit and places only the ones that arrived', async () => {
    const c = await createCompany('Short serial');
    const serials = [`A-${randomUUID()}`, `B-${randomUUID()}`];
    for (const serialNumber of serials) {
      await prisma.serial.create({
        data: { tenantId: c.tenantId, variantId: c.variantId, serialNumber, locationId: c.warehouseId },
      });
    }
    const id = await dispatch(c, 2, serials);
    const line = { variantId: c.variantId, qtyReceived: 1 };

    const unnamed = await receive(c, id, { lines: [line], shortfallReason: 'One missing' });
    expect(unnamed.status).toBe(422);
    const wrong = await receive(c, id, { lines: [{ ...line, serialNumbers: ['other'] }], shortfallReason: 'x' });
    expect(wrong.status).toBe(422);

    const res = await receive(c, id, {
      lines: [{ ...line, serialNumbers: [serials[0]] }],
      shortfallReason: 'One missing',
    });
    expect(res.status).toBe(200);

    const after = await prisma.serial.findMany({
      where: { tenantId: c.tenantId },
      orderBy: { serialNumber: 'asc' },
    });
    expect(after[0]).toMatchObject({ status: 'IN_STOCK', locationId: c.storeId });
    expect(after[1]).toMatchObject({ status: 'IN_TRANSIT', locationId: null });
  });
});
