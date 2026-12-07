import type { MovementType } from '@prisma/client';
import { z } from 'zod';
import { unprocessable } from '../../utils/errors.js';
import type { MovementInput } from './types.js';

export const movementTypeSchema = z.enum([
  'RECEIPT',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'ADJUSTMENT',
  'SALE',
  'RETURN',
]);

export const onHandQuerySchema = z.object({
  locationId: z.string().min(1, 'locationId is required'),
  variantId: z.string().min(1).optional(),
});

export const movementHistoryQuerySchema = z.object({
  locationId: z.string().min(1).optional(),
  variantId: z.string().min(1).optional(),
  type: movementTypeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const POSITIVE_TYPES: ReadonlySet<MovementType> = new Set([
  'RECEIPT',
  'TRANSFER_IN',
  'RETURN',
]);

const NEGATIVE_TYPES: ReadonlySet<MovementType> = new Set([
  'TRANSFER_OUT',
  'SALE',
]);

/**
 * Validates sign, integer, and required identifier rules for a stock movement.
 * ADJUSTMENT allows either positive or negative quantities, but never zero.
 */
export function validateMovementInput(input: MovementInput): void {
  if (!input.tenantId || !input.variantId || !input.locationId || !input.actorId) {
    throw unprocessable('Movement requires tenantId, variantId, locationId, and actorId');
  }

  if (!Number.isInteger(input.qty) || input.qty === 0) {
    throw unprocessable('Movement quantity must be a non-zero integer');
  }

  if (POSITIVE_TYPES.has(input.type) && input.qty < 0) {
    throw unprocessable(`Movement type ${input.type} requires a positive quantity`);
  }

  if (NEGATIVE_TYPES.has(input.type) && input.qty > 0) {
    throw unprocessable(`Movement type ${input.type} requires a negative quantity`);
  }
}
