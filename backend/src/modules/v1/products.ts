// Rc2 Kakui
// Item search at the fixed address GET /api/v1/products?search= (BRD Annexure A.3 and R7):
// by model name, by SKU, barcode or serial/IMEI, or by the last digits of a serial typed by hand.
import { Router } from 'express';
import { prisma } from '../../config/prisma.js';

export const productsV1Router = Router();

const MIN_SERIAL_SUFFIX = 5;

productsV1Router.get('/', async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const contains = { contains: search, mode: 'insensitive' as const };

  res.json(
    await prisma.product.findMany({
      where: {
        tenantId: req.user!.tenantId,
        ...(search && {
          OR: [
            { name: contains },
            { variants: { some: { OR: [{ sku: contains }, { barcode: contains }] } } },
            { variants: { some: { serials: { some: { serialNumber: { equals: search, mode: 'insensitive' } } } } } },
            ...(search.length >= MIN_SERIAL_SUFFIX
              ? [{ variants: { some: { serials: { some: { serialNumber: { endsWith: search, mode: 'insensitive' as const } } } } } }]
              : []),
          ],
        }),
      },
      include: { variants: true },
      orderBy: { name: 'asc' },
    }),
  );
});
