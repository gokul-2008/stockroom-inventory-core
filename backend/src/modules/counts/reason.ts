// Rc2 Kakui
// Fixed reasons for a stock adjustment (BRD rule 9 and R25).
import { z } from 'zod';

export const reasonFields = {
  reason: z.enum(['DAMAGED', 'THEFT_SUSPECTED', 'MISCOUNT', 'FOUND', 'WRONG_UNIT_RECEIVED', 'OTHER']),
  note: z.string().trim().min(1).max(500).optional(),
};

export const needsNote = (v: { reason?: string; note?: string }) => v.reason !== 'OTHER' || Boolean(v.note);
export const NOTE_MESSAGE = { message: 'A note is required for OTHER', path: ['note'] };

export const approvalSchema = z.object(reasonFields).refine(needsNote, NOTE_MESSAGE);
export type Approval = z.infer<typeof approvalSchema>;
