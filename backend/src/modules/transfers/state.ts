// Roberto C Kakui
// State machine for transfers between locations: DISPATCHED -> RECEIVED. Any other transition is illegal.
export type TransferState = 'DISPATCHED' | 'RECEIVED';

const allowed: Record<TransferState, TransferState[]> = {
  DISPATCHED: ['RECEIVED'],
  RECEIVED: [],
};

export function canTransition(from: TransferState, to: TransferState): boolean {
  return allowed[from].includes(to);
}

/** Throws if the transition is not allowed. Used before any database write. */
export function assertTransition(from: TransferState, to: TransferState): void {
  if (!canTransition(from, to)) {
    throw new Error(`Illegal transition: ${from} -> ${to}`);
  }
}
