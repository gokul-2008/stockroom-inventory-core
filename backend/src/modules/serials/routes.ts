// Rc2 Kakui
// Units addressed by the number that is scanned (serial or IMEI).
import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { validationError } from '../../utils/errors.js';
import { param } from '../../utils/params.js';
import { convertToOpenBox, findUnit, markDemo, sellUnit } from './service.js';

export const serialsRouter = Router();

const reasonSchema = z.object({ reason: z.string().trim().min(1).max(500) });
const saleSchema = z.object({ billNumber: z.string().trim().min(1).max(60) });

serialsRouter.get('/:serial', async (req, res) => {
  res.json(await findUnit(req.user!, param(req.params.serial)));
});

serialsRouter.post('/:serial/demo', requireRole('ADMIN', 'WAREHOUSE_MANAGER'), async (req, res) => {
  res.json(await markDemo(req.user!, param(req.params.serial)));
});

serialsRouter.post('/:serial/open-box', requireRole('ADMIN'), async (req, res) => {
  const parsed = reasonSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  res.json(await convertToOpenBox(req.user!, param(req.params.serial), parsed.data.reason));
});

serialsRouter.post('/:serial/sell', requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'STORE_STAFF'), async (req, res) => {
  const parsed = saleSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  res.json(await sellUnit(req.user!, param(req.params.serial), parsed.data.billNumber));
});
