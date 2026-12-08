import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../middleware/auth.js';
import { HttpError } from '../../utils/errors.js';
import {
  lockVariants,
  onHand,
  recordMovement,
  recordMovements,
  resolveAccessibleLocations,
} from './service.js';
import type { MovementInput, Tx } from './types.js';
import { validateMovementInput } from './validation.js';

function createMockTx(overrides?: {
  variantExists?: boolean;
  locationExists?: boolean;
  batchRecord?: { id: string; tenantId: string; variantId: string } | null;
  onHandQty?: number;
}) {
  const queryCalls: string[] = [];
  const createCalls: unknown[] = [];

  const tx = {
    $queryRaw: vi.fn(async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      queryCalls.push(String(values[0]));
      return [];
    }),
    variant: {
      findFirst: vi.fn(async () =>
        overrides?.variantExists === false ? null : { id: 'var-1' },
      ),
    },
    location: {
      findFirst: vi.fn(async () =>
        overrides?.locationExists === false ? null : { id: 'loc-1' },
      ),
    },
    batch: {
      findFirst: vi.fn(
        async (args: { where: { id: string; tenantId: string; variantId: string } }) => {
          const rec =
            overrides?.batchRecord === undefined
              ? { id: 'batch-1', tenantId: 'tenant-1', variantId: 'var-1' }
              : overrides.batchRecord;
          if (
            !rec ||
            rec.id !== args.where.id ||
            rec.tenantId !== args.where.tenantId ||
            rec.variantId !== args.where.variantId
          ) {
            return null;
          }
          return { id: rec.id };
        },
      ),
    },
    stockMovement: {
      aggregate: vi.fn(async () => ({
        _sum: { qty: overrides?.onHandQty ?? null },
      })),
      create: vi.fn(async (args: { data: unknown }) => {
        createCalls.push(args.data);
        return { id: 'mov-1', ...(args.data as Record<string, unknown>) };
      }),
    },
  };

  return { tx: tx as unknown as Tx, queryCalls, createCalls };
}

const baseInput: MovementInput = {
  tenantId: 'tenant-1',
  variantId: 'var-1',
  locationId: 'loc-1',
  type: 'RECEIPT',
  qty: 10,
  reference: 'PO-100',
  actorId: 'user-1',
};

describe('ledger validation (unit)', () => {
  it('rejects zero quantity for all movement types including ADJUSTMENT', () => {
    expect(() => validateMovementInput({ ...baseInput, qty: 0 })).toThrow(HttpError);
    expect(() =>
      validateMovementInput({ ...baseInput, type: 'ADJUSTMENT', qty: 0 }),
    ).toThrow(HttpError);
  });

  it('rejects non-integer quantities', () => {
    expect(() => validateMovementInput({ ...baseInput, qty: 1.5 })).toThrow(HttpError);
  });

  it('enforces positive quantities for RECEIPT, TRANSFER_IN, and RETURN', () => {
    for (const type of ['RECEIPT', 'TRANSFER_IN', 'RETURN'] as const) {
      expect(() => validateMovementInput({ ...baseInput, type, qty: -2 })).toThrow(
        HttpError,
      );
    }
  });

  it('enforces negative quantities for TRANSFER_OUT and SALE', () => {
    for (const type of ['TRANSFER_OUT', 'SALE'] as const) {
      expect(() => validateMovementInput({ ...baseInput, type, qty: 2 })).toThrow(
        HttpError,
      );
    }
  });

  it('allows both positive and negative quantities for ADJUSTMENT', () => {
    expect(() =>
      validateMovementInput({ ...baseInput, type: 'ADJUSTMENT', qty: 5 }),
    ).not.toThrow();
    expect(() =>
      validateMovementInput({ ...baseInput, type: 'ADJUSTMENT', qty: -5 }),
    ).not.toThrow();
  });
});

