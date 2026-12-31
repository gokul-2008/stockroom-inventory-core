// Rc2 Kakui
// GET /api/v1/stock?productId= : stock by site with what is on the way (BRD Annexure A.3, R2, R19).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { createCompany, seedStock, startServer, type TestServer } from './helpers.js';

let api: TestServer;

beforeAll(async () => {
  api = await startServer();
});

afterAll(async () => {
  await api.close();
});

async function productOf(variantId: string) {
  return (await prisma.variant.findUniqueOrThrow({ where: { id: variantId } })).productId;
}

describe('GET /api/v1/stock', () => {
  it('shows stock by site and counts dispatched units as in transit, not at either site', async () => {
    const c = await createCompany('V1 stock');
    const productId = await productOf(c.variantId);
    await seedStock(c, c.warehouseId, 5);
    const sent = await api.call('POST', '/api/v1/transfers', {
      userId: c.adminId,
      body: {
        fromLocationId: c.warehouseId,
        toLocationId: c.storeId,
        lines: [{ variantId: c.variantId, qty: 2 }],
      },
    });
    const get = () => api.call('GET', `/api/v1/stock?productId=${productId}`, { userId: c.adminId });
    const site = (body: any, id: string) => body.sites.find((s: any) => s.locationId === id);

    const travelling = await get();
    expect(travelling.status).toBe(200);
    expect(travelling.body.inTransit).toBe(2);
    expect(site(travelling.body, c.warehouseId)).toMatchObject({ onHand: 3, incoming: 0 });
    expect(site(travelling.body, c.storeId)).toMatchObject({ onHand: 0, incoming: 2 });

    await api.call('POST', `/api/v1/transfers/${sent.body.id}/receive`, { userId: c.adminId });

    const arrived = await get();
    expect(arrived.body.inTransit).toBe(0);
    expect(site(arrived.body, c.storeId)).toMatchObject({ onHand: 2, incoming: 0 });
  });

  it('lets a user of one store see the stock of the other sites', async () => {
    const c = await createCompany('V1 stock store user');
    await seedStock(c, c.warehouseId, 4);
    const user = await prisma.user.create({
      data: { tenantId: c.tenantId, email: `staff-${c.tenantId}@test.local`, name: 'Store staff' },
    });
    await prisma.userRole.create({ data: { userId: user.id, role: 'STORE_STAFF', locationId: c.storeId } });

    const res = await api.call('GET', `/api/v1/stock?productId=${await productOf(c.variantId)}`, { userId: user.id });

    expect(res.status).toBe(200);
    expect(res.body.sites).toEqual(
      expect.arrayContaining([expect.objectContaining({ locationId: c.warehouseId, onHand: 4 })]),
    );
  });

  it("answers not found for another company's item", async () => {
    const c = await createCompany('V1 stock owner');
    const other = await createCompany('V1 stock outsider');
    await seedStock(c, c.warehouseId, 4);

    const res = await api.call('GET', `/api/v1/stock?productId=${await productOf(c.variantId)}`, {
      userId: other.adminId,
    });

    expect(res.status).toBe(404);
  });

  it('refuses a request without productId', async () => {
    const c = await createCompany('V1 stock no id');
    const res = await api.call('GET', '/api/v1/stock', { userId: c.adminId });
    expect(res.status).toBe(400);
  });
});
