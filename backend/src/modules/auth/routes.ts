// Roberto C Kakui
// Login. Mounted before the authenticate middleware, so it is public.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { unauthorized, validationError } from '../../utils/errors.js';
import { verifyPassword } from './password.js';
import { signToken, TOKEN_TTL_SECONDS } from './token.js';

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  const valid =
    !!user && user.active && !!user.passwordHash && (await verifyPassword(parsed.data.password, user.passwordHash));
  // Same message whether the email exists or not, so the endpoint does not reveal accounts.
  if (!user || !valid) throw unauthorized('Invalid email or password');

  res.json({ token: signToken(user.id), tokenType: 'Bearer', expiresIn: TOKEN_TTL_SECONDS });
});