describe('ledger locking & recording (unit)', () => {
  it('locks variants in deterministic sorted order without duplicates', async () => {
    const { tx, queryCalls } = createMockTx();
    await lockVariants(tx, ['var-c', 'var-a', 'var-b', 'var-a']);
    expect(queryCalls).toEqual(['var-a', 'var-b', 'var-c']);
  });

  it('locks the variant for positive movements as well as negative movements', async () => {
    const pos = createMockTx();
    await recordMovement(pos.tx, { ...baseInput, type: 'RECEIPT', qty: 5 });
    expect(pos.queryCalls).toEqual(['var-1']);
    expect(pos.createCalls).toHaveLength(1);

    const neg = createMockTx({ onHandQty: 10 });
    await recordMovement(neg.tx, { ...baseInput, type: 'TRANSFER_OUT', qty: -4 });
    expect(neg.queryCalls).toEqual(['var-1']);
    expect(neg.createCalls).toHaveLength(1);
  });

  it('rejects cross-tenant or missing Variant and Location', async () => {
    const missingVariant = createMockTx({ variantExists: false });
    await expect(recordMovement(missingVariant.tx, baseInput)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });

    const missingLocation = createMockTx({ locationExists: false });
    await expect(recordMovement(missingLocation.tx, baseInput)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it('prevents outbound movement when stock would go negative', async () => {
    const { tx, createCalls } = createMockTx({ onHandQty: 3 });
    await expect(
      recordMovement(tx, { ...baseInput, type: 'TRANSFER_OUT', qty: -5 }),
    ).rejects.toMatchObject({
      status: 422,
      code: 'UNPROCESSABLE_ENTITY',
    });
    expect(createCalls).toHaveLength(0);
  });

  it('returns 0 from onHand when no movements exist', async () => {
    const { tx } = createMockTx({ onHandQty: undefined });
    await expect(onHand(tx, 'tenant-1', 'var-1', 'loc-1')).resolves.toBe(0);
  });

  it('locks all variants in sorted order before recording multiple movements', async () => {
    const { tx, queryCalls, createCalls } = createMockTx({ onHandQty: 10 });
    await recordMovements(tx, [
      { ...baseInput, variantId: 'var-z', qty: 2 },
      { ...baseInput, variantId: 'var-a', qty: 3 },
    ]);
    expect(queryCalls).toEqual(['var-a', 'var-z']);
    expect(createCalls).toHaveLength(2);
  });
});

describe('ledger batch and idempotencyKey support (unit)', () => {
  it('validates Batch ownership using tenantId and variantId and passes batchId to stockMovement.create', async () => {
    const { tx, createCalls } = createMockTx({
      batchRecord: { id: 'batch-1', tenantId: 'tenant-1', variantId: 'var-1' },
    });

    await recordMovement(tx, {
      ...baseInput,
      batchId: 'batch-1',
    });

    expect(createCalls).toHaveLength(1);
    expect(createCalls[0]).toMatchObject({
      tenantId: 'tenant-1',
      variantId: 'var-1',
      batchId: 'batch-1',
    });
  });

  it('rejects Batch belonging to a different tenant (tenantId mismatch)', async () => {
    const { tx, createCalls } = createMockTx({
      batchRecord: { id: 'batch-1', tenantId: 'tenant-other', variantId: 'var-1' },
    });

    await expect(
      recordMovement(tx, { ...baseInput, batchId: 'batch-1' }),
    ).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Batch not found',
    });
    expect(createCalls).toHaveLength(0);
  });

  it('rejects Batch belonging to a different variant', async () => {
    const { tx, createCalls } = createMockTx({
      batchRecord: { id: 'batch-1', tenantId: 'tenant-1', variantId: 'var-other' },
    });

    await expect(
      recordMovement(tx, { ...baseInput, batchId: 'batch-1' }),
    ).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Batch not found',
    });
    expect(createCalls).toHaveLength(0);
  });

  it('rejects missing Batch', async () => {
    const { tx, createCalls } = createMockTx({ batchRecord: null });

    await expect(
      recordMovement(tx, { ...baseInput, batchId: 'batch-missing' }),
    ).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Batch not found',
    });
    expect(createCalls).toHaveLength(0);
  });

  it('passes idempotencyKey to stockMovement.create', async () => {
    const { tx, createCalls } = createMockTx();

    await recordMovement(tx, {
      ...baseInput,
      idempotencyKey: 'idem-key-123',
    });

    expect(createCalls).toHaveLength(1);
    expect(createCalls[0]).toMatchObject({
      tenantId: 'tenant-1',
      idempotencyKey: 'idem-key-123',
    });
  });
});

describe('ledger location access control (unit)', () => {
  const restrictedUser: AuthUser = {
    id: 'u-1',
    tenantId: 'tenant-1',
    isPlatformAdmin: false,
    roles: [{ role: 'STORE_STAFF', locationId: 'loc-1' }],
  };

  const adminUser: AuthUser = {
    id: 'u-2',
    tenantId: 'tenant-1',
    isPlatformAdmin: false,
    roles: [{ role: 'ADMIN', locationId: null }],
  };

  it('forbids restricted users from querying an unassigned location', () => {
    expect(() => resolveAccessibleLocations(restrictedUser, 'loc-2')).toThrowError(
      HttpError,
    );
  });

  it('scopes restricted users to only their assigned locations when locationId is omitted', () => {
    expect(resolveAccessibleLocations(restrictedUser)).toEqual(['loc-1']);
  });

  it('allows unrestricted users to query across all tenant locations', () => {
    expect(resolveAccessibleLocations(adminUser)).toBeNull();
    expect(resolveAccessibleLocations(adminUser, 'loc-2')).toEqual(['loc-2']);
  });
});
