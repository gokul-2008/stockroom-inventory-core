import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { validationError } from '../../utils/errors.js';
import { idempotencyFrom } from '../../utils/idempotency.js';
import { param } from '../../utils/params.js';
import {
  approveReceipt,
  createPurchaseOrder,
  createReceipt,
  deleteDraftReceipt,
  getPurchaseOrder,
  getReceipt,
  rejectReceipt,
  submitReceipt,
} from './service.js';

export const receivingRouter = Router();

const createPurchaseOrderSchema = z.object({
  locationId: z.string().min(1),
  poNumber: z.string().min(1).max(100),
  supplierName: z.string().min(1).max(200),
  reference: z.string().max(100).optional(),
  lines: z
    .array(
      z.object({
        variantId: z.string().min(1),
        qtyOrdered: z.number().int().positive(),
        notes: z.string().optional(),
      }),
    )
    .min(1),
});

const createReceiptSchema = z.object({
  purchaseOrderId: z.string().min(1),
  lines: z
    .array(
      z.object({
        purchaseOrderLineId: z.string().min(1),
        batchId: z.string().min(1).optional(),
        qtyAccepted: z.number().int().nonnegative(),
        qtyRejected: z.number().int().nonnegative().optional(),
        serialNumbers: z.array(z.string().min(1)).optional(),
      }),
    )
    .min(1),
});

const rejectReceiptSchema = z.object({
  reason: z.string().min(1).max(1000),
});

receivingRouter.post(
  '/purchase-orders',
  requireRole('ADMIN', 'WAREHOUSE_MANAGER'),
  async (req, res) => {
    const parsed = createPurchaseOrderSchema.safeParse(req.body);
    if (!parsed.success) throw validationError(parsed.error.flatten());
    res.status(201).json(await createPurchaseOrder(req.user!, parsed.data));
  },
);

receivingRouter.get(
  '/purchase-orders/:id',
  requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'PICKER', 'STORE_STAFF', 'READ_ONLY'),
  async (req, res) => {
    res.json(await getPurchaseOrder(req.user!, param(req.params.id)));
  },
);

receivingRouter.post(
  '/receipts',
  requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'PICKER', 'STORE_STAFF'),
  async (req, res) => {
    const parsed = createReceiptSchema.safeParse(req.body);
    if (!parsed.success) throw validationError(parsed.error.flatten());
    res.status(201).json(await createReceipt(req.user!, parsed.data, idempotencyFrom(req)));
  },
);

receivingRouter.get(
  '/receipts/:id',
  requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'PICKER', 'STORE_STAFF'),
  async (req, res) => {
    res.json(await getReceipt(req.user!, param(req.params.id)));
  },
);

receivingRouter.delete(
  '/receipts/:id',
  requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'PICKER', 'STORE_STAFF'),
  async (req, res) => {
    res.json(await deleteDraftReceipt(req.user!, param(req.params.id)));
  },
);

receivingRouter.post(
  '/receipts/:id/submit',
  requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'PICKER', 'STORE_STAFF'),
  async (req, res) => {
    res.json(await submitReceipt(req.user!, param(req.params.id)));
  },
);

receivingRouter.post(
  '/receipts/:id/approve',
  requireRole('ADMIN', 'WAREHOUSE_MANAGER'),
  async (req, res) => {
    res.json(await approveReceipt(req.user!, param(req.params.id), idempotencyFrom(req)));
  },
);

receivingRouter.post(
  '/receipts/:id/reject',
  requireRole('ADMIN', 'WAREHOUSE_MANAGER'),
  async (req, res) => {
    const parsed = rejectReceiptSchema.safeParse(req.body);
    if (!parsed.success) throw validationError(parsed.error.flatten());
    res.json(await rejectReceipt(req.user!, param(req.params.id), parsed.data.reason));
  },
);
