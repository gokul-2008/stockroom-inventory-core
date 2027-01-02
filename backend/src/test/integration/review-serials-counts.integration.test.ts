// Rc2 Kakui
// Review points: serial tracking per variant, count visibility by site, repeated approvals,
// changing a unit by any of its numbers, and numbers registered at the same moment.
import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { balance, type Company, createCompany, createCounter, seedStock, startServer, type TestServer } from './helpers.js';

let api: TestServer;

beforeAll(async () => {
  api = await startServer();
});

afterAll(async () => {
  await api.close();
});

function imei() {
  const body = Array.from({ length: 14 }, () => randomInt(10));
  const sum = body.reduce((total, d, i) => total + (i % 2 ? ((d * 2) % 10) + Math.floor(d / 5) : d), 0);
  return body.join('') + ((10 - (sum % 10)) % 10);
}

const register = (c: Company, variantId: string, body: unknown) =>
  api.call('POST', `/api/items/variants/${variantId}/serials`, { userId: c.adminId, body });

const track = (c: Company, variantId: string, requiresSerial: boolean) =>
  api.call('PATCH', `/api/items/variants/${variantId}`, { userId: c.adminId, body: { requiresSerial } });

async function trackedCompany(label: string) {
  const c = await createCompany(label);
  expect((await track(c, c.variantId, true)).status).toBe(200);
  return c;
}

describe('serial tracking is set per variant', () => {
  it('refuses serials until the variant requires them', async () => {
    const c = await createCompany('Tracking off');
    expect((await register(c, c.variantId, { serialNumbers: ['A-1'] })).status).toBe(422);
    await track(c, c.variantId, true);
    expect((await register(c, c.variantId, { serialNumbers: ['A-1'] })).status).toBe(201);
  });

  it('can be chosen when the model is created', async () => {
    const c = await createCompany('Tracking new');
    const res = await api.call('POST', '/api/items/products', {
      userId: c.adminId,
      body: { name: 'Nova', variants: [{ sku: `S-${randomUUID()}`, barcode: `B-${randomUUID()}`, requiresSerial: true }] },
    });
    expect(res.body.variants[0].requiresSerial).toBe(true);
  });

  it('cannot be switched off while units are registered', async () => {
    const c = await trackedCompany('Tracking locked');
    await register(c, c.variantId, { serialNumbers: ['B-1'] });
    expect((await track(c, c.variantId, false)).status).toBe(409);
  });
});

async function manager(c: Company, locationId: string) {
  const user = await prisma.user.create({
    data: { tenantId: c.tenantId, email: `${randomUUID()}@test.local`, name: 'manager' },
  });
  await prisma.userRole.create({ data: { userId: user.id, role: 'WAREHOUSE_MANAGER', locationId } });
  return user.id;
}

async function submitted(c: Company, locationId: string, countedQty: number) {
  const counter = await createCounter(c);
  await seedStock(c, locationId, 10);
  const count = await api.call('POST', '/api/counts', { userId: counter, body: { locationId } });
  const line = await api.call('POST', `/api/counts/${count.body.id}/lines`, {
    userId: counter,
    body: { variantId: c.variantId, countedQty },
  });
  await api.call('POST', `/api/counts/${count.body.id}/submit`, { userId: counter });
  return { countId: count.body.id as string, lineId: line.body.id as string };
}

const listed = async (userId: string) =>
  (await api.call('GET', '/api/counts', { userId })).body.map((x: { id: string }) => x.id).sort();

describe('count visibility', () => {
  it('is limited to the sites the manager runs, except for the central store', async () => {
    const c = await createCompany('Visibility');
    const other = await prisma.location.create({
      data: { tenantId: c.tenantId, type: 'STORE', name: 'Other', code: `ST-${randomUUID().slice(0, 8)}` },
    });
    const mine = await submitted(c, c.storeId, 8);
    const theirs = await submitted(c, other.id, 8);

    expect(await listed(await manager(c, c.storeId))).toEqual([mine.countId]);
    expect(await listed(await manager(c, c.warehouseId))).toEqual([mine.countId, theirs.countId].sort());
  });

  it('needs line by line approval when a store manager cannot approve the shortage', async () => {
    const c = await createCompany('Mixed');
    const { countId } = await submitted(c, c.storeId, 8);
    const res = await api.call('POST', `/api/counts/${countId}/approve`, {
      userId: await manager(c, c.storeId),
      body: { reason: 'MISCOUNT' },
    });
    expect(res.status).toBe(403);
    expect(await balance(c, c.storeId)).toBe(10);
  });
});

describe('a repeated approval', () => {
  const headers = () => ({ 'idempotency-key': `key-${randomUUID()}` });

  it('of the whole count is reported as a duplicate', async () => {
    const c = await createCompany('Repeat whole');
    const { countId } = await submitted(c, c.storeId, 8);
    const call = { userId: c.adminId, body: { reason: 'MISCOUNT' }, headers: headers() };
    expect((await api.call('POST', `/api/counts/${countId}/approve`, call)).status).toBe(200);
    const again = await api.call('POST', `/api/counts/${countId}/approve`, call);
    expect(JSON.stringify(again.body)).toContain('DUPLICATE_REQUEST');
    expect(await balance(c, c.storeId)).toBe(8);
  });

  it('of one line is reported as a duplicate', async () => {
    const c = await createCompany('Repeat line');
    const { countId, lineId } = await submitted(c, c.storeId, 8);
    const url = `/api/counts/${countId}/lines/${lineId}/decision`;
    const call = { userId: c.adminId, body: { decision: 'APPROVED', reason: 'MISCOUNT' }, headers: headers() };
    expect((await api.call('POST', url, call)).status).toBe(200);
    expect(JSON.stringify((await api.call('POST', url, call)).body)).toContain('DUPLICATE_REQUEST');
  });
});

describe('a unit addressed by another of its numbers', () => {
  async function unit(c: Company, makerSerial: string) {
    const numbers = { serialNumber: imei(), imei2: imei(), makerSerial };
    await register(c, c.variantId, { units: [numbers], locationId: c.storeId });
    return numbers;
  }

  it('can be changed by second IMEI or maker serial', async () => {
    const c = await trackedCompany('Other numbers');
    const first = await unit(c, 'MK-1');
    const second = await unit(c, 'MK-2');
    const demo = (value: string) => api.call('POST', `/api/serials/${value}/demo`, { userId: c.adminId });
    expect((await demo(first.imei2)).status).toBe(200);
    expect((await demo(second.makerSerial)).status).toBe(200);
  });

  it('is refused when two units share the maker serial', async () => {
    const c = await trackedCompany('Shared maker');
    await unit(c, 'SAME');
    await unit(c, 'SAME');
    expect((await api.call('GET', '/api/serials/SAME', { userId: c.adminId })).status).toBe(409);
    expect((await api.call('POST', '/api/serials/SAME/demo', { userId: c.adminId })).status).toBe(409);
  });
});

describe('the same number registered at the same moment', () => {
  it('is accepted once, as first serial or second IMEI', async () => {
    const c = await trackedCompany('Race');
    const results = await Promise.all(
      Array.from({ length: 8 }, async () => {
        const shared = imei();
        const pair = await Promise.all([
          register(c, c.variantId, { serialNumbers: [shared] }),
          register(c, c.variantId, { units: [{ serialNumber: imei(), imei2: shared }] }),
        ]);
        return pair.map((r) => r.status).sort();
      }),
    );
    expect(results).toEqual(Array.from({ length: 8 }, () => [201, 409]));
  });
});
