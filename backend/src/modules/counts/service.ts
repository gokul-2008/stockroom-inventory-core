// Roberto C Kakui
// Cycle count: records actual quantities, compares them with the system and requires manager approval
// before any stock adjustment is created.
import type { Prisma, ProductCategory } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { type AuthUser, hasRoleAtLocation, type Role } from '../../middleware/auth.js';
import { conflict, duplicateRequest, forbidden, notFound, unprocessable } from '../../utils/errors.js';
import { onHand, recordMovement } from '../stock-ledger-bridge/index.js';
import { movementKey, type IdempotencyOptions } from '../../utils/idempotency.js';
import type { Approval } from './reason.js';
import { computeVariance, initialVarianceStatus } from './variance.js';

// Roles that may count, and roles that may also decide variances and close. The role must be held
// at the count's own location (or company-wide), not just somewhere else in the company.
const COUNTING_ROLES: Role[] = ['ADMIN', 'WAREHOUSE_MANAGER', 'PICKER'];
const MANAGING_ROLES: Role[] = ['ADMIN', 'WAREHOUSE_MANAGER'];

/**
 * BRD rule 6: missing units are approved by an administrator or by the central store, never by the
 * store manager. The central store in-charge is a warehouse manager company-wide or at a warehouse.
 */
async function canApproveShortage(tx: Prisma.TransactionClient, user: AuthUser, locationId: string) {
  if (hasRoleAtLocation(user, locationId, ['ADMIN'])) return true;
  return isCentralStore(tx, user);
}

/** A warehouse manager company-wide or at a warehouse. */
async function isCentralStore(tx: Prisma.TransactionClient, user: AuthUser) {
  const managed = user.roles.filter((r) => r.role === 'WAREHOUSE_MANAGER').map((r) => r.locationId);
  if (managed.includes(null)) return true;
  const warehouses = await tx.location.count({
    where: { tenantId: user.tenantId, type: 'WAREHOUSE', id: { in: managed.filter((id) => id !== null) } },
  });
  return warehouses > 0;
}

/** Who may approve or reject one difference. Only approving a shortage follows rule 6. */
async function assertMayDecide(
  tx: Prisma.TransactionClient,
  user: AuthUser,
  count: { locationId: string; counterIds: string[]; submittedById: string | null },
  variance: number,
  decision: 'APPROVED' | 'REJECTED',
) {
  // R24: reviewing shows the system figure, so it takes someone who did not count.
  if (count.counterIds.includes(user.id) || count.submittedById === user.id) {
    throw forbidden('The person who counted cannot review this count');
  }
  const { locationId } = count;
  if (decision === 'APPROVED' && variance < 0) {
    if (await canApproveShortage(tx, user, locationId)) return;
    throw forbidden('Missing units need the central store in-charge or an administrator');
  }
  if (!hasRoleAtLocation(user, locationId, MANAGING_ROLES)) throw forbidden('No access to this location');
}

