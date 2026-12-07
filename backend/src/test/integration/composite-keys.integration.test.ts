// Roberto C Kakui
// Composite foreign keys: a batch and a movement can only point at records of the same company and variant.
import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { createCompany, type Company } from './helpers.js';

let a: Company;
let b: Company;
let batchA: string;
const uid = () => Math.random().toString(36).slice(2, 10);

beforeAll(async () => {
  a = await createCompany('Keys A');
  b = await createCompany('Keys B');
  const batch = await prisma.batch.create({
    data: { tenantId: a.tenantId, variantId: a.variantId, batchNumber: `K-${uid()}` },
  });
  batchA = batch.id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('batch belongs to its company and variant', () => {
  it('a batch cannot use a variant of another company', async () => {
    await expect(
      prisma.batch.create({ data: { tenantId: a.tenantId, variantId: b.variantId, batchNumber: `X-${uid()}` } }),
    ).rejects.toThrow();
  });

  it('the same batch number is allowed in two companies', async () => {
    const number = `SAME-${uid()}`;
    await prisma.batch.create({ data: { tenantId: a.tenantId, variantId: a.variantId, batchNumber: number } });
    await expect(
      prisma.batch.create({ data: { tenantId: b.tenantId, variantId: b.variantId, batchNumber: number } }),
    ).resolves.toBeTruthy();
  });
});

describe('stock movement uses a batch of its company and variant', () => {
  it('a movement of one company cannot use a variant of another company', async () => {
    await expect(
      prisma.stockMovement.create({
        data: {
          tenantId: b.tenantId,
          variantId: a.variantId,
          locationId: b.warehouseId,
          type: 'RECEIPT',
          qty: 1,
          actorId: b.adminId,
        },
      }),
    ).rejects.toThrow();
  });

  it('a movement cannot use a batch of another company', async () => {
    await expect(
      prisma.stockMovement.create({
        data: {
          tenantId: b.tenantId,
          variantId: b.variantId,
          locationId: b.warehouseId,
          type: 'RECEIPT',
          qty: 1,
          actorId: b.adminId,
          batchId: batchA,
        },
      }),
    ).rejects.toThrow();
  });

  it('a movement cannot use a batch of a different variant of the same company', async () => {
    const other = await prisma.variant.create({
      data: {
        tenantId: a.tenantId,
        productId: (await prisma.product.findFirstOrThrow({ where: { tenantId: a.tenantId } })).id,
        sku: `V-${uid()}`,
        barcode: `VB-${uid()}`,
      },
    });
    await expect(
      prisma.stockMovement.create({
        data: {
          tenantId: a.tenantId,
          variantId: other.id,
          locationId: a.warehouseId,
          type: 'RECEIPT',
          qty: 1,
          actorId: a.adminId,
          batchId: batchA,
        },
      }),
    ).rejects.toThrow();
  });

  it('a movement with the batch, its variant and its company is accepted', async () => {
    await expect(
      prisma.stockMovement.create({
        data: {
          tenantId: a.tenantId,
          variantId: a.variantId,
          locationId: a.warehouseId,
          type: 'RECEIPT',
          qty: 2,
          actorId: a.adminId,
          batchId: batchA,
        },
      }),
    ).resolves.toBeTruthy();
  });

  it('a movement without a batch is still accepted', async () => {
    await expect(
      prisma.stockMovement.create({
        data: { tenantId: a.tenantId, variantId: a.variantId, locationId: a.warehouseId, type: 'RECEIPT', qty: 1, actorId: a.adminId },
      }),
    ).resolves.toBeTruthy();
  });
});
