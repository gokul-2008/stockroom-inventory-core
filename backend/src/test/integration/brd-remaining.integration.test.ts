// Rc2 Kakui
// BRD: IMEI rules, model master fields (R5, R6, R8), adjustment reasons (rule 9) and part counts (R23).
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

/** A random 15-digit number whose last digit is the correct Luhn check digit. */
function imei() {
  const body = Array.from({ length: 14 }, () => randomInt(10));
  const sum = body.reduce((total, d, i) => total + (i % 2 ? ((d * 2) % 10) + Math.floor(d / 5) : d), 0);
  return body.join('') + ((10 - (sum % 10)) % 10);
}
const wrongCheckDigit = (value: string) => value.slice(0, 14) + ((Number(value[14]) + 1) % 10);

async function model(c: Company, extra: Record<string, unknown> = {}) {
  const res = await api.call('POST', '/api/items/products', {
    userId: c.adminId,
    body: {
      name: 'Nova 5',
      brand: 'Acme',
      category: 'MOBILE',
      hsn: '85171300',
      mrp: 18999.5,
      variants: [{ sku: `S-${randomUUID()}`, barcode: `B-${randomUUID()}`, requiresSerial: true }],
      ...extra,
    },
  });
  expect(res.status).toBe(201);
  return { productId: res.body.id as string, variantId: res.body.variants[0].id as string, body: res.body };
}

const register = (c: Company, variantId: string, body: unknown) =>
  api.call('POST', `/api/items/variants/${variantId}/serials`, { userId: c.adminId, body });

describe('IMEI', () => {
  it('holds a mobile unit whose check digit is wrong, and registers nothing', async () => {
    const c = await createCompany('Imei check');
    const { variantId } = await model(c);
    const good = imei();
    const res = await register(c, variantId, { serialNumbers: [good, wrongCheckDigit(imei())] });
    expect(res.status).toBe(422);
    expect(await prisma.serial.count({ where: { tenantId: c.tenantId } })).toBe(0);
  });

  it('stores the second IMEI and the maker serial, and finds the unit by either', async () => {
    const c = await createCompany('Imei second');
    const { variantId, productId } = await model(c);
    const unit = { serialNumber: imei(), imei2: imei(), makerSerial: `MK-${randomUUID()}` };
    expect((await register(c, variantId, { units: [unit] })).status).toBe(201);

    for (const value of [unit.imei2, unit.makerSerial]) {
      const found = await api.call('GET', `/api/v1/products?search=${value}`, { userId: c.adminId });
      expect(found.body.map((p: { id: string }) => p.id)).toEqual([productId]);
    }
  });

  it('refuses a number already used as the second IMEI of another unit', async () => {
    const c = await createCompany('Imei dup');
    const { variantId } = await model(c);
    const second = imei();
    await register(c, variantId, { units: [{ serialNumber: imei(), imei2: second }] });
    expect((await register(c, variantId, { serialNumbers: [second] })).status).toBe(409);
  });
});

describe('unit lookup', () => {
  it('shows a unit by its second IMEI, only inside its company', async () => {
    const c = await createCompany('Lookup');
    const other = await createCompany('Lookup other');
    const { variantId } = await model(c);
    const unit = { serialNumber: imei(), imei2: imei() };
    await register(c, variantId, { units: [unit], locationId: c.storeId });

    const res = await api.call('GET', `/api/serials/${unit.imei2}`, { userId: c.adminId });
    expect(res.body).toMatchObject({ serialNumber: unit.serialNumber, condition: 'SEALED', locationName: 'Store', model: 'Nova 5' });
    expect((await api.call('GET', `/api/serials/${unit.imei2}`, { userId: other.adminId })).status).toBe(404);
  });
});

describe('model master', () => {
  it('keeps brand, category, HSN and MRP, and can be marked discontinued', async () => {
    const c = await createCompany('Model fields');
    const { productId, body } = await model(c);
    expect(body).toMatchObject({ brand: 'Acme', category: 'MOBILE', hsn: '85171300', mrp: '18999.5' });

    const res = await api.call('PATCH', `/api/items/products/${productId}`, {
      userId: c.adminId,
      body: { discontinued: true },
    });
    expect(res.body).toMatchObject({ discontinued: true, brand: 'Acme', category: 'MOBILE' });
  });

  it('does not take serials for a quantity-tracked model', async () => {
    const c = await createCompany('Quantity tracked');
    const { variantId } = await model(c, { category: 'ACCESSORY', variants: [{ sku: `S-${randomUUID()}`, barcode: `B-${randomUUID()}` }] });
    expect((await register(c, variantId, { serialNumbers: ['ABC-1'] })).status).toBe(422);
  });
});

