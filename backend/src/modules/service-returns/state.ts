// Roberto C Kakui
// Service order life cycle. Stock moves only through transfers; these statuses track the repair itself.
import type { ServiceOrderStatus } from '@prisma/client';

const NEXT: Record<ServiceOrderStatus, ServiceOrderStatus[]> = {
  SENT: ['AT_SERVICE_CENTRE'],
  AT_SERVICE_CENTRE: ['IN_REPAIR', 'UNREPAIRABLE'],
  IN_REPAIR: ['REPAIRED', 'UNREPAIRABLE'],
  REPAIRED: ['RETURN_SENT'],
  UNREPAIRABLE: ['RETURN_SENT'],
  RETURN_SENT: ['CLOSED'],
  CLOSED: [],
};

/** Statuses a person sets by hand. The others follow the transfers (dispatch, receipt, return). */
export const MANUAL_STATUSES: ServiceOrderStatus[] = ['IN_REPAIR', 'REPAIRED', 'UNREPAIRABLE'];

/** A device can be sent back once the repair has an outcome. */
export const RETURNABLE_STATUSES: ServiceOrderStatus[] = ['REPAIRED', 'UNREPAIRABLE'];

export function canTransition(from: ServiceOrderStatus, to: ServiceOrderStatus): boolean {
  return NEXT[from].includes(to);
}
