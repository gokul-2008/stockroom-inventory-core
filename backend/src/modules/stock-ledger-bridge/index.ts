// Roberto C Kakui
// Single entry point for every stock change made by Roberto C Kakui's modules (transfers, counts, service centre).
// Delegates directly to Gokul's shared Stock Ledger service while preserving caller signatures.
export type { MovementInput, Tx } from '../ledger/types.js';
export { onHand, recordMovement } from '../ledger/service.js';
