// Roberto C Kakui
// Catalogue: products, variants (size/colour) with SKU and barcode unique per tenant, and serials/IMEI.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { canAccessLocation, requireRole } from '../../middleware/auth.js';
import { validationError, conflict, forbidden, notFound } from '../../utils/errors.js';
import { countryCode } from '../../utils/country.js';
import { param } from '../../utils/params.js';

export const itemsRouter = Router();

const variantInput = z.object({
  sku: z.string().min(1).max(60),
  barcode: z.string().min(1).max(60),
  size: z.string().max(30).optional(),
  colour: z.string().max(30).optional(),
});

const productSchema = z.object({
  name: z.string().min(1).max(160),
  uom: z.string().min(1).max(10).default('EA'),
  perishable: z.boolean().default(false),
  countryOfOrigin: countryCode.optional(),
  variants: z.array(variantInput).min(1),
});

const patchProductSchema = productSchema.omit({ variants: true }).partial();

// locationId: where the devices are now. Without it the serials are registered but cannot be
// dispatched until a receipt places them at a location.
const serialsSchema = z.object({
  serialNumbers: z.array(z.string().min(1)).min(1),
  locationId: z.string().min(1).optional(),
});

async function assertUniqueCodes(tenantId: string, variants: z.infer<typeof variantInput>[]) {
  const skus = variants.map((v) => v.sku);
  const barcodes = variants.map((v) => v.barcode);
  if (new Set(skus).size !== skus.length || new Set(barcodes).size !== barcodes.length) {
    throw conflict('SKU or barcode repeated within the same request');
  }
  const clash = await prisma.variant.findFirst({
    where: { tenantId, OR: [{ sku: { in: skus } }, { barcode: { in: barcodes } }] },
    select: { sku: true, barcode: true },
  });
  if (clash) throw conflict(`SKU or barcode already exists in this tenant (${clash.sku})`);
}

itemsRouter.get('/products', async (req, res) => {
  res.json(
    await prisma.product.findMany({
      where: { tenantId: req.user!.tenantId },
      include: { variants: true },
      orderBy: { name: 'asc' },
    }),
  );
});

itemsRouter.post('/products', requireRole('ADMIN', 'WAREHOUSE_MANAGER'), async (req, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  const { tenantId } = req.user!;
  const { variants, ...data } = parsed.data;
  await assertUniqueCodes(tenantId, variants);

  const product = await prisma.product.create({
    data: {
      ...data,
      tenantId,
      variants: { create: variants.map((v) => ({ ...v, tenantId })) },
    },
    include: { variants: true },
  });
  res.status(201).json(product);
});

itemsRouter.get('/products/:id', async (req, res) => {
  const product = await prisma.product.findFirst({
    where: { id: param(req.params.id), tenantId: req.user!.tenantId },
    include: { variants: true },
  });
  if (!product) throw notFound('Product');
  res.json(product);
});

itemsRouter.patch('/products/:id', requireRole('ADMIN', 'WAREHOUSE_MANAGER'), async (req, res) => {
  const parsed = patchProductSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  const product = await prisma.product.findFirst({ where: { id: param(req.params.id), tenantId: req.user!.tenantId } });
  if (!product) throw notFound('Product');
  res.json(await prisma.product.update({ where: { id: product.id }, data: parsed.data, include: { variants: true } }));
});

itemsRouter.post('/products/:id/variants', requireRole('ADMIN', 'WAREHOUSE_MANAGER'), async (req, res) => {
  const parsed = variantInput.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  const { tenantId } = req.user!;
  const product = await prisma.product.findFirst({ where: { id: param(req.params.id), tenantId } });
  if (!product) throw notFound('Product');
  await assertUniqueCodes(tenantId, [parsed.data]);
  res.status(201).json(await prisma.variant.create({ data: { ...parsed.data, tenantId, productId: product.id } }));
});

