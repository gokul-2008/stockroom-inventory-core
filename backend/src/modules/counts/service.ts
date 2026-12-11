// Roberto C Kakui
// Cycle count: records actual quantities, compares them with the system and requires manager approval
// before any stock adjustment is created.
import { prisma } from '../../config/prisma.js';
import { type AuthUser, canAccessLocation } from '../../middleware/auth.js';
import { conflict, forbidden, notFound, unprocessable } from '../../utils/errors.js';
import { onHand, recordMovement } from '../stock-ledger-bridge/index.js';
import { movementKey, type IdempotencyOptions } from '../../utils/idempotency.js';
import { computeVariance, initialVarianceStatus } from './variance.js';

/** Loads a count of the user's company and checks the user may work at its location. */
async function getCountForUser(user: AuthUser, countId: string) {
  const count = await prisma.stockCount.findFirst({ where: { id: countId, tenantId: user.tenantId } });
  if (!count) throw notFound('Count');
  if (!canAccessLocation(user, count.locationId)) throw forbidden('No access to this location');
  return count;
}

export function createCount(user: AuthUser, locationId: string) {
  return prisma.$transaction(async (tx) => {
    const location = await tx.location.findFirst({ where: { id: locationId, tenantId: user.tenantId } });
    if (!location) throw notFound('Location');
    if (!canAccessLocation(user, locationId)) throw forbidden('No access to this location');
    return tx.stockCount.create({ data: { tenantId: user.tenantId, locationId } });
  });
}

/**
 * Records the count for a variant. The expected quantity is the system balance at the time of counting.
 * Can be repeated to correct the count while it is OPEN.
 */
export function recordCountLine(
  user: AuthUser,
  countId: string,
  input: { variantId: string; countedQty: number },
) {
  if (!Number.isInteger(input.countedQty) || input.countedQty < 0) {
    throw unprocessable('Counted quantity must be a whole number, zero or greater');
  }
  return prisma.$transaction(async (tx) => {
    const count = await tx.stockCount.findFirst({ where: { id: countId, tenantId: user.tenantId } });
    if (!count) throw notFound('Count');
    if (count.status !== 'OPEN') throw conflict('Count is not open');
    if (!canAccessLocation(user, count.locationId)) throw forbidden('No access to this location');

    const variant = await tx.variant.findFirst({ where: { id: input.variantId, tenantId: user.tenantId } });
    if (!variant) throw notFound('Variant');

    const expectedQty = await onHand(tx, user.tenantId, variant.id, count.locationId);
    const variance = computeVariance(expectedQty, input.countedQty);

    return tx.countLine.upsert({
      where: { countId_variantId: { countId, variantId: variant.id } },
      create: {
        countId,
        variantId: variant.id,
        expectedQty,
        countedQty: input.countedQty,
        variance,
        varianceStatus: initialVarianceStatus(variance),
      },
      update: {
        expectedQty,
        countedQty: input.countedQty,
        variance,
        varianceStatus: initialVarianceStatus(variance),
      },
    });
  });
}

export async function submitCount(user: AuthUser, countId: string) {
  const count = await getCountForUser(user, countId);
  if (count.status !== 'OPEN') throw conflict('Count has already been submitted');
  return prisma.stockCount.update({
    where: { id: count.id },
    data: { status: 'SUBMITTED', submittedById: user.id, submittedAt: new Date() },
    include: { lines: true },
  });
}

/**
 * Approves a line's variance and creates the matching stock adjustment.
 * The adjustment uses the expected balance recorded at count time (snapshot).
 */
export function decideVariance(
  user: AuthUser,
  countId: string,
  lineId: string,
  decision: 'APPROVED' | 'REJECTED',
  opts?: IdempotencyOptions,
) {
  return prisma.$transaction(async (tx) => {
    const count = await tx.stockCount.findFirst({ where: { id: countId, tenantId: user.tenantId } });
    if (!count) throw notFound('Count');
    if (!canAccessLocation(user, count.locationId)) throw forbidden('No access to this location');
    if (count.status !== 'SUBMITTED') throw conflict('Count must be submitted before variances can be decided');

    // Locks the line: two simultaneous decisions must not both see PENDING and adjust stock twice.
    await tx.$queryRaw`SELECT id FROM "CountLine" WHERE id = ${lineId} FOR UPDATE`;
    const line = await tx.countLine.findFirst({ where: { id: lineId, countId } });
    if (!line) throw notFound('Count line');
    if (line.varianceStatus !== 'PENDING') throw conflict(`Variance is already ${line.varianceStatus}`);

    if (decision === 'APPROVED' && line.variance !== 0) {
      await recordMovement(tx, {
        tenantId: user.tenantId,
        variantId: line.variantId,
        locationId: count.locationId,
        type: 'ADJUSTMENT',
        qty: line.variance,
        reference: count.id,
        actorId: user.id,
        idempotencyKey: movementKey(opts, 'ADJUSTMENT', 0),
      });
    }

    return tx.countLine.update({
      where: { id: line.id },
      data: { varianceStatus: decision, approvedById: user.id, approvedAt: new Date() },
    });
  });
}

export async function closeCount(user: AuthUser, countId: string) {
  const count = await getCountForUser(user, countId);
  if (count.status !== 'SUBMITTED') throw conflict('Only a submitted count can be closed');
  const pending = await prisma.countLine.count({ where: { countId, varianceStatus: 'PENDING' } });
  if (pending > 0) throw conflict(`There are ${pending} variance(s) pending approval`);
  return prisma.stockCount.update({ where: { id: count.id }, data: { status: 'CLOSED' } });
}
