import { prisma } from '../../config/prisma.js';
import { type AuthUser, canAccessLocation } from '../../middleware/auth.js';
import { forbidden, notFound, unprocessable } from '../../utils/errors.js';
import type {
  MovementHistoryQuery,
  MovementInput,
  OnHandQuery,
  StockBalance,
  Tx,
} from './types.js';
import { validateMovementInput } from './validation.js';

/**
 * Acquires PostgreSQL row-level locks on Variant rows in a deterministic sorted order
 * to prevent concurrent race conditions and reduce deadlock risk.
 */
export async function lockVariants(tx: Tx, variantIds: string[]): Promise<void> {
  const sorted = [...new Set(variantIds)].sort();
  for (const id of sorted) {
    await tx.$queryRaw`SELECT id FROM "Variant" WHERE id = ${id} FOR UPDATE`;
  }
}

async function assertTenantEntities(
  tx: Tx,
  tenantId: string,
  variantId: string,
  locationId: string,
  batchId?: string,
): Promise<void> {
  const [variant, location, batch] = await Promise.all([
    tx.variant.findFirst({ where: { id: variantId, tenantId }, select: { id: true } }),
    tx.location.findFirst({ where: { id: locationId, tenantId }, select: { id: true } }),
    batchId
      ? tx.batch.findFirst({
          where: { id: batchId, companyId: tenantId, variantId },
          select: { id: true },
        })
      : Promise.resolve({ id: 'unused' }),
  ]);

  if (!variant) throw notFound('Variant');
  if (!location) throw notFound('Location');
  if (batchId && !batch) throw notFound('Batch');
}

/**
 * Returns the stock-on-hand balance for a variant at a location by summing movements.
 */
export async function onHand(
  tx: Tx | typeof prisma,
  tenantId: string,
  variantId: string,
  locationId: string,
): Promise<number> {
  const agg = await tx.stockMovement.aggregate({
    where: { tenantId, variantId, locationId },
    _sum: { qty: true },
  });
  return agg._sum.qty ?? 0;
}

async function recordSingleValidatedMovement(tx: Tx, input: MovementInput) {
  await assertTenantEntities(tx, input.tenantId, input.variantId, input.locationId, input.batchId);

  if (input.qty < 0) {
    const available = await onHand(tx, input.tenantId, input.variantId, input.locationId);
    if (available + input.qty < 0) {
      throw unprocessable(
        `Insufficient stock: available ${available}, requested ${Math.abs(input.qty)}`,
        { variantId: input.variantId, locationId: input.locationId, available },
      );
    }
  }

  return tx.stockMovement.create({
    data: {
      tenantId: input.tenantId,
      variantId: input.variantId,
      locationId: input.locationId,
      type: input.type,
      qty: input.qty,
      reference: input.reference,
      batchId: input.batchId,
      idempotencyKey: input.idempotencyKey,
      actorId: input.actorId,
    },
  });
}

/**
 * Records a single immutable stock movement inside the caller's transaction.
 */
export async function recordMovement(tx: Tx, input: MovementInput) {
  validateMovementInput(input);
  await lockVariants(tx, [input.variantId]);
  return recordSingleValidatedMovement(tx, input);
}

/**
 * Records multiple immutable stock movements inside the caller's transaction,
 * locking all referenced variants in deterministic sorted order first.
 */
export async function recordMovements(tx: Tx, inputs: MovementInput[]) {
  if (inputs.length === 0) return [];

  for (const input of inputs) {
    validateMovementInput(input);
  }

  await lockVariants(
    tx,
    inputs.map((i) => i.variantId),
  );

  const created = [];
  for (const input of inputs) {
    created.push(await recordSingleValidatedMovement(tx, input));
  }
  return created;
}

/**
 * Resolves which locations an authenticated user is allowed to query.
 * Returns null when the user has tenant-wide access and no specific locationId was requested.
 */
export function resolveAccessibleLocations(
  user: AuthUser,
  requestedLocationId?: string,
): string[] | null {
  if (requestedLocationId) {
    if (!canAccessLocation(user, requestedLocationId)) {
      throw forbidden('No access to this location');
    }
    return [requestedLocationId];
  }

  const hasUnrestrictedAccess = user.roles.some(
    (r) => r.role === 'ADMIN' || r.locationId === null,
  );
  if (hasUnrestrictedAccess) {
    return null;
  }

  const assigned = [
    ...new Set(
      user.roles.map((r) => r.locationId).filter((id): id is string => id !== null),
    ),
  ];

  if (assigned.length === 0) {
    throw forbidden('No location access assigned');
  }

  return assigned;
}

/**
 * Returns aggregated stock balances for a location, enforcing tenant and location access.
 */
export async function getLocationStock(
  user: AuthUser,
  query: OnHandQuery,
): Promise<StockBalance[]> {
  resolveAccessibleLocations(user, query.locationId);

  const location = await prisma.location.findFirst({
    where: { id: query.locationId, tenantId: user.tenantId },
    select: { id: true },
  });
  if (!location) throw notFound('Location');

  const rows = await prisma.stockMovement.groupBy({
    by: ['variantId', 'locationId'],
    where: {
      tenantId: user.tenantId,
      locationId: query.locationId,
      ...(query.variantId ? { variantId: query.variantId } : {}),
    },
    _sum: { qty: true },
  });

  return rows.map((row) => ({
    variantId: row.variantId,
    locationId: row.locationId,
    qty: row._sum.qty ?? 0,
  }));
}

/**
 * Returns paginated immutable movement history scoped to the user's tenant and accessible locations.
 */
export async function getMovementHistory(user: AuthUser, query: MovementHistoryQuery) {
  const allowedLocations = resolveAccessibleLocations(user, query.locationId);

  const locationFilter = allowedLocations
    ? allowedLocations.length === 1
      ? allowedLocations[0]
      : { in: allowedLocations }
    : undefined;

  const where = {
    tenantId: user.tenantId,
    ...(locationFilter ? { locationId: locationFilter } : {}),
    ...(query.variantId ? { variantId: query.variantId } : {}),
    ...(query.type ? { type: query.type } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.stockMovement.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      skip: query.offset,
    }),
    prisma.stockMovement.count({ where }),
  ]);

  return {
    items,
    total,
    limit: query.limit,
    offset: query.offset,
  };
}
