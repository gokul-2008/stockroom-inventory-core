// Roberto C Kakui
// Shipment to a service centre and returns. Reuses the two-step transfer:
// a shipment is a transfer to a SERVICE_CENTRE location; a return is the transfer back.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireRole } from '../../middleware/auth.js';
import { dispatchTransfer, receiveTransfer } from '../transfers/service.js';
import { validationError, notFound, unprocessable } from '../../utils/errors.js';
import { param } from '../../utils/params.js';

export const serviceReturnsRouter = Router();

const sendSchema = z.object({
  fromLocationId: z.string().min(1),
  serviceCentreId: z.string().min(1),
  reference: z.string().max(100).optional(),
  serials: z.array(z.object({ variantId: z.string().min(1), serialNumbers: z.array(z.string().min(1)).min(1) })).min(1),
});

const returnSchema = z.object({
  serviceCentreId: z.string().min(1),
  toLocationId: z.string().min(1),
  reference: z.string().max(100).optional(),
  serials: z.array(z.object({ variantId: z.string().min(1), serialNumbers: z.array(z.string().min(1)).min(1) })).min(1),
});

async function assertServiceCentre(tenantId: string, id: string) {
  const loc = await prisma.location.findFirst({ where: { id, tenantId } });
  if (!loc) throw notFound('Service centre');
  if (loc.type !== 'SERVICE_CENTRE') throw unprocessable('Destination is not a service centre');
  return loc;
}

// Shipment: serials leave the source location for the service centre.
serviceReturnsRouter.post('/dispatch', requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'STORE_STAFF'), async (req, res) => {
  const parsed = sendSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  await assertServiceCentre(req.user!.tenantId, parsed.data.serviceCentreId);
  const transfer = await dispatchTransfer(req.user!, {
    fromLocationId: parsed.data.fromLocationId,
    toLocationId: parsed.data.serviceCentreId,
    reference: parsed.data.reference ?? 'SERVICE_DISPATCH',
    lines: parsed.data.serials.map((s) => ({ variantId: s.variantId, qty: s.serialNumbers.length, serialNumbers: s.serialNumbers })),
  });
  res.status(201).json(transfer);
});

// Return: serials come back from the service centre to the destination location.
serviceReturnsRouter.post('/returns', requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'STORE_STAFF'), async (req, res) => {
  const parsed = returnSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  await assertServiceCentre(req.user!.tenantId, parsed.data.serviceCentreId);
  const transfer = await dispatchTransfer(req.user!, {
    fromLocationId: parsed.data.serviceCentreId,
    toLocationId: parsed.data.toLocationId,
    reference: parsed.data.reference ?? 'SERVICE_RETURN',
    lines: parsed.data.serials.map((s) => ({ variantId: s.variantId, qty: s.serialNumbers.length, serialNumbers: s.serialNumbers })),
  });
  res.status(201).json(transfer);
});

// Receiving a shipment or return follows the same transfer flow.
serviceReturnsRouter.post('/:transferId/receive', requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'STORE_STAFF'), async (req, res) => {
  res.json(await receiveTransfer(req.user!, param(req.params.transferId)));
});
