// Roberto C Kakui
// Organisation: locations (warehouses, stores, bins, service centres), staff and roles.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireRole } from '../../middleware/auth.js';
import { validationError, notFound, unprocessable } from '../../utils/errors.js';
import { param } from '../../utils/params.js';

export const organisationRouter = Router();

const locationSchema = z.object({
  type: z.enum(['WAREHOUSE', 'STORE', 'BIN', 'SERVICE_CENTRE']),
  name: z.string().min(1).max(120),
  code: z.string().min(1).max(40),
  parentId: z.string().optional(),
});

const userSchema = z.object({ email: z.string().email(), name: z.string().min(1).max(120) });
const roleSchema = z.object({
  role: z.enum(['ADMIN', 'WAREHOUSE_MANAGER', 'PICKER', 'STORE_STAFF', 'READ_ONLY']),
  locationId: z.string().optional(),
});

organisationRouter.get('/locations', async (req, res) => {
  res.json(await prisma.location.findMany({ where: { tenantId: req.user!.tenantId }, orderBy: { code: 'asc' } }));
});

organisationRouter.post('/locations', requireRole('ADMIN'), async (req, res) => {
  const parsed = locationSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  const { tenantId } = req.user!;
  const { parentId, type } = parsed.data;

  if (type === 'BIN') {
    // A bin must sit inside a warehouse of the same tenant.
    const parent = parentId
      ? await prisma.location.findFirst({ where: { id: parentId, tenantId } })
      : null;
    if (!parent) throw notFound('Parent warehouse');
    if (parent.type !== 'WAREHOUSE') throw unprocessable('A bin can only be inside a warehouse');
  }

  res.status(201).json(await prisma.location.create({ data: { ...parsed.data, tenantId } }));
});

organisationRouter.get('/users', requireRole('ADMIN', 'WAREHOUSE_MANAGER'), async (req, res) => {
  res.json(
    await prisma.user.findMany({
      where: { tenantId: req.user!.tenantId },
      include: { roles: { include: { location: true } } },
      orderBy: { name: 'asc' },
    }),
  );
});

organisationRouter.post('/users', requireRole('ADMIN'), async (req, res) => {
  const parsed = userSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  res.status(201).json(await prisma.user.create({ data: { ...parsed.data, tenantId: req.user!.tenantId } }));
});

// Assigns a role. Without locationId = access to the whole tenant; with locationId = limited to that location.
organisationRouter.post('/users/:id/roles', requireRole('ADMIN'), async (req, res) => {
  const parsed = roleSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.flatten());
  const { tenantId } = req.user!;

  const user = await prisma.user.findFirst({ where: { id: param(req.params.id), tenantId } });
  if (!user) throw notFound('User');
  if (parsed.data.locationId) {
    const loc = await prisma.location.findFirst({ where: { id: parsed.data.locationId, tenantId } });
    if (!loc) throw notFound('Location');
  }

  res.status(201).json(
    await prisma.userRole.create({
      data: { userId: user.id, role: parsed.data.role, locationId: parsed.data.locationId ?? null },
    }),
  );
});
