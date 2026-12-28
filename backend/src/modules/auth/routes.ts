// Roberto C Kakui
// Login is public (mounted before the authenticate middleware); /me needs a valid token.
// Both return the signed-in user in the shape the frontend session expects.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { authenticate, type Role } from '../../middleware/auth.js';
import { notFound, unauthorized, validationError } from '../../utils/errors.js';
import { verifyPassword } from './password.js';
import { signToken, TOKEN_TTL_SECONDS } from './token.js';

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

// The strongest role decides what the frontend shows; access rules stay on the server.
const ROLE_PRIORITY: Role[] = ['ADMIN', 'WAREHOUSE_MANAGER', 'STORE_STAFF', 'PICKER', 'READ_ONLY'];

/** The signed-in user: name, main role, company and the locations the user can work in. */
async function sessionUser(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { roles: { select: { role: true, locationId: true } } },
  });
  if (!user) return null;

  const roles = user.roles.map((r) => r.role as Role);
  const role = ROLE_PRIORITY.find((r) => roles.includes(r)) ?? 'READ_ONLY';
  const companyWide = user.roles.some((r) => r.role === 'ADMIN' || r.locationId === null);
  const assignedLocationIds = companyWide
    ? (
        await prisma.location.findMany({
          where: { tenantId: user.tenantId },
          select: { id: true },
          orderBy: { code: 'asc' },
        })
      ).map((l) => l.id)
    : [...new Set(user.roles.map((r) => r.locationId).filter((id): id is string => id !== null))];

  return {
    id: user.id,
    fullName: user.name,
    email: user.email,
    role,
    roles: user.roles,
    companyId: user.tenantId,
    isPlatformAdmin: user.isPlatformAdmin,
    primaryLocationId: assignedLocationIds[0] ?? '',
    assignedLocationIds,
  };
}

authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  const valid =
    !!user && user.active && !!user.passwordHash && (await verifyPassword(parsed.data.password, user.passwordHash));
  // Same message whether the email exists or not, so the endpoint does not reveal accounts.
  if (!user || !valid) throw unauthorized('Invalid email or password');

  res.json({
    token: signToken(user.id),
    tokenType: 'Bearer',
    expiresIn: TOKEN_TTL_SECONDS,
    expiresAt: new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString(),
    user: await sessionUser(user.id),
  });
});

authRouter.get('/me', authenticate, async (req, res) => {
  const user = await sessionUser(req.user!.id);
  if (!user) throw notFound('User');
  res.json(user);
});

// Tokens are stateless; logging out only clears the session in the browser.
authRouter.post('/logout', (_req, res) => {
  res.status(204).end();
});
