// Rc2 Kakui
// Read-only stock at the fixed address GET /api/v1/stock?productId= (BRD Annexure A.3): stock by site,
// with units on the way. Any user of the company sees every site (R2). Dispatched units have already
// left the source in the ledger and are not yet at the destination (R19).
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { notFound, validationError } from '../../utils/errors.js';

export const stockV1Router = Router();

const querySchema = z.object({ productId: z.string().min(1) });

stockV1Router.get('/', async (req, res) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  const { tenantId } = req.user!;
  const { productId } = parsed.data;

  const product = await prisma.product.findFirst({
    where: { id: productId, tenantId },
    include: { variants: { select: { id: true } } },
  });
  if (!product) throw notFound('Product');
  const variantIds = product.variants.map((v) => v.id);

  // One snapshot: a receipt between the two queries must not count the same units twice.
  const [locations, balances, travelling, short, demos] = await prisma.$transaction(
    async (tx) => [
      await tx.location.findMany({ where: { tenantId }, orderBy: { name: 'asc' } }),
      await tx.stockMovement.groupBy({
        by: ['locationId', 'variantId'],
        where: { tenantId, variantId: { in: variantIds } },
        _sum: { qty: true },
      }),
      await tx.transferLine.findMany({
        where: { variantId: { in: variantIds }, transfer: { tenantId, status: 'DISPATCHED' } },
        select: { qtyDispatched: true, transfer: { select: { toLocationId: true } } },
      }),
      await tx.transferLine.findMany({
        where: {
          variantId: { in: variantIds },
          transfer: { tenantId, shortfallReason: { not: null }, shortfallClosedAt: null },
        },
        select: { qtyDispatched: true, qtyReceived: true, transfer: { select: { toLocationId: true } } },
      }),
      await tx.serial.findMany({
        where: { tenantId, variantId: { in: variantIds }, condition: 'DEMO', status: 'IN_STOCK' },
        select: { locationId: true },
      }),
    ] as const,
    { isolationLevel: 'RepeatableRead' },
  );

  const missing = (lines: typeof short) =>
    lines.reduce((sum, line) => sum + line.qtyDispatched - (line.qtyReceived ?? 0), 0);

  const sites = locations.map((location) => {
    const variants = balances
      .filter((b) => b.locationId === location.id)
      .map((b) => ({ variantId: b.variantId, onHand: b._sum.qty ?? 0 }));
    const onHand = variants.reduce((sum, v) => sum + v.onHand, 0);
    // Demo units are held but are not for sale (R31).
    const demo = demos.filter((unit) => unit.locationId === location.id).length;
    return {
      locationId: location.id,
      code: location.code,
      name: location.name,
      type: location.type,
      onHand,
      demo,
      sellable: location.type === 'SERVICE_CENTRE' ? 0 : onHand - demo,
      incoming: travelling
        .filter((line) => line.transfer.toLocationId === location.id)
        .reduce((sum, line) => sum + line.qtyDispatched, 0),
      shortfall: missing(short.filter((line) => line.transfer.toLocationId === location.id)),
      variants,
    };
  });

  res.json({
    productId,
    inTransit: travelling.reduce((sum, line) => sum + line.qtyDispatched, 0),
    shortfall: missing(short),
    sites,
  });
});
