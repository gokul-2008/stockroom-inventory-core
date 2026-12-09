// Roberto C Kakui
// Service orders: one per device sent to a service centre, with a status history.
// All writes here run inside the transfer transaction, so stock and repair tracking never disagree.
import type { Prisma, ServiceOrder, ServiceOrderStatus } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import type { AuthUser } from '../../middleware/auth.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import type { TransferWithLines } from '../transfers/service.js';
import { canTransition, MANUAL_STATUSES, RETURNABLE_STATUSES } from './state.js';

type Tx = Prisma.TransactionClient;

async function transition(
  tx: Tx,
  order: ServiceOrder,
  to: ServiceOrderStatus,
  actorId: string,
  note?: string,
  extra: Prisma.ServiceOrderUpdateInput = {},
) {
  if (!canTransition(order.status, to)) {
    throw conflict(`Service order cannot go from ${order.status} to ${to}`);
  }
  const updated = await tx.serviceOrder.update({ where: { id: order.id }, data: { status: to, ...extra } });
  await tx.serviceOrderEvent.create({
    data: { serviceOrderId: order.id, fromStatus: order.status, toStatus: to, note, actorId },
  });
  return updated;
}

function serialNumbersOf(transfer: TransferWithLines): string[] {
  return transfer.lines.flatMap((l) => l.serialNumbers);
}

/** Outbound shipment: one order per device, status SENT. */
export async function openOrders(tx: Tx, user: AuthUser, transfer: TransferWithLines, issue?: string) {
  const serials = await tx.serial.findMany({
    where: { tenantId: user.tenantId, serialNumber: { in: serialNumbersOf(transfer) } },
  });
  for (const serial of serials) {
    const order = await tx.serviceOrder.create({
      data: {
        tenantId: user.tenantId,
        serialId: serial.id,
        originLocationId: transfer.fromLocationId,
        serviceCentreId: transfer.toLocationId,
        issue,
        outboundTransferId: transfer.id,
        createdById: user.id,
      },
    });
    await tx.serviceOrderEvent.create({
      data: { serviceOrderId: order.id, fromStatus: null, toStatus: 'SENT', actorId: user.id },
    });
  }
}

/** Return shipment: every device must have a repair outcome at this service centre. */
export async function attachReturn(tx: Tx, user: AuthUser, transfer: TransferWithLines) {
  for (const serialNumber of serialNumbersOf(transfer)) {
    const order = await tx.serviceOrder.findFirst({
      where: {
        tenantId: user.tenantId,
        serviceCentreId: transfer.fromLocationId,
        status: { in: RETURNABLE_STATUSES },
        serial: { serialNumber },
      },
    });
    if (!order) {
      throw conflict(`Serial ${serialNumber} has no repair outcome to return from this service centre`);
    }
    await transition(tx, order, 'RETURN_SENT', user.id, undefined, {
      returnTransfer: { connect: { id: transfer.id } },
    });
  }
}

/** Receipt of a service transfer: arrival at the centre, or the device back home (order closed). */
export async function onServiceTransferReceived(tx: Tx, user: AuthUser, transfer: TransferWithLines) {
  const arriving = await tx.serviceOrder.findMany({
    where: { tenantId: user.tenantId, outboundTransferId: transfer.id, status: 'SENT' },
  });
  for (const order of arriving) await transition(tx, order, 'AT_SERVICE_CENTRE', user.id);

  const returning = await tx.serviceOrder.findMany({
    where: { tenantId: user.tenantId, returnTransferId: transfer.id, status: 'RETURN_SENT' },
  });
  for (const order of returning) {
    await transition(tx, order, 'CLOSED', user.id, undefined, { closedAt: new Date() });
  }
}

/** Manual repair progress: IN_REPAIR, REPAIRED or UNREPAIRABLE. */
export function changeStatus(user: AuthUser, orderId: string, to: ServiceOrderStatus, note?: string) {
  if (!MANUAL_STATUSES.includes(to)) {
    throw unprocessable(`${to} is set automatically by the transfers, not by hand`);
  }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ServiceOrder" WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.serviceOrder.findFirst({ where: { id: orderId, tenantId: user.tenantId } });
    if (!order) throw notFound('Service order');
    return transition(tx, order, to, user.id, note);
  });
}

export function listOrders(tenantId: string, status?: ServiceOrderStatus) {
  return prisma.serviceOrder.findMany({
    where: { tenantId, ...(status ? { status } : {}) },
    include: { serial: true, serviceCentre: true, originLocation: true },
    orderBy: { createdAt: 'desc' },
  });
}

export async function getOrder(tenantId: string, id: string) {
  const order = await prisma.serviceOrder.findFirst({
    where: { id, tenantId },
    include: { serial: true, serviceCentre: true, originLocation: true, events: { orderBy: { createdAt: 'asc' } } },
  });
  if (!order) throw notFound('Service order');
  return order;
}
