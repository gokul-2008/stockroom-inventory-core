// Roberto C Kakui
// Reads the optional Idempotency-Key header. A repeated key makes the ledger reject the movement,
// so the whole request is rolled back and answered with 409 DUPLICATE_REQUEST.
import type { Request } from 'express';
import { validationError } from './errors.js';

const KEY_FORMAT = /^[A-Za-z0-9_.:-]{8,100}$/;

export interface IdempotencyOptions {
  idempotencyKey?: string;
}

export function idempotencyFrom(req: Request): IdempotencyOptions {
  const key = req.header('idempotency-key');
  if (key === undefined) return {};
  if (!KEY_FORMAT.test(key)) {
    throw validationError({ header: 'Idempotency-Key must be 8-100 characters: letters, numbers, _ . : -' });
  }
  return { idempotencyKey: key };
}

/** One request can write several movements; each gets its own derived key. */
export function movementKey(opts: IdempotencyOptions | undefined, operation: string, index: number) {
  return opts?.idempotencyKey ? `${opts.idempotencyKey}:${operation}:${index}` : undefined;
}
