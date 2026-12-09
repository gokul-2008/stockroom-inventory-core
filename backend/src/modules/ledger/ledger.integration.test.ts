import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { createCompany } from '../../test/integration/helpers.js';
import { onHand, recordMovement } from './service.js';

afterAll(async () => {
  await prisma.$disconnect();
});

describe('ledger 50 parallel movements (PostgreSQL integration)', () => {
  it('records 50 concurrent movements for one variant and produces an exact on-hand balance', async () => {
    const company = await createCompany('Ledger 50 parallel');
    const runId = randomUUID();
    const quantities = Array.from({ length: 50 }, (_, i) => (i % 5) + 1);
    const expectedSum = quantities.reduce((acc, q) => acc + q, 0);

    const recorded = await Promise.all(
      quantities.map((qty, index) =>
        prisma.$transaction((tx) =>
          recordMovement(tx, {
            tenantId: company.tenantId,
            variantId: company.variantId,
            locationId: company.warehouseId,
            type: 'RECEIPT',
            qty,
            reference: `parallel-50-${runId}`,
            idempotencyKey: `parallel-50-${runId}-${index}`,
            actorId: company.adminId,
          }),
        ),
      ),
    );

    expect(recorded).toHaveLength(50);
    expect(new Set(recorded.map((m) => m.id)).size).toBe(50);
    expect(new Set(recorded.map((m) => m.idempotencyKey)).size).toBe(50);

    const movements = await prisma.stockMovement.findMany({
      where: {
        tenantId: company.tenantId,
        variantId: company.variantId,
        locationId: company.warehouseId,
      },
    });

    expect(movements).toHaveLength(50);

    const persistedSum = movements.reduce((acc, m) => acc + m.qty, 0);
    expect(persistedSum).toBe(expectedSum);

    const finalOnHand = await onHand(
      prisma,
      company.tenantId,
      company.variantId,
      company.warehouseId,
    );
    expect(finalOnHand).toBe(expectedSum);
  });
});
