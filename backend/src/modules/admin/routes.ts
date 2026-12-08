// Roberto C Kakui
// Platform administration: create and list companies (tenants) and their stores/warehouses.
// Only users with isPlatformAdmin = true can call these routes.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requirePlatformAdmin } from '../../middleware/auth.js';
import { notFound, validationError } from '../../utils/errors.js';
import { param } from '../../utils/params.js';

export const adminRouter = Router();
adminRouter.use(requirePlatformAdmin);

const companySchema = z.object({ name: z.string().trim().min(2).max(120) });

const storeSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z
    .string()
    .trim()
    .min(2)
    .max(30)
    .regex(/^[A-Za-z0-9-]+$/, 'Use letters, numbers and dashes only'),
  type: z.enum(['STORE', 'WAREHOUSE']),
});

adminRouter.get('/companies', async (_req, res) => {
  res.json(await prisma.tenant.findMany({ orderBy: { createdAt: 'asc' }, select: { id: true, name: true, createdAt: true } }));
});

adminRouter.post('/companies', async (req, res) => {
  const parsed = companySchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  const company = await prisma.tenant.create({ data: { name: parsed.data.name } });
  res.status(201).json(company);
});

adminRouter.get('/companies/:id/stores', async (req, res) => {
  const companyId = param(req.params.id);
  const company = await prisma.tenant.findUnique({ where: { id: companyId } });
  if (!company) throw notFound('Company');
  res.json(
    await prisma.location.findMany({
      where: { tenantId: companyId, type: { in: ['STORE', 'WAREHOUSE'] } },
      orderBy: { name: 'asc' },
    }),
  );
});

adminRouter.post('/companies/:id/stores', async (req, res) => {
  const companyId = param(req.params.id);
  const parsed = storeSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  const company = await prisma.tenant.findUnique({ where: { id: companyId } });
  if (!company) throw notFound('Company');
  // A duplicate code inside the same company returns 409 DUPLICATE_RECORD (handled by the error handler).
  const store = await prisma.location.create({
    data: { tenantId: companyId, type: parsed.data.type, name: parsed.data.name, code: parsed.data.code },
  });
  res.status(201).json(store);
});
