// Roberto C Kakui
// Roles and permissions inside a company: grant, duplicate, revoke and administrator protection.
import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { createCompany, startServer, type Company, type TestServer } from './helpers.js';

let api: TestServer;
let company: Company;
let otherCompany: Company;
let staffId: string;
let staffRoleId: string;

beforeAll(async () => {
  api = await startServer();
  company = await createCompany('Roles');
  otherCompany = await createCompany('Roles other');
  // The helper gives the company user WAREHOUSE_MANAGER; add ADMIN so it can manage roles.
  await prisma.userRole.create({ data: { userId: company.adminId, role: 'ADMIN', locationId: null } });
  const staff = await prisma.user.create({
    data: { tenantId: company.tenantId, email: `staff-${Date.now()}@test.local`, name: 'Staff' },
  });
  staffId = staff.id;
});

afterAll(async () => {
  await api.close();
  await prisma.$disconnect();
});

describe('granting roles', () => {
  it('an administrator grants a company-wide role', async () => {
    const res = await api.call('POST', `/api/organisation/users/${staffId}/roles`, {
      userId: company.adminId,
      body: { role: 'PICKER' },
    });
    expect(res.status).toBe(201);
    expect(res.body.role).toBe('PICKER');
    expect(res.body.locationId).toBeNull();
    staffRoleId = res.body.id;
  });

  it('granting the same role again in the same scope returns 409', async () => {
    const res = await api.call('POST', `/api/organisation/users/${staffId}/roles`, {
      userId: company.adminId,
      body: { role: 'PICKER' },
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('a location-limited role is allowed alongside the company-wide one', async () => {
    const res = await api.call('POST', `/api/organisation/users/${staffId}/roles`, {
      userId: company.adminId,
      body: { role: 'PICKER', locationId: company.warehouseId },
    });
    expect(res.status).toBe(201);
  });

  it('a location from another company is refused with 404', async () => {
    const res = await api.call('POST', `/api/organisation/users/${staffId}/roles`, {
      userId: company.adminId,
      body: { role: 'READ_ONLY', locationId: otherCompany.warehouseId },
    });
    expect(res.status).toBe(404);
  });

  it('a user from another company cannot receive a role here', async () => {
    const res = await api.call('POST', `/api/organisation/users/${otherCompany.adminId}/roles`, {
      userId: company.adminId,
      body: { role: 'READ_ONLY' },
    });
    expect(res.status).toBe(404);
  });

  it('a user without the ADMIN role cannot grant roles', async () => {
    const res = await api.call('POST', `/api/organisation/users/${staffId}/roles`, {
      userId: staffId,
      body: { role: 'READ_ONLY' },
    });
    expect(res.status).toBe(403);
  });
});

describe('revoking roles', () => {
  it('an administrator removes a role', async () => {
    const res = await api.call('DELETE', `/api/organisation/users/${staffId}/roles/${staffRoleId}`, {
      userId: company.adminId,
    });
    expect(res.status).toBe(204);
    const left = await prisma.userRole.findUnique({ where: { id: staffRoleId } });
    expect(left).toBeNull();
  });

  it('removing a role that does not belong to the user returns 404', async () => {
    const other = await prisma.userRole.create({
      data: { userId: otherCompany.adminId, role: 'PICKER', locationId: null },
    });
    const res = await api.call('DELETE', `/api/organisation/users/${staffId}/roles/${other.id}`, {
      userId: company.adminId,
    });
    expect(res.status).toBe(404);
  });

  it('an administrator cannot remove their own administrator role', async () => {
    const adminRole = await prisma.userRole.findFirst({ where: { userId: company.adminId, role: 'ADMIN' } });
    const res = await api.call('DELETE', `/api/organisation/users/${company.adminId}/roles/${adminRole!.id}`, {
      userId: company.adminId,
    });
    expect(res.status).toBe(409);
  });
});
