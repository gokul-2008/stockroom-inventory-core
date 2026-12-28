// Roberto C Kakui
// Item codes (variant SKU) are unique within a company, and the same code may exist in another company.
import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { createCompany, type Company } from './helpers.js';

let a: Company;
let b: Company;
let productA: string;
let productB: string;
const uid = () => Math.random().toString(36).slice(2, 10);

beforeAll(async () => {
  a = await createCompany('Code A');
  b = await createCompany('Code B');
  productA = (await prisma.product.findFirstOrThrow({ where: { tenantId: a.tenantId } })).id;
  productB = (await prisma.product.findFirstOrThrow({ where: { tenantId: b.tenantId } })).id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('item codes are unique within each company', () => {
  it('two items with the same code in one company fail with a unique error', async () => {
    const sku = `DUP-${uid()}`;
    await prisma.variant.create({
      data: { tenantId: a.tenantId, productId: productA, sku, barcode: `BC-${uid()}` },
    });
    await expect(
      prisma.variant.create({
        data: { tenantId: a.tenantId, productId: productA, sku, barcode: `BC-${uid()}` },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('the same item code in two different companies succeeds', async () => {
    const sku = `SHARED-${uid()}`;
    await prisma.variant.create({
      data: { tenantId: a.tenantId, productId: productA, sku, barcode: `BC-${uid()}` },
    });
    const inB = await prisma.variant.create({
      data: { tenantId: b.tenantId, productId: productB, sku, barcode: `BC-${uid()}` },
    });
    expect(inB.sku).toBe(sku);
  });
});
