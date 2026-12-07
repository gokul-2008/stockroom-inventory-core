import { Router } from 'express';
import { validationError } from '../../utils/errors.js';
import { getLocationStock, getMovementHistory } from './service.js';
import { movementHistoryQuerySchema, onHandQuerySchema } from './validation.js';

export const ledgerRouter = Router();

ledgerRouter.get('/on-hand', async (req, res) => {
  const parsed = onHandQuerySchema.safeParse(req.query);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  res.json(await getLocationStock(req.user!, parsed.data));
});

ledgerRouter.get('/movements', async (req, res) => {
  const parsed = movementHistoryQuerySchema.safeParse(req.query);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  res.json(await getMovementHistory(req.user!, parsed.data));
});
