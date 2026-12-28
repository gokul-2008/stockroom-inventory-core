// Roberto C Kakui
// Organisation: locations (warehouses, stores, bins, service centres), staff and roles.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireRole } from '../../middleware/auth.js';
import { conflict, notFound, unprocessable, validationError } from '../../utils/errors.js';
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

  // A parent must belong to the same company; a bin must sit inside a warehouse.
  const parent = parentId ? await prisma.location.findFirst({ where: { id: parentId, tenantId } }) : null;
  if (parentId && !parent) throw notFound('Parent location');
  if (type === 'BIN') {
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
  const locationId = parsed.data.locationId ?? null;
  if (locationId) {
    const loc = await prisma.location.findFirst({ where: { id: locationId, tenantId } });
    if (!loc) throw notFound('Location');
  }

  // The database cannot block duplicates when locationId is null (whole-company role), so check here.
  const existing = await prisma.userRole.findFirst({
    where: { userId: user.id, role: parsed.data.role, locationId },
  });
  if (existing) throw conflict('User already has this role in this scope');

  res.status(201).json(await prisma.userRole.create({ data: { userId: user.id, role: parsed.data.role, locationId } }));
});

// Removes a role. Protects the company: nobody removes their own administrator role,
// and the last administrator of a company cannot be removed.
organisationRouter.delete('/users/:id/roles/:roleId', requireRole('ADMIN'), async (req, res) => {
  const { tenantId, id: actorId } = req.user!;
  const userId = param(req.params.id);
  const roleId = param(req.params.roleId);

  const userRole = await prisma.userRole.findFirst({
    where: { id: roleId, userId, user: { tenantId } },
  });
  if (!userRole) throw notFound('Role');

  if (userRole.role === 'ADMIN') {
    if (userId === actorId) throw conflict('You cannot remove your own administrator role');
    // Defensive: an actor is always an administrator too, so this rarely triggers; kept as a safety net.
    const adminCount = await prisma.userRole.count({ where: { role: 'ADMIN', user: { tenantId } } });
    if (adminCount <= 1) throw conflict('A company must keep at least one administrator');
  }

  await prisma.userRole.delete({ where: { id: roleId } });
  res.status(204).end();
});
