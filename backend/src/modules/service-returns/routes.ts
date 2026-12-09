// Roberto C Kakui
// Service centre: devices are shipped with the two-step transfer, and each device gets a service order
// with its own statuses and history (repair tracking separate from stock, as agreed with the team).
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireRole } from '../../middleware/auth.js';
import { idempotencyFrom } from '../../utils/idempotency.js';
import { notFound, unprocessable, validationError } from '../../utils/errors.js';
import { param } from '../../utils/params.js';
import { dispatchTransfer, receiveTransfer } from '../transfers/service.js';
import { attachReturn, changeStatus, getOrder, listOrders, onServiceTransferReceived, openOrders } from './service.js';

export const serviceReturnsRouter = Router();

const STAFF = ['ADMIN', 'WAREHOUSE_MANAGER', 'STORE_STAFF'] as const;

const serialsSchema = z
  .array(z.object({ variantId: z.string().min(1), serialNumbers: z.array(z.string().min(1)).min(1) }))
  .min(1);

const sendSchema = z.object({
  fromLocationId: z.string().min(1),
  serviceCentreId: z.string().min(1),
  reference: z.string().max(100).optional(),
  issue: z.string().trim().max(500).optional(),
  serials: serialsSchema,
});

const returnSchema = z.object({
  serviceCentreId: z.string().min(1),
  toLocationId: z.string().min(1),
  reference: z.string().max(100).optional(),
  serials: serialsSchema,
});

const statusSchema = z.object({
  status: z.enum(['IN_REPAIR', 'REPAIRED', 'UNREPAIRABLE']),
  note: z.string().trim().max(500).optional(),
});

const listStatus = z
  .enum(['SENT', 'AT_SERVICE_CENTRE', 'IN_REPAIR', 'REPAIRED', 'UNREPAIRABLE', 'RETURN_SENT', 'CLOSED'])
  .optional();

async function assertServiceCentre(tenantId: string, id: string) {
  const loc = await prisma.location.findFirst({ where: { id, tenantId } });
  if (!loc) throw notFound('Service centre');
  if (loc.type !== 'SERVICE_CENTRE') throw unprocessable('Location is not a service centre');
  return loc;
}

const linesOf = (serials: z.infer<typeof serialsSchema>) =>
  serials.map((s) => ({ variantId: s.variantId, qty: s.serialNumbers.length, serialNumbers: s.serialNumbers }));

// Shipment to the service centre: one service order per device, status SENT.
serviceReturnsRouter.post('/dispatch', requireRole(...STAFF), async (req, res) => {
  const parsed = sendSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  const user = req.user!;
  await assertServiceCentre(user.tenantId, parsed.data.serviceCentreId);
  const transfer = await dispatchTransfer(
    user,
    {
      fromLocationId: parsed.data.fromLocationId,
      toLocationId: parsed.data.serviceCentreId,
      reference: parsed.data.reference ?? 'SERVICE_DISPATCH',
      lines: linesOf(parsed.data.serials),
    },
    { ...idempotencyFrom(req), onDispatched: (tx, t) => openOrders(tx, user, t, parsed.data.issue) },
  );
  res.status(201).json(transfer);
});

// Return to a store or warehouse: every device needs a repair outcome (REPAIRED or UNREPAIRABLE).
serviceReturnsRouter.post('/returns', requireRole(...STAFF), async (req, res) => {
  const parsed = returnSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  const user = req.user!;
  await assertServiceCentre(user.tenantId, parsed.data.serviceCentreId);
  const transfer = await dispatchTransfer(
    user,
    {
      fromLocationId: parsed.data.serviceCentreId,
      toLocationId: parsed.data.toLocationId,
      reference: parsed.data.reference ?? 'SERVICE_RETURN',
      lines: linesOf(parsed.data.serials),
    },
    { ...idempotencyFrom(req), onDispatched: (tx, t) => attachReturn(tx, user, t) },
  );
  res.status(201).json(transfer);
});

// Receipt of a shipment (device arrives at the centre) or a return (order closed).
serviceReturnsRouter.post('/:transferId/receive', requireRole(...STAFF), async (req, res) => {
  const user = req.user!;
  res.json(
    await receiveTransfer(user, param(req.params.transferId), undefined, {
      ...idempotencyFrom(req),
      onReceived: (tx, t) => onServiceTransferReceived(tx, user, t),
    }),
  );
});

serviceReturnsRouter.get('/orders', async (req, res) => {
  const status = listStatus.safeParse(req.query.status);
  if (!status.success) throw validationError(status.error.flatten());
  res.json(await listOrders(req.user!.tenantId, status.data));
});

serviceReturnsRouter.get('/orders/:id', async (req, res) => {
  res.json(await getOrder(req.user!.tenantId, param(req.params.id)));
});

// Manual repair progress.
serviceReturnsRouter.post('/orders/:id/status', requireRole(...STAFF), async (req, res) => {
  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  res.json(await changeStatus(req.user!, param(req.params.id), parsed.data.status, parsed.data.note));
});
