// Roberto C Kakui
// Two-step transfers between locations (dispatch and receive).
// Every stock change goes through the stock ledger bridge; the balance is never edited directly.
import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { type AuthUser, canAccessLocation } from '../../middleware/auth.js';
import { conflict, forbidden, notFound, unprocessable } from '../../utils/errors.js';
import { onHand, recordMovement } from '../stock-ledger-bridge/index.js';
import { movementKey, type IdempotencyOptions } from '../../utils/idempotency.js';
import { assertTransition } from './state.js';

type Tx = Prisma.TransactionClient;

export type TransferWithLines = Prisma.TransferGetPayload<{ include: { lines: true } }>;

/** Optional steps run inside the same database transaction as the stock movements. */
export interface TransferHooks {
  onDispatched?: (tx: Tx, transfer: TransferWithLines) => Promise<void>;
  onReceived?: (tx: Tx, transfer: TransferWithLines) => Promise<void>;
}

export interface DispatchLine {
  variantId: string;
  qty: number;
  serialNumbers?: string[];
}

/** Locks the variant row so two dispatches cannot consume the same stock. */
async function lockVariant(tx: Tx, variantId: string) {
  await tx.$queryRaw`SELECT id FROM "Variant" WHERE id = ${variantId} FOR UPDATE`;
}

export async function dispatchTransfer(
  user: AuthUser,
  input: { fromLocationId: string; toLocationId: string; reference?: string; lines: DispatchLine[] },
  opts?: IdempotencyOptions & Pick<TransferHooks, 'onDispatched'>,
) {
  if (input.fromLocationId === input.toLocationId) {
    throw unprocessable('Source and destination cannot be the same location');
  }
  if (!canAccessLocation(user, input.fromLocationId)) {
    throw forbidden('No access to the source location');
  }
  // One physical device can leave only once: a serial repeated in the request would move stock twice.
  const allSerials = input.lines.flatMap((l) => l.serialNumbers ?? []);
  const repeated = [...new Set(allSerials.filter((s, i) => allSerials.indexOf(s) !== i))];
  if (repeated.length) {
    throw unprocessable(`Serial listed more than once: ${repeated.join(', ')}`);
  }

  return prisma.$transaction(async (tx) => {
    const [from, to] = await Promise.all([
      tx.location.findFirst({ where: { id: input.fromLocationId, tenantId: user.tenantId } }),
      tx.location.findFirst({ where: { id: input.toLocationId, tenantId: user.tenantId } }),
    ]);
    if (!from) throw notFound('Source location');
    if (!to) throw notFound('Destination location');

    const variantIds = [...new Set(input.lines.map((l) => l.variantId))].sort();
    for (const id of variantIds) {
      await lockVariant(tx, id);
    }

    for (const line of input.lines) {
      const variant = await tx.variant.findFirst({ where: { id: line.variantId, tenantId: user.tenantId } });
      if (!variant) throw notFound(`Variant ${line.variantId}`);

      const available = await onHand(tx, user.tenantId, line.variantId, from.id);
      if (line.qty <= 0 || !Number.isInteger(line.qty)) {
        throw unprocessable('Quantity must be a positive integer');
      }
      if (line.qty > available) {
        throw unprocessable(`Insufficient stock for ${variant.sku}: available ${available}, requested ${line.qty}`);
      }

      if (line.serialNumbers?.length) {
        if (line.serialNumbers.length !== line.qty) {
          throw unprocessable(`Number of serials for ${variant.sku} must equal the quantity`);
        }
        const serials = await tx.serial.findMany({
          where: { tenantId: user.tenantId, variantId: variant.id, serialNumber: { in: line.serialNumbers } },
        });
        if (serials.length !== line.serialNumbers.length) {
          throw unprocessable(`Some serial for ${variant.sku} does not exist`);
        }
        // Devices at a service centre are AT_SERVICE_CENTRE, not IN_STOCK; they are available to be sent back.
        const availableStatus = from.type === 'SERVICE_CENTRE' ? 'AT_SERVICE_CENTRE' : 'IN_STOCK';
        const bad = serials.filter((s) => s.status !== availableStatus || s.locationId !== from.id);
        if (bad.length) {
          throw conflict(`Serials not available at the source location: ${bad.map((s) => s.serialNumber).join(', ')}`);
        }
      }
    }

    const transfer = await tx.transfer.create({
      data: {
        tenantId: user.tenantId,
        fromLocationId: from.id,
        toLocationId: to.id,
        reference: input.reference,
        status: 'DISPATCHED',
        dispatchedById: user.id,
        lines: {
          create: input.lines.map((l) => ({
            variantId: l.variantId,
            qtyDispatched: l.qty,
            serialNumbers: l.serialNumbers ?? [],
          })),
        },
      },
      include: { lines: true },
    });

    for (const [index, line] of input.lines.entries()) {
      await recordMovement(tx, {
        tenantId: user.tenantId,
        variantId: line.variantId,
        locationId: from.id,
        type: 'TRANSFER_OUT',
        qty: -line.qty,
        reference: transfer.id,
        actorId: user.id,
        idempotencyKey: movementKey(opts, 'TRANSFER_OUT', index),
      });
      if (line.serialNumbers?.length) {
        await tx.serial.updateMany({
          where: { tenantId: user.tenantId, serialNumber: { in: line.serialNumbers } },
          data: { status: 'IN_TRANSIT', locationId: null },
        });
      }
    }

    if (opts?.onDispatched) await opts.onDispatched(tx, transfer);
    return transfer;
  });
}

