// Rc2 Kakui
// BRD R31-R33 and acceptance point 2: a demo unit cannot be sold as new by any route.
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

async function unitAtStore(c: Company) {
  const serialNumber = `SN-${randomUUID()}`;
  await seedStock(c, c.storeId, 1);
  await prisma.serial.create({
    data: { tenantId: c.tenantId, variantId: c.variantId, serialNumber, locationId: c.storeId },
  });
  return serialNumber;
}

async function userAt(c: Company, role: 'ADMIN' | 'WAREHOUSE_MANAGER' | 'STORE_STAFF', locationId: string) {
  const user = await prisma.user.create({
    data: { tenantId: c.tenantId, email: `${randomUUID()}@test.local`, name: role },
  });
  await prisma.userRole.create({ data: { userId: user.id, role, locationId } });
  return user.id;
}

const act = (serial: string, action: string, userId: string, body?: unknown) =>
  api.call('POST', `/api/serials/${serial}/${action}`, { userId, body });
const sell = (serial: string, userId: string) => act(serial, 'sell', userId, { billNumber: 'B-100' });
const find = (tenantId: string, serialNumber: string) =>
  prisma.serial.findUniqueOrThrow({ where: { tenantId_serialNumber: { tenantId, serialNumber } } });

describe('demo units', () => {
  it('are marked by the store manager, not by store staff', async () => {
    const c = await createCompany('Demo mark');
    const serial = await unitAtStore(c);
    const staff = await userAt(c, 'STORE_STAFF', c.storeId);
    const manager = await userAt(c, 'WAREHOUSE_MANAGER', c.storeId);

    expect((await act(serial, 'demo', staff)).status).toBe(403);
    expect((await act(serial, 'demo', manager)).status).toBe(200);
    expect((await find(c.tenantId, serial)).condition).toBe('DEMO');
    expect((await act(serial, 'demo', manager)).status).toBe(409);
  });

  it('cannot be sold, through the API or straight in the database', async () => {
    const c = await createCompany('Demo no sale');
    const serial = await unitAtStore(c);
    await act(serial, 'demo', c.adminId);

    expect((await sell(serial, c.adminId)).status).toBe(409);
    expect(await balance(c, c.storeId)).toBe(1);
    await expect(
      prisma.serial.update({
        where: { tenantId_serialNumber: { tenantId: c.tenantId, serialNumber: serial } },
        data: { status: 'SOLD' },
      }),
    ).rejects.toThrow();
  });

  it('can be sold as open box after an administrator converts it with a reason', async () => {
    const c = await createCompany('Demo open box');
    const serial = await unitAtStore(c);
    const manager = await userAt(c, 'WAREHOUSE_MANAGER', c.storeId);
    const admin = await userAt(c, 'ADMIN', c.storeId);
    await act(serial, 'demo', manager);

    expect((await act(serial, 'open-box', manager, { reason: 'Old model' })).status).toBe(403);
    expect((await act(serial, 'open-box', admin, {})).status).toBe(400);
    expect((await act(serial, 'open-box', admin, { reason: 'Old model' })).status).toBe(200);
    const sold = await sell(serial, admin);

    expect(sold.status).toBe(200);
    expect(sold.body).toMatchObject({ status: 'SOLD', condition: 'OPEN_BOX' });
    const events = await prisma.serialEvent.findMany({
      where: { serial: { tenantId: c.tenantId } },
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((e) => [e.type, e.actorId, e.reason])).toEqual([
      ['MARKED_DEMO', manager, null],
      ['CONVERTED_OPEN_BOX', admin, 'Old model'],
      ['SOLD', admin, 'B-100'],
    ]);
  });

  it('sells one unit once when 50 sales arrive at the same time', async () => {
    const c = await createCompany('Parallel sale');
    const serial = await unitAtStore(c);
    await seedStock(c, c.storeId, 5);

    const results = await Promise.all(Array.from({ length: 50 }, () => sell(serial, c.adminId)));

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(49);
    expect(await balance(c, c.storeId)).toBe(5);
  });

  it("are not reachable from another company", async () => {
    const c = await createCompany('Demo owner');
    const other = await createCompany('Demo outsider');
    const serial = await unitAtStore(c);

    expect((await sell(serial, other.adminId)).status).toBe(404);
    expect((await act(serial, 'demo', other.adminId)).status).toBe(404);
  });

  it('do not count as sellable stock', async () => {
    const c = await createCompany('Demo sellable');
    const serial = await unitAtStore(c);
    await seedStock(c, c.storeId, 2);
    await act(serial, 'demo', c.adminId);
    const variant = await prisma.variant.findUniqueOrThrow({ where: { id: c.variantId } });

    const res = await api.call('GET', `/api/v1/stock?productId=${variant.productId}`, { userId: c.adminId });

    const store = res.body.sites.find((s: any) => s.locationId === c.storeId);
    expect(store).toMatchObject({ onHand: 3, demo: 1, sellable: 2 });
  });
});
