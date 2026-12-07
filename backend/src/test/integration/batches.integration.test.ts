// Roberto C Kakui
// Batches (lots): creation, duplicates, expiry ordering, and company isolation.
import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { createCompany, startServer, type Company, type TestServer } from './helpers.js';

let api: TestServer;
let company: Company;
let other: Company;
let pickerId: string;

const days = (n: number) => new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString();

beforeAll(async () => {
  api = await startServer();
  company = await createCompany('Batches');
  other = await createCompany('Batches other');
  const picker = await prisma.user.create({
    data: { tenantId: company.tenantId, email: `picker-${Date.now()}@test.local`, name: 'Picker' },
  });
  await prisma.userRole.create({ data: { userId: picker.id, role: 'PICKER', locationId: null } });
  pickerId = picker.id;
});

afterAll(async () => {
  await api.close();
  await prisma.$disconnect();
});

describe('creating batches', () => {
  it('creates a batch for a variant of the company', async () => {
    const res = await api.call('POST', '/api/items/batches', {
      userId: company.adminId,
      body: { variantId: company.variantId, batchNumber: 'L-100', expiresAt: days(30) },
    });
    expect(res.status).toBe(201);
    expect(res.body.companyId).toBe(company.tenantId);
    expect(res.body.batchNumber).toBe('L-100');
  });

  it('the same batch number for the same variant returns 409 DUPLICATE_RECORD', async () => {
    const body = { variantId: company.variantId, batchNumber: 'L-DUP' };
    const first = await api.call('POST', '/api/items/batches', { userId: company.adminId, body });
    const second = await api.call('POST', '/api/items/batches', { userId: company.adminId, body });
    expect(first.status).toBe(201);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('DUPLICATE_RECORD');
  });

  it('expiry before receipt is refused with 400', async () => {
    const res = await api.call('POST', '/api/items/batches', {
      userId: company.adminId,
      body: { variantId: company.variantId, batchNumber: 'L-BAD', receivedAt: days(10), expiresAt: days(5) },
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('a variant of another company is refused with 404', async () => {
    const res = await api.call('POST', '/api/items/batches', {
      userId: company.adminId,
      body: { variantId: other.variantId, batchNumber: 'L-X' },
    });
    expect(res.status).toBe(404);
  });

  it('a picker (no batch permission) is refused with 403', async () => {
    const res = await api.call('POST', '/api/items/batches', {
      userId: pickerId,
      body: { variantId: company.variantId, batchNumber: 'L-PICK' },
    });
    expect(res.status).toBe(403);
  });
});

describe('listing and reading batches', () => {
  it('lists batches earliest expiry first, batches without expiry last', async () => {
    const variant = await prisma.variant.create({
      data: { tenantId: company.tenantId, productId: (await prisma.product.findFirst({ where: { tenantId: company.tenantId } }))!.id, sku: `FEFO-${Date.now()}`, barcode: `FB-${Date.now()}` },
    });
    const path = '/api/items/batches';
    for (const b of [
      { batchNumber: 'LATE', expiresAt: days(90) },
      { batchNumber: 'SOON', expiresAt: days(5) },
      { batchNumber: 'NONE' },
    ]) {
      await api.call('POST', path, { userId: company.adminId, body: { variantId: variant.id, ...b } });
    }
    const res = await api.call('GET', `${path}?variantId=${variant.id}`, { userId: company.adminId });
    expect(res.status).toBe(200);
    expect(res.body.map((b: { batchNumber: string }) => b.batchNumber)).toEqual(['SOON', 'LATE', 'NONE']);
  });

  it('a company does not see another company batches', async () => {
    const created = await api.call('POST', '/api/items/batches', {
      userId: other.adminId,
      body: { variantId: other.variantId, batchNumber: 'OTHER-ONLY' },
    });
    const list = await api.call('GET', '/api/items/batches', { userId: company.adminId });
    expect(list.body.map((b: { id: string }) => b.id)).not.toContain(created.body.id);
  });

  it('reading another company batch by id returns 404', async () => {
    const created = await api.call('POST', '/api/items/batches', {
      userId: other.adminId,
      body: { variantId: other.variantId, batchNumber: 'OTHER-READ' },
    });
    const res = await api.call('GET', `/api/items/batches/${created.body.id}`, { userId: company.adminId });
    expect(res.status).toBe(404);
  });
});
