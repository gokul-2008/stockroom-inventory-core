// Roberto C Kakui
// Country of origin on products (default) and batches (actual lot).
import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { createCompany, startServer, type Company, type TestServer } from './helpers.js';

let api: TestServer;
let c: Company;
const uid = () => Math.random().toString(36).slice(2, 10);

beforeAll(async () => {
  api = await startServer();
  c = await createCompany('Country');
});

afterAll(async () => {
  await api.close();
  await prisma.$disconnect();
});

function createProduct(countryOfOrigin?: string) {
  return api.call('POST', '/api/items/products', {
    userId: c.adminId,
    body: {
      name: 'Imported phone',
      ...(countryOfOrigin !== undefined ? { countryOfOrigin } : {}),
      variants: [{ sku: `CO-${uid()}`, barcode: `CB-${uid()}` }],
    },
  });
}

describe('country of origin', () => {
  it('a product stores its default origin, normalised to upper case', async () => {
    const res = await createProduct('cn');
    expect(res.status).toBe(201);
    expect(res.body.countryOfOrigin).toBe('CN');
  });

  it('an unknown or non-country code is refused with 400', async () => {
    for (const code of ['XX', 'EU', 'Brazil']) {
      const res = await createProduct(code);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('the origin is optional', async () => {
    const res = await createProduct();
    expect(res.status).toBe(201);
    expect(res.body.countryOfOrigin).toBeNull();
  });

  it('a product origin can be updated', async () => {
    const created = await createProduct('CN');
    const res = await api.call('PATCH', `/api/items/products/${created.body.id}`, {
      userId: c.adminId,
      body: { countryOfOrigin: 'BR' },
    });
    expect(res.status).toBe(200);
    expect(res.body.countryOfOrigin).toBe('BR');
  });

  it('a batch records the actual origin of the lot', async () => {
    const res = await api.call('POST', '/api/items/batches', {
      userId: c.adminId,
      body: { variantId: c.variantId, batchNumber: `IN-${uid()}`, countryOfOrigin: 'in' },
    });
    expect(res.status).toBe(201);
    expect(res.body.countryOfOrigin).toBe('IN');
  });

  it('a batch with an invalid origin is refused with 400', async () => {
    const res = await api.call('POST', '/api/items/batches', {
      userId: c.adminId,
      body: { variantId: c.variantId, batchNumber: `ZZ-${uid()}`, countryOfOrigin: 'ZZ' },
    });
    expect(res.status).toBe(400);
  });
});