export async function receiveTransfer(
  user: AuthUser,
  transferId: string,
  confirmed?: { variantId: string; qtyReceived: number }[],
  opts?: IdempotencyOptions & Pick<TransferHooks, 'onReceived'>,
) {
  return prisma.$transaction(async (tx) => {
    // Locks the transfer: two simultaneous receipts must not both pass the state check.
    await tx.$queryRaw`SELECT id FROM "Transfer" WHERE id = ${transferId} FOR UPDATE`;

    const transfer = await tx.transfer.findFirst({
      where: { id: transferId, tenantId: user.tenantId },
      include: { lines: true, toLocation: true },
    });
    if (!transfer) throw notFound('Transfer');
    if (!canAccessLocation(user, transfer.toLocationId)) {
      throw forbidden('No access to the destination location');
    }

    try {
      assertTransition(transfer.status, 'RECEIVED');
    } catch {
      throw conflict(`Transfer is already in state ${transfer.status}`);
    }

    // Partial receipts are not accepted here: discrepancies must be handled through a count.
    if (confirmed) {
      for (const line of transfer.lines) {
        const c = confirmed.find((x) => x.variantId === line.variantId);
        if (!c || c.qtyReceived !== line.qtyDispatched) {
          throw unprocessable(
            'Received quantity differs from the dispatched quantity; record the discrepancy through a count',
            { variantId: line.variantId, qtyDispatched: line.qtyDispatched },
          );
        }
      }
    }

    const isServiceCentre = transfer.toLocation.type === 'SERVICE_CENTRE';
    for (const [index, line] of transfer.lines.entries()) {
      await recordMovement(tx, {
        tenantId: user.tenantId,
        variantId: line.variantId,
        locationId: transfer.toLocationId,
        type: 'TRANSFER_IN',
        qty: line.qtyDispatched,
        reference: transfer.id,
        actorId: user.id,
        idempotencyKey: movementKey(opts, 'TRANSFER_IN', index),
      });
      if (line.serialNumbers.length) {
        await tx.serial.updateMany({
          where: { tenantId: user.tenantId, serialNumber: { in: line.serialNumbers } },
          data: {
            status: isServiceCentre ? 'AT_SERVICE_CENTRE' : 'IN_STOCK',
            locationId: transfer.toLocationId,
          },
        });
      }
      await tx.transferLine.update({ where: { id: line.id }, data: { qtyReceived: line.qtyDispatched } });
    }

    const received = await tx.transfer.update({
      where: { id: transfer.id },
      data: {
        status: 'RECEIVED',
        receivedById: user.id,
        receivedAt: new Date(),
      },
      include: { lines: true },
    });
    if (opts?.onReceived) await opts.onReceived(tx, received);
    return received;
  });
}

/** Stock in transit (transfers not yet received). */
export function listTransfers(tenantId: string, status?: 'DISPATCHED' | 'RECEIVED') {
  return prisma.transfer.findMany({
    where: { tenantId, ...(status ? { status } : {}) },
    include: { lines: true, fromLocation: true, toLocation: true },
    orderBy: { dispatchedAt: 'desc' },
  });
}
