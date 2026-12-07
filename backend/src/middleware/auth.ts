// Roberto C Kakui
// TEMPORARY authentication for development: the user is identified by the `x-user-id` header.
// Must be replaced by real login (JWT/session) before any deployment.
import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../config/prisma.js';
import { forbidden, unauthorized } from '../utils/errors.js';

export type Role = 'ADMIN' | 'WAREHOUSE_MANAGER' | 'PICKER' | 'STORE_STAFF' | 'READ_ONLY';

export interface AuthUser {
  id: string;
  tenantId: string;
  roles: { role: Role; locationId: string | null }[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const userId = req.header('x-user-id');
  if (!userId) return next(unauthorized());
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { roles: { select: { role: true, locationId: true } } },
  });
  if (!user || !user.active) return next(unauthorized('Invalid user'));
  req.user = { id: user.id, tenantId: user.tenantId, roles: user.roles };
  next();
}

export function requireRole(...allowed: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const ok = req.user?.roles.some((r) => allowed.includes(r.role));
    if (!ok) return next(forbidden());
    next();
  };
}

/** Admin, or a role with no location restriction (locationId null), or access to the specific location. */
export function canAccessLocation(user: AuthUser, locationId: string): boolean {
  return user.roles.some(
    (r) => r.role === 'ADMIN' || r.locationId === null || r.locationId === locationId,
  );
}