itemsRouter.get('/variants/by-barcode/:barcode', async (req, res) => {
  const variant = await prisma.variant.findFirst({
    where: { tenantId: req.user!.tenantId, barcode: param(req.params.barcode) },
    include: { product: true },
  });
  if (!variant) throw notFound('Variant');
  res.json(variant);
});

// Registers serials/IMEI for a variant. Each serial is unique within the tenant.
itemsRouter.post('/variants/:id/serials', requireRole('ADMIN', 'WAREHOUSE_MANAGER'), async (req, res) => {
  const parsed = serialsSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  const user = req.user!;
  const { tenantId } = user;
  const { serialNumbers, locationId } = parsed.data;
  const variant = await prisma.variant.findFirst({ where: { id: param(req.params.id), tenantId } });
  if (!variant) throw notFound('Variant');

  if (locationId) {
    const location = await prisma.location.findFirst({ where: { id: locationId, tenantId } });
    if (!location) throw notFound('Location');
    if (!canAccessLocation(user, location.id)) throw forbidden('No access to this location');
  }

  if (new Set(serialNumbers).size !== serialNumbers.length) {
    throw conflict('Serial repeated within the same request');
  }
  const existing = await prisma.serial.findFirst({
    where: { tenantId, serialNumber: { in: serialNumbers } },
    select: { serialNumber: true },
  });
  if (existing) throw conflict(`Serial already registered: ${existing.serialNumber}`);

  await prisma.serial.createMany({
    data: serialNumbers.map((serialNumber) => ({
      tenantId,
      variantId: variant.id,
      serialNumber,
      locationId: locationId ?? null,
    })),
  });
  res.status(201).json({ created: parsed.data.serialNumbers.length });
});

// Batches (lots) of a variant, with expiry dates used for FEFO. Stock per batch comes from the ledger.
const batchSchema = z
  .object({
    variantId: z.string().min(1),
    batchNumber: z.string().trim().min(1).max(60),
    expiresAt: z.string().datetime().optional(),
    receivedAt: z.string().datetime().optional(),
    countryOfOrigin: countryCode.optional(),
  })
  .refine((b) => !b.expiresAt || !b.receivedAt || new Date(b.expiresAt) > new Date(b.receivedAt), {
    message: 'expiresAt must be after receivedAt',
    path: ['expiresAt'],
  });

itemsRouter.post('/batches', requireRole('ADMIN', 'WAREHOUSE_MANAGER'), async (req, res) => {
  const parsed = batchSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  const { tenantId } = req.user!;
  const variant = await prisma.variant.findFirst({ where: { id: parsed.data.variantId, tenantId } });
  if (!variant) throw notFound('Variant');

  // A batch number is unique per company and variant; a duplicate returns 409 DUPLICATE_RECORD.
  const batch = await prisma.batch.create({
    data: {
      tenantId,
      variantId: variant.id,
      batchNumber: parsed.data.batchNumber,
      expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null,
      receivedAt: parsed.data.receivedAt ? new Date(parsed.data.receivedAt) : undefined,
      countryOfOrigin: parsed.data.countryOfOrigin ?? null,
    },
  });
  res.status(201).json(batch);
});

// Earliest expiry first (FEFO order); batches without an expiry date come last.
itemsRouter.get('/batches', async (req, res) => {
  const { tenantId } = req.user!;
  const variantId = typeof req.query.variantId === 'string' ? req.query.variantId : undefined;
  res.json(
    await prisma.batch.findMany({
      where: { tenantId, ...(variantId ? { variantId } : {}) },
      orderBy: [{ expiresAt: { sort: 'asc', nulls: 'last' } }, { batchNumber: 'asc' }],
    }),
  );
});

itemsRouter.get('/batches/:id', async (req, res) => {
  const batch = await prisma.batch.findFirst({ where: { id: param(req.params.id), tenantId: req.user!.tenantId } });
  if (!batch) throw notFound('Batch');
  res.json(batch);
});
