import { Prisma, type PurchaseOrderStatus } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { type AuthUser, canAccessLocation, hasRoleAtLocation } from '../../middleware/auth.js';
import { HttpError, conflict, forbidden, notFound, unprocessable } from '../../utils/errors.js';
import { movementKey, type IdempotencyOptions } from '../../utils/idempotency.js';
import { recordMovements, type MovementInput, type Tx } from '../stock-ledger-bridge/index.js';

export interface CreatePurchaseOrderLineInput {
  variantId: string;
  qtyOrdered: number;
  notes?: string;
}

export interface CreatePurchaseOrderInput {
  locationId: string;
  poNumber: string;
  supplierName: string;
  reference?: string;
  lines: CreatePurchaseOrderLineInput[];
}

export interface CreateReceiptLineInput {
  purchaseOrderLineId: string;
  batchId?: string;
  qtyAccepted: number;
  qtyRejected?: number;
  serialNumbers?: string[];
}

export interface CreateReceiptInput {
  purchaseOrderId: string;
  lines: CreateReceiptLineInput[];
}

function duplicateRequestError(message = 'This request was already processed (same Idempotency-Key)') {
  return new HttpError(409, 'DUPLICATE_REQUEST', message);
}

function isP2002On(err: unknown, ...needles: string[]): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') {
    return false;
  }
  const target = JSON.stringify(err.meta ?? {});
  return needles.every((n) => target.includes(n));
}

