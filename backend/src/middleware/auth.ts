// Roberto C Kakui
// Authentication: JWT bearer token. The x-user-id header is accepted only when AUTH_DEV_HEADER=true
// and NODE_ENV is not production (local testing, as agreed with the team).
import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../config/prisma.js';
import { verifyToken } from '../modules/auth/token.js';
import { forbidden, unauthorized } from '../utils/errors.js';

export type Role = 'ADMIN' | 'WAREHOUSE_MANAGER' | 'PICKER' | 'STORE_STAFF' | 'READ_ONLY';

export interface AuthUser {
  id: string;
  tenantId: string;
  isPlatformAdmin: boolean;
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

function devHeaderAllowed(): boolean {
  return process.env.AUTH_DEV_HEADER === 'true' && process.env.NODE_ENV !== 'production';
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const authorization = req.header('authorization');
  let userId: string | null = null;

  if (authorization?.startsWith('Bearer ')) {
    userId = verifyToken(authorization.slice(7).trim());
    if (!userId) return next(unauthorized('Invalid or expired token'));
  } else if (devHeaderAllowed() && req.header('x-user-id')) {
    userId = req.header('x-user-id')!;
  } else {
    return next(unauthorized());
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { roles: { select: { role: true, locationId: true } } },
  });
  if (!user || !user.active) return next(unauthorized('Invalid user'));
  req.user = { id: user.id, tenantId: user.tenantId, isPlatformAdmin: user.isPlatformAdmin, roles: user.roles };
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

/**
 * True when the user holds one of the allowed roles at this location, or company-wide (locationId null).
 * Unlike requireRole, a role held at another location does not count.
 */
export function hasRoleAtLocation(user: AuthUser, locationId: string, allowed: Role[]): boolean {
  return user.roles.some(
    (r) => allowed.includes(r.role) && (r.locationId === null || r.locationId === locationId),
  );
}

/** Platform super admin only (creates companies and stores across the platform). */
export function requirePlatformAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!req.user?.isPlatformAdmin) return next(forbidden('Only a platform administrator can do this'));
  next();
}
