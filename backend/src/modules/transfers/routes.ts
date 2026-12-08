// Roberto C Kakui
import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { validationError } from '../../utils/errors.js';
import { idempotencyFrom } from '../../utils/idempotency.js';
import { param } from '../../utils/params.js';
import { dispatchTransfer, listTransfers, receiveTransfer } from './service.js';

export const transfersRouter = Router();

const dispatchSchema = z.object({
  fromLocationId: z.string().min(1),
  toLocationId: z.string().min(1),
  reference: z.string().max(100).optional(),
  lines: z
    .array(
      z.object({
        variantId: z.string().min(1),
        qty: z.number().int().positive(),
        serialNumbers: z.array(z.string().min(1)).optional(),
      }),
    )
    .min(1),
});

const receiveSchema = z
  .object({
    lines: z.array(z.object({ variantId: z.string().min(1), qtyReceived: z.number().int().nonnegative() })).min(1),
  })
  .optional();

transfersRouter.get('/', async (req, res) => {
  const status = req.query.status === 'DISPATCHED' || req.query.status === 'RECEIVED' ? req.query.status : undefined;
  res.json(await listTransfers(req.user!.tenantId, status));
});

transfersRouter.post('/', requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'PICKER'), async (req, res) => {
  const parsed = dispatchSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  res.status(201).json(await dispatchTransfer(req.user!, parsed.data, idempotencyFrom(req)));
});

transfersRouter.post('/:id/receive', requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'STORE_STAFF'), async (req, res) => {
  const parsed = receiveSchema.safeParse(req.body ?? undefined);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  res.json(await receiveTransfer(req.user!, param(req.params.id), parsed.data?.lines, idempotencyFrom(req)));
});
