// Roberto C Kakui
// Team-wide API error format: { error: { code, message, details } }
import type { ErrorRequestHandler } from 'express';
import { Prisma } from '@prisma/client';
import { MulterError } from 'multer';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const validationError = (details?: unknown) =>
  new HttpError(400, 'VALIDATION_ERROR', 'Invalid data', details);
export const badRequest = (msg: string, details?: unknown) => new HttpError(400, 'BAD_REQUEST', msg, details);
export const unauthorized = (msg = 'Not authenticated') => new HttpError(401, 'UNAUTHORIZED', msg);
export const forbidden = (msg = 'You do not have permission for this action') =>
  new HttpError(403, 'FORBIDDEN', msg);
export const notFound = (what: string) => new HttpError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (msg: string, details?: unknown) => new HttpError(409, 'CONFLICT', msg, details);
export const unprocessable = (msg: string, details?: unknown) =>
  new HttpError(422, 'UNPROCESSABLE_ENTITY', msg, details);

export function errorBody(code: string, message: string, details?: unknown) {
  return { error: { code, message, details: details ?? null } };
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json(errorBody(err.code, err.message, err.details));
    return;
  }
  if (err instanceof MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json(errorBody('PAYLOAD_TOO_LARGE', 'Uploaded file exceeds the 10 MB size limit'));
      return;
    }
    res.status(400).json(errorBody('VALIDATION_ERROR', err.message));
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    if (JSON.stringify(err.meta ?? {}).includes('idempotencyKey')) {
      res
        .status(409)
        .json(errorBody('DUPLICATE_REQUEST', 'This request was already processed (same Idempotency-Key)'));
      return;
    }
    res
      .status(409)
      .json(errorBody('DUPLICATE_RECORD', 'A record with these unique values already exists', err.meta));
    return;
  }
  console.error(err);
  res.status(500).json(errorBody('INTERNAL_ERROR', 'Internal error'));
};
