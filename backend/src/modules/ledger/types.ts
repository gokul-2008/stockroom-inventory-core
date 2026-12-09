import type { MovementType, Prisma } from '@prisma/client';

export type Tx = Prisma.TransactionClient;

export interface MovementInput {
  tenantId: string;
  variantId: string;
  locationId: string;
  type: MovementType;
  /** Signed integer quantity: positive adds stock, negative removes it. */
  qty: number;
  reference?: string;
  /** Optional batch (lot) of the variant, needed for FEFO and expiry tracking. */
  batchId?: string;
  /** Client-supplied key; a repeated key is rejected so the same request cannot create two movements. */
  idempotencyKey?: string;
  actorId: string;
}

export interface StockBalance {
  variantId: string;
  locationId: string;
  qty: number;
}

export interface OnHandQuery {
  locationId: string;
  variantId?: string;
}

export interface MovementHistoryQuery {
  locationId?: string;
  variantId?: string;
  type?: MovementType;
  limit: number;
  offset: number;
}
