// Rc2 Kakui
// Life of one serial-tracked unit after receipt: demo, open box and sale (BRD R31-R33).
// Billing stays in the retail package; a sale reaches this system as a serial marked sold with the
// bill number (BRD 5.2).
import type { Prisma, Serial, SerialEventType } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { type AuthUser, hasRoleAtLocation, type Role } from '../../middleware/auth.js';
import { conflict, forbidden, notFound } from '../../utils/errors.js';
import { recordMovement } from '../stock-ledger-bridge/index.js';

type Tx = Prisma.TransactionClient;

/** Locks the unit and runs a change on it, so two requests cannot both see the old state. */
function onUnit(
  user: AuthUser,
  serialNumber: string,
  allowed: Role[],
  change: (tx: Tx, unit: Serial & { locationId: string }) => Promise<Serial>,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Serial" WHERE "tenantId" = ${user.tenantId} AND "serialNumber" = ${serialNumber} FOR UPDATE`;
    const unit = await tx.serial.findUnique({
      where: { tenantId_serialNumber: { tenantId: user.tenantId, serialNumber } },
    });
    if (!unit) throw notFound('Serial');
    if (unit.status !== 'IN_STOCK' || !unit.locationId) throw conflict('The unit is not in stock at a site');
    if (!hasRoleAtLocation(user, unit.locationId, allowed)) throw forbidden('No access to the site of this unit');
    return change(tx, unit as Serial & { locationId: string });
  });
}

function log(tx: Tx, unit: Serial, type: SerialEventType, actorId: string, reason?: string) {
  return tx.serialEvent.create({ data: { tenantId: unit.tenantId, serialId: unit.id, type, actorId, reason } });
}

export function markDemo(user: AuthUser, serialNumber: string) {
  return onUnit(user, serialNumber, ['ADMIN', 'WAREHOUSE_MANAGER'], async (tx, unit) => {
    if (unit.condition !== 'SEALED') throw conflict('Only a sealed unit can be marked as demo');
    await log(tx, unit, 'MARKED_DEMO', user.id);
    return tx.serial.update({ where: { id: unit.id }, data: { condition: 'DEMO' } });
  });
}

export function convertToOpenBox(user: AuthUser, serialNumber: string, reason: string) {
  return onUnit(user, serialNumber, ['ADMIN'], async (tx, unit) => {
    if (unit.condition !== 'DEMO') throw conflict('Only a demo unit can be converted to open box');
    await log(tx, unit, 'CONVERTED_OPEN_BOX', user.id, reason);
    return tx.serial.update({ where: { id: unit.id }, data: { condition: 'OPEN_BOX' } });
  });
}

export function sellUnit(user: AuthUser, serialNumber: string, billNumber: string) {
  return onUnit(user, serialNumber, ['ADMIN', 'WAREHOUSE_MANAGER', 'STORE_STAFF'], async (tx, unit) => {
    if (unit.condition === 'DEMO') throw conflict('A demo unit cannot be sold');
    await recordMovement(tx, {
      tenantId: user.tenantId,
      variantId: unit.variantId,
      locationId: unit.locationId,
      type: 'SALE',
      qty: -1,
      reference: billNumber,
      actorId: user.id,
    });
    await log(tx, unit, 'SOLD', user.id, billNumber);
    return tx.serial.update({ where: { id: unit.id }, data: { status: 'SOLD', locationId: null } });
  });
}

/** Finds a unit by any number that can be scanned from its box. */
export async function findUnit(user: AuthUser, value: string) {
  const unit = await prisma.serial.findFirst({
    where: { tenantId: user.tenantId, OR: [{ serialNumber: value }, { imei2: value }, { makerSerial: value }] },
    include: { variant: { include: { product: true } } },
  });
  if (!unit) throw notFound('Serial');
  const { variant, ...data } = unit;
  const location = unit.locationId
    ? await prisma.location.findFirst({ where: { id: unit.locationId, tenantId: user.tenantId } })
    : null;
  return { ...data, sku: variant.sku, model: variant.product.name, locationName: location?.name ?? null };
}
