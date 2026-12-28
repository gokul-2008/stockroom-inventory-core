// Roberto C Kakui
// The login response and /api/auth/me return the signed-in user in the shape the frontend session expects.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { hashPassword } from '../../modules/auth/password.js';
import { createCompany, startServer, type TestServer } from './helpers.js';

const PASSWORD = 'session-password-1';
let api: TestServer;

beforeAll(async () => {
  api = await startServer();
});

afterAll(async () => {
  await api.close();
});

async function userWithPassword(tenantId: string) {
  const email = `session-${randomUUID()}@test.local`;
  const user = await prisma.user.create({
    data: { tenantId, email, name: 'Session user', passwordHash: await hashPassword(PASSWORD) },
  });
  return { ...user, email };
}

describe('session user', () => {
  it('login returns the user with company, main role and all company locations for a company-wide admin', async () => {
    const c = await createCompany('Session admin');
    const user = await userWithPassword(c.tenantId);
    await prisma.userRole.create({ data: { userId: user.id, role: 'ADMIN', locationId: null } });

    const res = await api.call('POST', '/api/auth/login', { body: { email: user.email, password: PASSWORD } });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(new Date(res.body.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(res.body.user).toMatchObject({
      id: user.id,
      fullName: 'Session user',
      email: user.email,
      role: 'ADMIN',
      companyId: c.tenantId,
    });
    expect(res.body.user.assignedLocationIds).toEqual(expect.arrayContaining([c.warehouseId, c.storeId]));
    expect(res.body.user.assignedLocationIds).toContain(res.body.user.primaryLocationId);
  });

  it('a location-limited user only gets that location', async () => {
    const c = await createCompany('Session store');
    const user = await userWithPassword(c.tenantId);
    await prisma.userRole.create({ data: { userId: user.id, role: 'STORE_STAFF', locationId: c.storeId } });

    const res = await api.call('POST', '/api/auth/login', { body: { email: user.email, password: PASSWORD } });

    expect(res.body.user.role).toBe('STORE_STAFF');
    expect(res.body.user.assignedLocationIds).toEqual([c.storeId]);
    expect(res.body.user.primaryLocationId).toBe(c.storeId);
  });

  it('/api/auth/me returns the same user with a valid token and 401 without one', async () => {
    const c = await createCompany('Session me');
    const user = await userWithPassword(c.tenantId);
    await prisma.userRole.create({ data: { userId: user.id, role: 'WAREHOUSE_MANAGER', locationId: c.warehouseId } });
    const login = await api.call('POST', '/api/auth/login', { body: { email: user.email, password: PASSWORD } });

    const me = await api.call('GET', '/api/auth/me', { headers: { authorization: `Bearer ${login.body.token}` } });
    expect(me.status).toBe(200);
    expect(me.body).toEqual(login.body.user);

    const anonymous = await api.call('GET', '/api/auth/me');
    expect(anonymous.status).toBe(401);
  });
});
