// Roberto C Kakui
import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { validationError } from '../../utils/errors.js';
import { idempotencyFrom } from '../../utils/idempotency.js';
import { param } from '../../utils/params.js';
import { approvalSchema, needsNote, NOTE_MESSAGE, reasonFields } from './reason.js';
import { approveCount, closeCount, createCount, decideVariance, listSubmittedCounts, recordCountLine, submitCount } from './service.js';

export const countsRouter = Router();

const createSchema = z.object({
  locationId: z.string().min(1),
  category: z.enum(['MOBILE', 'LAPTOP', 'TV', 'ACCESSORY']).optional(),
  brand: z.string().trim().min(1).max(60).optional(),
});
const lineSchema = z.object({ variantId: z.string().min(1), countedQty: z.number().int().nonnegative() });
const decisionSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('APPROVED'), ...reasonFields }),
  z.object({ decision: z.literal('REJECTED') }),
]);

countsRouter.get('/', requireRole('ADMIN', 'WAREHOUSE_MANAGER'), async (req, res) => {
  res.json(await listSubmittedCounts(req.user!.tenantId));
});

countsRouter.post('/', requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'PICKER'), async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  res.status(201).json(await createCount(req.user!, parsed.data.locationId, parsed.data));
});

countsRouter.post('/:id/lines', requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'PICKER'), async (req, res) => {
  const parsed = lineSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  res.json(await recordCountLine(req.user!, param(req.params.id), parsed.data));
});

countsRouter.post('/:id/submit', requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'PICKER'), async (req, res) => {
  res.json(await submitCount(req.user!, param(req.params.id)));
});

// Only a manager or admin can decide variances.
countsRouter.post(
  '/:id/lines/:lineId/decision',
  requireRole('ADMIN', 'WAREHOUSE_MANAGER'),
  async (req, res) => {
    const parsed = decisionSchema.safeParse(req.body);
    if (!parsed.success) throw validationError(parsed.error.flatten());
    const approval = parsed.data.decision === 'APPROVED' ? parsed.data : undefined;
    if (approval && !needsNote(approval)) throw validationError({ note: [NOTE_MESSAGE.message] });
    res.json(
      await decideVariance(
        req.user!,
        param(req.params.id),
        param(req.params.lineId),
        parsed.data.decision,
        approval,
        idempotencyFrom(req),
      ),
    );
  },
);

countsRouter.post('/:id/approve', requireRole('ADMIN', 'WAREHOUSE_MANAGER'), async (req, res) => {
  const parsed = approvalSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw validationError(parsed.error.flatten());
  res.json(await approveCount(req.user!, param(req.params.id), parsed.data, idempotencyFrom(req)));
});

countsRouter.post('/:id/close', requireRole('ADMIN', 'WAREHOUSE_MANAGER'), async (req, res) => {
  res.json(await closeCount(req.user!, param(req.params.id)));
});
