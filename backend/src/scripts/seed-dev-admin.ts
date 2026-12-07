// Roberto C Kakui
// Creates the initial development platform admin (isPlatformAdmin, plus ADMIN role in its company). Refuses to run in production.
// Usage: DEV_ADMIN_EMAIL=... DEV_ADMIN_PASSWORD=... npm run seed:dev-admin
import { prisma } from '../config/prisma.js';
import { hashPassword } from '../modules/auth/password.js';

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed a development admin in production');
  }
  const email = process.env.DEV_ADMIN_EMAIL;
  const password = process.env.DEV_ADMIN_PASSWORD;
  const tenantName = process.env.DEV_TENANT_NAME ?? 'Development company';
  if (!email || !password) {
    throw new Error('Set DEV_ADMIN_EMAIL and DEV_ADMIN_PASSWORD');
  }

  const tenant =
    (await prisma.tenant.findFirst({ where: { name: tenantName } })) ??
    (await prisma.tenant.create({ data: { name: tenantName } }));

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing && existing.tenantId !== tenant.id) {
    throw new Error('This email already belongs to another company; choose another DEV_ADMIN_EMAIL');
  }
  const passwordHash = await hashPassword(password);
  const user = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: { passwordHash, active: true, isPlatformAdmin: true },
      })
    : await prisma.user.create({
        data: { tenantId: tenant.id, email, name: 'Development admin', passwordHash, isPlatformAdmin: true },
      });

  const hasAdminRole = await prisma.userRole.findFirst({
    where: { userId: user.id, role: 'ADMIN', locationId: null },
  });
  if (!hasAdminRole) {
    await prisma.userRole.create({ data: { userId: user.id, role: 'ADMIN', locationId: null } });
  }
  console.log(`Development admin ready: ${email} (company: ${tenantName})`);
}

main()
  .catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
