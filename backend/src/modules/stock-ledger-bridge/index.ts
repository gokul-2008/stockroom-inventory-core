// Roberto C Kakui
// Single entry point for every stock change made by Roberto C Kakui's modules (transfers, counts, service centre).
// TEMPORARY: writes StockMovement directly. When Gokul's common ledger service is ready,
// only this file changes; callers keep the same functions.
import type { MovementType, Prisma } from '@prisma/client';

export type Tx = Prisma.TransactionClient;

export interface MovementInput {
  tenantId: string;
  variantId: string;
  locationId: string;
  type: MovementType;
  /** Signed quantity: positive adds stock, negative removes it. */
  qty: number;
  reference?: string;
  /** Optional batch (lot) of the variant, needed for FEFO and expiry tracking. */
  batchId?: string;
  /** Client-supplied key; a repeated key is rejected so the same request cannot create two movements. */
  idempotencyKey?: string;
  actorId: string;
}

export async function recordMovement(tx: Tx, input: MovementInput) {
  return tx.stockMovement.create({ data: input });
}

/** Balance derived from movements (never stored directly). */
export async function onHand(tx: Tx, tenantId: string, variantId: string, locationId: string): Promise<number> {
  const agg = await tx.stockMovement.aggregate({
    where: { tenantId, variantId, locationId },
    _sum: { qty: true },
  });
  return agg._sum.qty ?? 0;
}