async function submittedCount(c: Company, countedQty: number) {
  const counter = await createCounter(c);
  await seedStock(c, c.storeId, 10);
  const count = await api.call('POST', '/api/counts', { userId: counter, body: { locationId: c.storeId } });
  const countId = count.body.id as string;
  const line = await api.call('POST', `/api/counts/${countId}/lines`, {
    userId: counter,
    body: { variantId: c.variantId, countedQty },
  });
  await api.call('POST', `/api/counts/${countId}/submit`, { userId: counter });
  return { countId, lineId: line.body.id as string };
}

describe('adjustment reasons (rule 9)', () => {
  it('are required to approve a difference, and OTHER needs a note', async () => {
    const c = await createCompany('Reasons');
    const { countId, lineId } = await submittedCount(c, 8);
    const decide = (body: object) =>
      api.call('POST', `/api/counts/${countId}/lines/${lineId}/decision`, {
        userId: c.adminId,
        body: { decision: 'APPROVED', ...body },
      });

    expect((await decide({})).status).toBe(400);
    expect((await decide({ reason: 'BECAUSE' })).status).toBe(400);
    expect((await decide({ reason: 'OTHER' })).status).toBe(400);
    expect(await balance(c, c.storeId)).toBe(10);

    const ok = await decide({ reason: 'OTHER', note: 'Box found open' });
    expect(ok.body).toMatchObject({ reason: 'OTHER', reasonNote: 'Box found open' });
    expect(await balance(c, c.storeId)).toBe(8);
  });

  it('are recorded on every line when the whole count is approved', async () => {
    const c = await createCompany('Reasons whole');
    const { countId } = await submittedCount(c, 8);
    const url = `/api/v1/counts/${countId}/approve`;
    expect((await api.call('POST', url, { userId: c.adminId })).status).toBe(400);

    const res = await api.call('POST', url, { userId: c.adminId, body: { reason: 'DAMAGED' } });
    expect(res.status).toBe(200);
    expect(res.body.lines[0].reason).toBe('DAMAGED');
  });
});

describe('counting part of a store (R23)', () => {
  it('accepts only items of the chosen group', async () => {
    const c = await createCompany('Part count');
    const phone = await model(c);
    const cable = await model(c, { name: 'Cable', category: 'ACCESSORY' });
    const count = await api.call('POST', '/api/counts', {
      userId: c.adminId,
      body: { locationId: c.storeId, category: 'MOBILE', brand: 'acme' },
    });
    expect(count.body).toMatchObject({ scopeCategory: 'MOBILE', scopeBrand: 'acme' });

    const line = (variantId: string) =>
      api.call('POST', `/api/counts/${count.body.id}/lines`, { userId: c.adminId, body: { variantId, countedQty: 0 } });
    expect((await line(phone.variantId)).status).toBe(200);
    expect((await line(cable.variantId)).status).toBe(409);
  });
});

describe('counts waiting for approval', () => {
  it('are listed with their differences to managers only', async () => {
    const c = await createCompany('Count list');
    const { countId } = await submittedCount(c, 8);
    const picker = await prisma.user.create({
      data: { tenantId: c.tenantId, email: `${randomUUID()}@test.local`, name: 'picker' },
    });
    await prisma.userRole.create({ data: { userId: picker.id, role: 'PICKER', locationId: c.storeId } });

    const res = await api.call('GET', '/api/counts?status=SUBMITTED', { userId: c.adminId });
    expect(res.body.map((x: { id: string }) => x.id)).toEqual([countId]);
    expect(res.body[0].lines[0]).toMatchObject({ variance: -2 });
    expect((await api.call('GET', '/api/counts?status=SUBMITTED', { userId: picker.id })).status).toBe(403);
  });
});

describe('the approval list (R24)', () => {
  it('leaves out a count the reviewer took part in', async () => {
    const c = await createCompany('Own count');
    await seedStock(c, c.storeId, 10);
    const count = await api.call('POST', '/api/counts', { userId: c.adminId, body: { locationId: c.storeId } });
    await api.call('POST', `/api/counts/${count.body.id}/lines`, {
      userId: c.adminId,
      body: { variantId: c.variantId, countedQty: 8 },
    });
    await api.call('POST', `/api/counts/${count.body.id}/submit`, { userId: c.adminId });

    expect((await api.call('GET', '/api/counts', { userId: c.adminId })).body).toEqual([]);
  });
});