/** What the person counting may see of a line: never the system figure (R24). */
function blindLine(line: { id: string; countId: string; variantId: string; countedQty: number }) {
  const { id, countId, variantId, countedQty } = line;
  return { id, countId, variantId, countedQty };
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** A retry of an approval that already adjusted stock is a duplicate, not a state conflict. */
async function assertNotRepeated(tx: Tx, tenantId: string, countId: string, opts?: IdempotencyOptions) {
  const idempotencyKey = movementKey(opts, 'ADJUSTMENT', 0);
  if (!idempotencyKey) return;
  const done = await tx.stockMovement.findFirst({ where: { tenantId, reference: countId, idempotencyKey } });
  if (done) throw duplicateRequest();
}

/**
 * Locks the count row for the rest of the transaction. Every operation that changes a count's status
 * or its lines takes this lock first, so submit, close and line changes run one at a time.
 */
async function lockCount(tx: Tx, tenantId: string, countId: string) {
  await tx.$queryRaw`SELECT id FROM "StockCount" WHERE id = ${countId} AND "tenantId" = ${tenantId} FOR UPDATE`;
}

export function createCount(
  user: AuthUser,
  locationId: string,
  scope: { category?: ProductCategory; brand?: string } = {},
) {
  return prisma.$transaction(async (tx) => {
    const location = await tx.location.findFirst({ where: { id: locationId, tenantId: user.tenantId } });
    if (!location) throw notFound('Location');
    if (!hasRoleAtLocation(user, locationId, COUNTING_ROLES)) throw forbidden('No access to this location');
    return tx.stockCount.create({
      data: { tenantId: user.tenantId, locationId, scopeCategory: scope.category, scopeBrand: scope.brand },
    });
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
    await lockCount(tx, user.tenantId, countId);
    const count = await tx.stockCount.findFirst({ where: { id: countId, tenantId: user.tenantId } });
    if (!count) throw notFound('Count');
    if (!hasRoleAtLocation(user, count.locationId, COUNTING_ROLES)) throw forbidden('No access to this location');
    if (count.status !== 'OPEN') throw conflict('Count is not open');

    const variant = await tx.variant.findFirst({
      where: { id: input.variantId, tenantId: user.tenantId },
      include: { product: true },
    });
    if (!variant) throw notFound('Variant');
    const { category, brand } = variant.product;
    if (
      (count.scopeCategory && category !== count.scopeCategory) ||
      (count.scopeBrand && brand?.toLowerCase() !== count.scopeBrand.toLowerCase())
    ) {
      throw conflict('This item is not part of the group being counted');
    }

    const expectedQty = await onHand(tx, user.tenantId, variant.id, count.locationId);
    const variance = computeVariance(expectedQty, input.countedQty);

    const line = await tx.countLine.upsert({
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
    if (!count.counterIds.includes(user.id)) {
      await tx.stockCount.update({ where: { id: countId }, data: { counterIds: { push: user.id } } });
    }
    return blindLine(line);
  });
}

/** Submits an OPEN count. Locked and re-read, so two simultaneous submits cannot both succeed. */
export function submitCount(user: AuthUser, countId: string) {
  return prisma.$transaction(async (tx) => {
    await lockCount(tx, user.tenantId, countId);
    const count = await tx.stockCount.findFirst({ where: { id: countId, tenantId: user.tenantId } });
    if (!count) throw notFound('Count');
    if (!hasRoleAtLocation(user, count.locationId, COUNTING_ROLES)) throw forbidden('No access to this location');
    if (count.status !== 'OPEN') throw conflict('Count has already been submitted');
    const submitted = await tx.stockCount.update({
      where: { id: count.id },
      data: { status: 'SUBMITTED', submittedById: user.id, submittedAt: new Date() },
      include: { lines: true },
    });
    // Submitting is part of counting: the answer never carries the system figure (R24).
    return { ...submitted, lines: submitted.lines.map(blindLine) };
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
  approval: Approval | undefined,
  opts?: IdempotencyOptions,
) {
  return prisma.$transaction(async (tx) => {
    // Count first, then line: the same order as submit and close, so there is no deadlock.
    await lockCount(tx, user.tenantId, countId);
    const count = await tx.stockCount.findFirst({ where: { id: countId, tenantId: user.tenantId } });
    if (!count) throw notFound('Count');
    await assertNotRepeated(tx, user.tenantId, countId, opts);
    if (count.status !== 'SUBMITTED') throw conflict('Count must be submitted before variances can be decided');

    // Locks the line: two simultaneous decisions must not both see PENDING and adjust stock twice.
    await tx.$queryRaw`SELECT id FROM "CountLine" WHERE id = ${lineId} FOR UPDATE`;
    const line = await tx.countLine.findFirst({ where: { id: lineId, countId } });
    if (!line) throw notFound('Count line');
    await assertMayDecide(tx, user, count, line.variance, decision);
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
      data: {
        varianceStatus: decision,
        approvedById: user.id,
        approvedAt: new Date(),
        reason: approval?.reason,
        reasonNote: approval?.note,
      },
    });
  });
}

/**
 * Approves every pending variance of a SUBMITTED count in one transaction: all adjustments are
 * written or none is. Locked like decideVariance, so parallel approvals adjust stock only once.
 */
export function approveCount(user: AuthUser, countId: string, approval: Approval, opts?: IdempotencyOptions) {
  return prisma.$transaction(async (tx) => {
    await lockCount(tx, user.tenantId, countId);
    const count = await tx.stockCount.findFirst({
      where: { id: countId, tenantId: user.tenantId },
      include: { lines: { where: { varianceStatus: 'PENDING' }, orderBy: { id: 'asc' } } },
    });
    if (!count) throw notFound('Count');
    await assertNotRepeated(tx, user.tenantId, countId, opts);
    if (count.status !== 'SUBMITTED') throw conflict('Count must be submitted before it can be approved');
    if (count.lines.length === 0) throw conflict('There is no variance pending approval');
    for (const line of count.lines) {
      await assertMayDecide(tx, user, count, line.variance, 'APPROVED');
    }

    for (const [index, line] of count.lines.entries()) {
      await recordMovement(tx, {
        tenantId: user.tenantId,
        variantId: line.variantId,
        locationId: count.locationId,
        type: 'ADJUSTMENT',
        qty: line.variance,
        reference: count.id,
        actorId: user.id,
        idempotencyKey: movementKey(opts, 'ADJUSTMENT', index),
      });
      await tx.countLine.update({
        where: { id: line.id },
        data: {
          varianceStatus: 'APPROVED',
          approvedById: user.id,
          approvedAt: new Date(),
          reason: approval.reason,
          reasonNote: approval.note,
        },
      });
    }

    return tx.stockCount.findUniqueOrThrow({ where: { id: count.id }, include: { lines: true } });
  });
}

/** Closes a SUBMITTED count once no variance is pending. Locked, so it cannot race with a decision. */
export function closeCount(user: AuthUser, countId: string) {
  return prisma.$transaction(async (tx) => {
    await lockCount(tx, user.tenantId, countId);
    const count = await tx.stockCount.findFirst({ where: { id: countId, tenantId: user.tenantId } });
    if (!count) throw notFound('Count');
    if (!hasRoleAtLocation(user, count.locationId, MANAGING_ROLES)) throw forbidden('No access to this location');
    if (count.status !== 'SUBMITTED') throw conflict('Only a submitted count can be closed');
    const pending = await tx.countLine.count({ where: { countId, varianceStatus: 'PENDING' } });
    if (pending > 0) throw conflict(`There are ${pending} variance(s) pending approval`);
    return tx.stockCount.update({ where: { id: count.id }, data: { status: 'CLOSED' } });
  });
}

/**
 * Submitted counts with their differences, for reviewers. Never the caller's own counts (R24).
 * The central store and company-wide administrators see every site; others only their own.
 */
export async function listSubmittedCounts(user: AuthUser) {
  const managing = user.roles.filter((r) => MANAGING_ROLES.includes(r.role));
  const everySite = managing.some((r) => r.locationId === null) || (await isCentralStore(prisma, user));
  const sites = managing.flatMap((r) => (r.locationId ? [r.locationId] : []));
  return prisma.stockCount.findMany({
    where: {
      tenantId: user.tenantId,
      status: 'SUBMITTED',
      ...(everySite ? {} : { locationId: { in: sites } }),
      NOT: [{ counterIds: { has: user.id } }, { submittedById: user.id }],
    },
    include: { location: true, lines: { include: { variant: { include: { product: true } } } } },
    orderBy: { submittedAt: 'desc' },
  });
}
