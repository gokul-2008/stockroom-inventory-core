// Roberto C Kakui
// Staging seed: one company with an admin login, a warehouse, a store, a service centre and one item
// with opening stock, so the team can sign in on staging and see data. Safe to run on every deploy:
// it only creates what is missing. Skips quietly when STAGING_ADMIN_EMAIL or STAGING_ADMIN_PASSWORD is not set.
// Usage: STAGING_ADMIN_EMAIL=... STAGING_ADMIN_PASSWORD=... node dist/scripts/seed-staging.js
import type { LocationType } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { hashPassword } from '../modules/auth/password.js';

const TENANT_NAME = process.env.STAGING_TENANT_NAME ?? 'Zenmark Digital (staging)';
const OPENING_KEY = 'staging-seed-opening-stock';

const LOCATIONS: { code: string; name: string; type: LocationType }[] = [
  { code: 'WH-CENTRAL', name: 'Central Warehouse', type: 'WAREHOUSE' },
  { code: 'ST-01', name: 'Store 01', type: 'STORE' },
  { code: 'SC-01', name: 'Service Centre', type: 'SERVICE_CENTRE' },
];

async function main() {
  const email = process.env.STAGING_ADMIN_EMAIL;
  const password = process.env.STAGING_ADMIN_PASSWORD;
  if (!email || !password) {
    console.log('Staging seed skipped: STAGING_ADMIN_EMAIL and STAGING_ADMIN_PASSWORD are not set');
    return;
  }

  const tenant =
    (await prisma.tenant.findFirst({ where: { name: TENANT_NAME } })) ??
    (await prisma.tenant.create({ data: { name: TENANT_NAME } }));

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing && existing.tenantId !== tenant.id) {
    throw new Error('STAGING_ADMIN_EMAIL already belongs to another company');
  }
  const passwordHash = await hashPassword(password);
  const admin = existing
    ? await prisma.user.update({ where: { id: existing.id }, data: { passwordHash, active: true } })
    : await prisma.user.create({
        data: { tenantId: tenant.id, email, name: 'Staging admin', passwordHash, isPlatformAdmin: true },
      });
  const hasAdminRole = await prisma.userRole.findFirst({
    where: { userId: admin.id, role: 'ADMIN', locationId: null },
  });
  if (!hasAdminRole) {
    await prisma.userRole.create({ data: { userId: admin.id, role: 'ADMIN', locationId: null } });
  }

  for (const loc of LOCATIONS) {
    await prisma.location.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: loc.code } },
      update: {},
      create: { ...loc, tenantId: tenant.id },
    });
  }

  const variant =
    (await prisma.variant.findFirst({ where: { tenantId: tenant.id, sku: 'DEMO-PHONE-128' } })) ??
    (
      await prisma.product.create({
        data: {
          tenantId: tenant.id,
          name: 'Demo Phone',
          variants: { create: { tenantId: tenant.id, sku: 'DEMO-PHONE-128', barcode: '8900000000001', size: '128GB' } },
        },
        include: { variants: true },
      })
    ).variants[0];

  const opening = await prisma.stockMovement.findFirst({ where: { tenantId: tenant.id, idempotencyKey: OPENING_KEY } });
  if (!opening) {
    const warehouse = await prisma.location.findFirstOrThrow({ where: { tenantId: tenant.id, code: 'WH-CENTRAL' } });
    await prisma.stockMovement.create({
      data: {
        tenantId: tenant.id,
        variantId: variant.id,
        locationId: warehouse.id,
        type: 'RECEIPT',
        qty: 25,
        reference: 'Staging opening stock',
        idempotencyKey: OPENING_KEY,
        actorId: admin.id,
      },
    });
  }

  console.log(`Staging seed ready: ${email} (company: ${TENANT_NAME})`);
}

main()
  .catch((error: Error) => {
    console.error(`Staging seed failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