async function lockRowsById(
  tx: Tx,
  table: '"PurchaseOrder"' | '"PurchaseOrderLine"' | '"GoodsReceipt"',
  tenantId: string,
  ids: string[],
): Promise<void> {
  const sorted = [...new Set(ids)].sort();
  for (const id of sorted) {
    if (table === '"PurchaseOrder"') {
      await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`;
    } else if (table === '"PurchaseOrderLine"') {
      await tx.$queryRaw`SELECT id FROM "PurchaseOrderLine" WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`;
    } else {
      await tx.$queryRaw`SELECT id FROM "GoodsReceipt" WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`;
    }
  }
}

async function getApprovedQtyByPoLine(
  tx: Tx | typeof prisma,
  tenantId: string,
  poLineIds: string[],
): Promise<Map<string, number>> {
  if (poLineIds.length === 0) return new Map();

  const grouped = await tx.goodsReceiptLine.groupBy({
    by: ['purchaseOrderLineId'],
    where: {
      tenantId,
      purchaseOrderLineId: { in: poLineIds },
      receipt: { status: 'APPROVED' },
    },
    _sum: { qtyAccepted: true },
  });

  const result = new Map<string, number>();
  for (const row of grouped) {
    result.set(row.purchaseOrderLineId, row._sum.qtyAccepted ?? 0);
  }
  return result;
}

function assertSerialRules(
  requiresSerial: boolean,
  qtyAccepted: number,
  serialNumbers: string[],
  variantSku: string,
): void {
  if (new Set(serialNumbers).size !== serialNumbers.length) {
    throw unprocessable(`Duplicate serial number in receipt line for ${variantSku}`);
  }

  if (requiresSerial) {
    if (qtyAccepted > 0 && serialNumbers.length !== qtyAccepted) {
      throw unprocessable(
        `Variant ${variantSku} requires ${qtyAccepted} serial number(s) for accepted units, got ${serialNumbers.length}`,
      );
    }
    if (qtyAccepted === 0 && serialNumbers.length > 0) {
      throw unprocessable(`Variant ${variantSku} cannot stage serial numbers when qtyAccepted is 0`);
    }
  } else if (serialNumbers.length > 0) {
    throw unprocessable(`Variant ${variantSku} does not track serial numbers`);
  }
}

function formatReceiptLines<
  T extends {
    id: string;
    purchaseOrderLineId: string;
    variantId: string;
    batchId: string | null;
    qtyAccepted: number;
    qtyRejected: number;
    serials: { serialNumber: string }[];
  },
>(lines: T[]) {
  return lines.map((line) => ({
    id: line.id,
    purchaseOrderLineId: line.purchaseOrderLineId,
    variantId: line.variantId,
    batchId: line.batchId,
    qtyAccepted: line.qtyAccepted,
    qtyRejected: line.qtyRejected,
    serialNumbers: line.serials.map((s) => s.serialNumber),
  }));
}

export async function createPurchaseOrder(user: AuthUser, input: CreatePurchaseOrderInput) {
  if (!hasRoleAtLocation(user, input.locationId, ['ADMIN', 'WAREHOUSE_MANAGER'])) {
    throw forbidden('No access to this location');
  }
  if (input.lines.length === 0) {
    throw unprocessable('Purchase order must contain at least one line');
  }

  const variantIds = input.lines.map((l) => l.variantId);
  if (new Set(variantIds).size !== variantIds.length) {
    throw unprocessable('Duplicate variant in purchase order lines');
  }
  for (const line of input.lines) {
    if (!Number.isInteger(line.qtyOrdered) || line.qtyOrdered <= 0) {
      throw unprocessable('Ordered quantity must be a positive integer');
    }
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const location = await tx.location.findFirst({
        where: { id: input.locationId, tenantId: user.tenantId },
        select: { id: true },
      });
      if (!location) throw notFound('Location');

      const variants = await tx.variant.findMany({
        where: { tenantId: user.tenantId, id: { in: variantIds } },
        select: { id: true },
      });
      if (variants.length !== variantIds.length) {
        throw notFound('Variant');
      }

      return tx.purchaseOrder.create({
        data: {
          tenantId: user.tenantId,
          locationId: location.id,
          poNumber: input.poNumber,
          supplierName: input.supplierName,
          reference: input.reference ?? null,
          status: 'OPEN',
          createdById: user.id,
          lines: {
            create: input.lines.map((l) => ({
              variantId: l.variantId,
              qtyOrdered: l.qtyOrdered,
              notes: l.notes ?? null,
            })),
          },
        },
        include: {
          lines: {
            select: { id: true, variantId: true, qtyOrdered: true, notes: true },
          },
        },
      });
    });
  } catch (err) {
    if (
      isP2002On(err, 'PurchaseOrder_tenantId_poNumber_key') ||
      isP2002On(err, 'tenantId', 'poNumber')
    ) {
      throw conflict(`Purchase order number ${input.poNumber} already exists`);
    }
    throw err;
  }
}

export async function getPurchaseOrder(user: AuthUser, purchaseOrderId: string) {
  const po = await prisma.purchaseOrder.findFirst({
    where: { id: purchaseOrderId, tenantId: user.tenantId },
    include: {
      lines: {
        select: { id: true, variantId: true, qtyOrdered: true, notes: true },
      },
      receipts: {
        select: {
          id: true,
          status: true,
          receivedById: true,
          approvedById: true,
          receivedAt: true,
        },
        orderBy: { receivedAt: 'asc' },
      },
    },
  });
  if (!po) throw notFound('Purchase order');
  if (!canAccessLocation(user, po.locationId)) {
    throw forbidden('No access to this location');
  }

  const approvedByLine = await getApprovedQtyByPoLine(
    prisma,
    user.tenantId,
    po.lines.map((l) => l.id),
  );

  return {
    id: po.id,
    tenantId: po.tenantId,
    locationId: po.locationId,
    poNumber: po.poNumber,
    supplierName: po.supplierName,
    reference: po.reference,
    status: po.status,
    createdById: po.createdById,
    createdAt: po.createdAt,
    updatedAt: po.updatedAt,
    lines: po.lines.map((line) => {
      const qtyReceived = approvedByLine.get(line.id) ?? 0;
      return {
        id: line.id,
        variantId: line.variantId,
        qtyOrdered: line.qtyOrdered,
        qtyReceived,
        qtyRemaining: Math.max(0, line.qtyOrdered - qtyReceived),
        notes: line.notes,
      };
    }),
    receipts: po.receipts,
  };
}

export async function createReceipt(
  user: AuthUser,
  input: CreateReceiptInput,
  opts?: IdempotencyOptions,
) {
  if (input.lines.length === 0) {
    throw unprocessable('Receipt must contain at least one line');
  }

  const poLineIds = input.lines.map((l) => l.purchaseOrderLineId);
  if (new Set(poLineIds).size !== poLineIds.length) {
    throw unprocessable('Duplicate purchaseOrderLineId in receipt');
  }

  const allStagedSerials: string[] = [];
  for (const line of input.lines) {
    const qtyRejected = line.qtyRejected ?? 0;
    if (
      !Number.isInteger(line.qtyAccepted) ||
      line.qtyAccepted < 0 ||
      !Number.isInteger(qtyRejected) ||
      qtyRejected < 0
    ) {
      throw unprocessable('Accepted and rejected quantities must be non-negative integers');
    }
    if (line.qtyAccepted + qtyRejected <= 0) {
      throw unprocessable('Each receipt line must have qtyAccepted + qtyRejected > 0');
    }
    if (line.serialNumbers?.length) {
      allStagedSerials.push(...line.serialNumbers);
    }
  }

  if (new Set(allStagedSerials).size !== allStagedSerials.length) {
    throw unprocessable('Serial number repeated across receipt lines');
  }

  try {
    return await prisma.$transaction(async (tx) => {
      if (opts?.idempotencyKey) {
        const existingKey = await tx.goodsReceipt.findFirst({
          where: { tenantId: user.tenantId, idempotencyKey: opts.idempotencyKey },
          select: { id: true },
        });
        if (existingKey) {
          throw duplicateRequestError();
        }
      }

      const po = await tx.purchaseOrder.findFirst({
        where: { id: input.purchaseOrderId, tenantId: user.tenantId },
        include: {
          lines: {
            include: {
              variant: { select: { id: true, sku: true, requiresSerial: true } },
            },
          },
        },
      });
      if (!po) throw notFound('Purchase order');
      if (!hasRoleAtLocation(user, po.locationId, ['ADMIN', 'WAREHOUSE_MANAGER', 'PICKER', 'STORE_STAFF'])) {
        throw forbidden('No access to this location');
      }
      if (po.status === 'CANCELLED' || po.status === 'RECEIVED') {
        throw conflict(`Cannot create receipt for ${po.status} purchase order`);
      }

      const poLineById = new Map(po.lines.map((l) => [l.id, l]));
      const approvedByLine = await getApprovedQtyByPoLine(tx, user.tenantId, poLineIds);

      const batchIds = [
        ...new Set(input.lines.map((l) => l.batchId).filter((b): b is string => Boolean(b))),
      ];
      const batches =
        batchIds.length > 0
          ? await tx.batch.findMany({
              where: { tenantId: user.tenantId, id: { in: batchIds } },
              select: { id: true, variantId: true },
            })
          : [];
      const batchById = new Map(batches.map((b) => [b.id, b]));

      const preparedLines: Array<{
        purchaseOrderLineId: string;
        variantId: string;
        batchId: string | null;
        qtyAccepted: number;
        qtyRejected: number;
        serialNumbers: string[];
      }> = [];

      for (const line of input.lines) {
        const poLine = poLineById.get(line.purchaseOrderLineId);
        if (!poLine) {
          throw notFound('Purchase order line');
        }

        const alreadyApproved = approvedByLine.get(poLine.id) ?? 0;
        if (alreadyApproved + line.qtyAccepted > poLine.qtyOrdered) {
          throw unprocessable(
            `Over-receipt for ${poLine.variant.sku}: ordered ${poLine.qtyOrdered}, already approved ${alreadyApproved}, requested ${line.qtyAccepted}`,
          );
        }

        if (line.batchId) {
          const batch = batchById.get(line.batchId);
          if (!batch || batch.variantId !== poLine.variantId) {
            throw notFound('Batch');
          }
        }

        const serialNumbers = line.serialNumbers ?? [];
        assertSerialRules(
          poLine.variant.requiresSerial,
          line.qtyAccepted,
          serialNumbers,
          poLine.variant.sku,
        );

        preparedLines.push({
          purchaseOrderLineId: poLine.id,
          variantId: poLine.variantId,
          batchId: line.batchId ?? null,
          qtyAccepted: line.qtyAccepted,
          qtyRejected: line.qtyRejected ?? 0,
          serialNumbers,
        });
      }

      if (allStagedSerials.length > 0) {
        const [existingLive, existingStaged] = await Promise.all([
          tx.serial.findFirst({
            where: { tenantId: user.tenantId, serialNumber: { in: allStagedSerials } },
            select: { serialNumber: true },
          }),
          tx.goodsReceiptSerial.findFirst({
            where: { tenantId: user.tenantId, serialNumber: { in: allStagedSerials }, releasedAt: null },
            select: { serialNumber: true },
          }),
        ]);
        if (existingLive) {
          throw conflict(`Serial already exists in inventory: ${existingLive.serialNumber}`);
        }
        if (existingStaged) {
          throw conflict(`Serial already staged in another receipt: ${existingStaged.serialNumber}`);
        }
      }

      const created = await tx.goodsReceipt.create({
        data: {
          tenantId: user.tenantId,
          purchaseOrderId: po.id,
          locationId: po.locationId,
          status: 'DRAFT',
          idempotencyKey: opts?.idempotencyKey ?? null,
          receivedById: user.id,
          lines: {
            create: preparedLines.map((l) => ({
              purchaseOrderLineId: l.purchaseOrderLineId,
              variantId: l.variantId,
              batchId: l.batchId,
              qtyAccepted: l.qtyAccepted,
              qtyRejected: l.qtyRejected,
              serials:
                l.serialNumbers.length > 0
                  ? {
                      create: l.serialNumbers.map((serialNumber) => ({
                                  serialNumber,
                      })),
                    }
                  : undefined,
            })),
          },
        },
        include: {
          lines: {
            include: {
              serials: {
                select: { serialNumber: true },
                orderBy: { serialNumber: 'asc' },
              },
            },
          },
        },
      });

      return {
        id: created.id,
        tenantId: created.tenantId,
        purchaseOrderId: created.purchaseOrderId,
        locationId: created.locationId,
        status: created.status,
        receivedById: created.receivedById,
        receivedAt: created.receivedAt,
        submittedById: created.submittedById,
        submittedAt: created.submittedAt,
        approvedById: created.approvedById,
        approvedAt: created.approvedAt,
        lines: formatReceiptLines(created.lines),
      };
    });
  } catch (err) {
    if (isP2002On(err, 'idempotencyKey')) {
      throw duplicateRequestError();
    }
    if (
      isP2002On(err, 'GoodsReceiptSerial_tenantId_active_serialNumber_key') ||
      isP2002On(err, 'tenantId', 'serialNumber')
    ) {
      throw conflict('Serial already staged in another receipt');
    }
    throw err;
  }
}

export async function getReceipt(user: AuthUser, receiptId: string) {
  const receipt = await prisma.goodsReceipt.findFirst({
    where: { id: receiptId, tenantId: user.tenantId },
    include: {
      lines: {
        include: {
          serials: {
            select: { serialNumber: true },
            orderBy: { serialNumber: 'asc' },
          },
        },
      },
    },
  });
  if (!receipt) throw notFound('Goods receipt');
  if (!hasRoleAtLocation(user, receipt.locationId, ['ADMIN', 'WAREHOUSE_MANAGER', 'PICKER', 'STORE_STAFF'])) {
    throw forbidden('No access to this location');
  }

  return {
    id: receipt.id,
    tenantId: receipt.tenantId,
    purchaseOrderId: receipt.purchaseOrderId,
    locationId: receipt.locationId,
    status: receipt.status,
    receivedById: receipt.receivedById,
    receivedAt: receipt.receivedAt,
    submittedById: receipt.submittedById,
    submittedAt: receipt.submittedAt,
    approvedById: receipt.approvedById,
    approvedAt: receipt.approvedAt,
    rejectedById: receipt.rejectedById,
    rejectedAt: receipt.rejectedAt,
    rejectionReason: receipt.rejectionReason,
    lines: formatReceiptLines(receipt.lines),
  };
}

export async function deleteDraftReceipt(user: AuthUser, receiptId: string) {
  return prisma.$transaction(async (tx) => {
    await lockRowsById(tx, '"GoodsReceipt"', user.tenantId, [receiptId]);

    const receipt = await tx.goodsReceipt.findFirst({
      where: { id: receiptId, tenantId: user.tenantId },
      include: { lines: { select: { id: true } } },
    });
    if (!receipt) throw notFound('Goods receipt');
    if (!hasRoleAtLocation(user, receipt.locationId, ['ADMIN', 'WAREHOUSE_MANAGER', 'PICKER', 'STORE_STAFF'])) {
      throw forbidden('No access to this location');
    }
    if (receipt.status !== 'DRAFT') {
      throw conflict(`Only DRAFT receipts can be deleted (current status: ${receipt.status})`);
    }

    const lineIds = receipt.lines.map((l) => l.id);
    if (lineIds.length > 0) {
      await tx.goodsReceiptSerial.deleteMany({
        where: { tenantId: user.tenantId, receiptLineId: { in: lineIds } },
      });
      await tx.goodsReceiptLine.deleteMany({
        where: { tenantId: user.tenantId, receiptId: receipt.id },
      });
    }

    await tx.goodsReceipt.delete({ where: { id: receipt.id } });
    return { deleted: true, id: receipt.id };
  });
}

export async function submitReceipt(user: AuthUser, receiptId: string) {
  return prisma.$transaction(async (tx) => {
    await lockRowsById(tx, '"GoodsReceipt"', user.tenantId, [receiptId]);

    const receipt = await tx.goodsReceipt.findFirst({
      where: { id: receiptId, tenantId: user.tenantId },
      include: {
        purchaseOrder: { select: { id: true, status: true } },
        lines: {
          include: {
            poLine: { select: { id: true, qtyOrdered: true } },
            variant: { select: { id: true, sku: true, requiresSerial: true } },
            serials: { select: { serialNumber: true } },
          },
        },
      },
    });
    if (!receipt) throw notFound('Goods receipt');
    if (!hasRoleAtLocation(user, receipt.locationId, ['ADMIN', 'WAREHOUSE_MANAGER', 'PICKER', 'STORE_STAFF'])) {
      throw forbidden('No access to this location');
    }
    if (receipt.status !== 'DRAFT') {
      throw conflict(`Receipt is already ${receipt.status}`);
    }
    if (receipt.purchaseOrder.status === 'CANCELLED' || receipt.purchaseOrder.status === 'RECEIVED') {
      throw conflict(`Cannot submit receipt for ${receipt.purchaseOrder.status} purchase order`);
    }

    const poLineIds = receipt.lines.map((l) => l.purchaseOrderLineId);
    const approvedByLine = await getApprovedQtyByPoLine(tx, user.tenantId, poLineIds);

    for (const line of receipt.lines) {
      const alreadyApproved = approvedByLine.get(line.purchaseOrderLineId) ?? 0;
      if (alreadyApproved + line.qtyAccepted > line.poLine.qtyOrdered) {
        throw unprocessable(
          `Over-receipt for ${line.variant.sku}: ordered ${line.poLine.qtyOrdered}, already approved ${alreadyApproved}, requested ${line.qtyAccepted}`,
        );
      }
      assertSerialRules(
        line.variant.requiresSerial,
        line.qtyAccepted,
        line.serials.map((s) => s.serialNumber),
        line.variant.sku,
      );
    }

    const updated = await tx.goodsReceipt.update({
      where: { id: receipt.id },
      data: {
        status: 'SUBMITTED',
        submittedById: user.id,
        submittedAt: new Date(),
      },
      select: {
        id: true,
        status: true,
        submittedById: true,
        submittedAt: true,
      },
    });

    return updated;
  });
}

export async function approveReceipt(
  user: AuthUser,
  receiptId: string,
  opts?: IdempotencyOptions,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      await lockRowsById(tx, '"GoodsReceipt"', user.tenantId, [receiptId]);

    const receipt = await tx.goodsReceipt.findFirst({
      where: { id: receiptId, tenantId: user.tenantId },
      include: {
        lines: {
          include: {
            variant: { select: { id: true, sku: true, requiresSerial: true } },
            serials: {
              select: { id: true, serialNumber: true },
              orderBy: { serialNumber: 'asc' },
            },
          },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!receipt) throw notFound('Goods receipt');
    if (!hasRoleAtLocation(user, receipt.locationId, ['ADMIN', 'WAREHOUSE_MANAGER'])) {
      throw forbidden('No access to this location');
    }
    if (receipt.receivedById === user.id) {
      throw forbidden('Approver must be different from the receiver');
    }
    if (receipt.submittedById && receipt.submittedById === user.id) {
      throw forbidden('Approver must be different from the submitter');
    }
    if (receipt.status === 'APPROVED' && opts?.idempotencyKey) {
      const existingMovement = await tx.stockMovement.findFirst({
        where: {
          tenantId: user.tenantId,
          reference: receipt.id,
          idempotencyKey: movementKey(opts, 'receiving', 0),
        },
        select: { id: true },
      });
      if (existingMovement) {
        throw duplicateRequestError();
      }
    }
    if (receipt.status !== 'SUBMITTED') {
      throw conflict(`Receipt must be SUBMITTED before approval (current status: ${receipt.status})`);
    }

    await lockRowsById(tx, '"PurchaseOrder"', user.tenantId, [receipt.purchaseOrderId]);
    const po = await tx.purchaseOrder.findFirst({
      where: { id: receipt.purchaseOrderId, tenantId: user.tenantId },
      include: {
        lines: {
          select: { id: true, variantId: true, qtyOrdered: true },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!po) throw notFound('Purchase order');
    if (po.status === 'CANCELLED') {
      throw conflict('Cannot approve receipt for a CANCELLED purchase order');
    }

    const poLineIds = po.lines.map((l) => l.id);
    await lockRowsById(tx, '"PurchaseOrderLine"', user.tenantId, poLineIds);

    const approvedByLine = await getApprovedQtyByPoLine(tx, user.tenantId, poLineIds);
    const poLineById = new Map(po.lines.map((l) => [l.id, l]));

    const allSerialNumbers: string[] = [];
    const movementInputs: MovementInput[] = [];
    let movementIndex = 0;

    for (const line of receipt.lines) {
      const poLine = poLineById.get(line.purchaseOrderLineId);
      if (!poLine) throw notFound('Purchase order line');

      const alreadyApproved = approvedByLine.get(poLine.id) ?? 0;
      if (alreadyApproved + line.qtyAccepted > poLine.qtyOrdered) {
        throw unprocessable(
          `Over-receipt for ${line.variant.sku}: ordered ${poLine.qtyOrdered}, already approved ${alreadyApproved}, requested ${line.qtyAccepted}`,
        );
      }

      const serialNumbers = line.serials.map((s) => s.serialNumber);
      assertSerialRules(line.variant.requiresSerial, line.qtyAccepted, serialNumbers, line.variant.sku);

      if (line.qtyAccepted > 0) {
        if (serialNumbers.length > 0) {
          allSerialNumbers.push(...serialNumbers);
        }
        movementInputs.push({
          tenantId: user.tenantId,
          variantId: line.variantId,
          locationId: receipt.locationId,
          type: 'RECEIPT',
          qty: line.qtyAccepted,
          reference: receipt.id,
          batchId: line.batchId ?? undefined,
          idempotencyKey: movementKey(opts, 'receiving', movementIndex),
          actorId: user.id,
        });
        movementIndex += 1;
      }
    }

    let createdSerialCount = 0;
    if (allSerialNumbers.length > 0) {
      const existingLive = await tx.serial.findFirst({
        where: { tenantId: user.tenantId, serialNumber: { in: allSerialNumbers } },
        select: { serialNumber: true },
      });
      if (existingLive) {
        throw conflict(`Serial already exists in inventory: ${existingLive.serialNumber}`);
      }

      for (const line of receipt.lines) {
        if (line.qtyAccepted <= 0 || line.serials.length === 0) continue;
        for (const staged of line.serials) {
          const liveSerial = await tx.serial.create({
            data: {
              tenantId: user.tenantId,
              variantId: line.variantId,
              serialNumber: staged.serialNumber,
              status: 'IN_STOCK',
              locationId: receipt.locationId,
            },
            select: { id: true },
          });
          await tx.goodsReceiptSerial.update({
            where: { id: staged.id },
            data: { serialId: liveSerial.id },
          });
          createdSerialCount += 1;
        }
      }
    }

    const createdMovements =
      movementInputs.length > 0 ? await recordMovements(tx, movementInputs) : [];

    const approvedAt = new Date();
    const updatedReceipt = await tx.goodsReceipt.update({
      where: { id: receipt.id },
      data: {
        status: 'APPROVED',
        approvedById: user.id,
        approvedAt,
      },
    });

    // Recompute PO status using all APPROVED receipts including the one just approved.
    for (const line of receipt.lines) {
      approvedByLine.set(
        line.purchaseOrderLineId,
        (approvedByLine.get(line.purchaseOrderLineId) ?? 0) + line.qtyAccepted,
      );
    }

    let allLinesComplete = true;
    let anyAccepted = false;
    for (const poLine of po.lines) {
      const totalAccepted = approvedByLine.get(poLine.id) ?? 0;
      if (totalAccepted > 0) anyAccepted = true;
      if (totalAccepted < poLine.qtyOrdered) allLinesComplete = false;
    }

    const nextPoStatus: PurchaseOrderStatus = allLinesComplete
      ? 'RECEIVED'
      : anyAccepted
        ? 'PARTIALLY_RECEIVED'
        : 'OPEN';

    if (nextPoStatus !== po.status) {
      await tx.purchaseOrder.update({
        where: { id: po.id },
        data: { status: nextPoStatus },
      });
    }

    return {
      id: updatedReceipt.id,
      tenantId: updatedReceipt.tenantId,
      purchaseOrderId: updatedReceipt.purchaseOrderId,
      locationId: updatedReceipt.locationId,
      status: updatedReceipt.status,
      receivedById: updatedReceipt.receivedById,
      receivedAt: updatedReceipt.receivedAt,
      submittedById: updatedReceipt.submittedById,
      submittedAt: updatedReceipt.submittedAt,
      approvedById: updatedReceipt.approvedById,
      approvedAt: updatedReceipt.approvedAt,
      purchaseOrderStatus: nextPoStatus,
      createdSerialCount,
      movementIds: createdMovements.map((m) => m.id),
    };
  });
  } catch (err) {
    if (
      isP2002On(err, 'Serial_tenantId_serialNumber_key') ||
      isP2002On(err, 'tenantId', 'serialNumber')
    ) {
      throw conflict('Serial already exists in inventory');
    }
    throw err;
  }
}

export async function rejectReceipt(user: AuthUser, receiptId: string, reason: string) {
  const trimmedReason = reason.trim();
  if (!trimmedReason) {
    throw unprocessable('Rejection reason is required');
  }

  return prisma.$transaction(async (tx) => {
    await lockRowsById(tx, '"GoodsReceipt"', user.tenantId, [receiptId]);

    const receipt = await tx.goodsReceipt.findFirst({
      where: { id: receiptId, tenantId: user.tenantId },
      include: { lines: { select: { id: true } } },
    });
    if (!receipt) throw notFound('Goods receipt');
    if (!hasRoleAtLocation(user, receipt.locationId, ['ADMIN', 'WAREHOUSE_MANAGER'])) {
      throw forbidden('No access to this location');
    }
    if (receipt.receivedById === user.id) {
      throw forbidden('Rejector must be different from the receiver');
    }
    if (receipt.status !== 'SUBMITTED') {
      throw conflict(`Receipt must be SUBMITTED before it can be rejected`);
    }

    const lineIds = receipt.lines.map((l) => l.id);
    if (lineIds.length > 0) {
      await tx.goodsReceiptSerial.updateMany({
        where: { tenantId: user.tenantId, receiptLineId: { in: lineIds }, releasedAt: null },
        data: { releasedAt: new Date() },
      });
    }

    return tx.goodsReceipt.update({
      where: { id: receipt.id },
      data: {
        status: 'REJECTED',
        rejectedById: user.id,
        rejectedAt: new Date(),
        rejectionReason: trimmedReason,
      },
      select: {
        id: true,
        tenantId: true,
        purchaseOrderId: true,
        locationId: true,
        status: true,
        receivedById: true,
        receivedAt: true,
        submittedById: true,
        submittedAt: true,
        rejectedById: true,
        rejectedAt: true,
        rejectionReason: true,
      },
    });
  });
}
