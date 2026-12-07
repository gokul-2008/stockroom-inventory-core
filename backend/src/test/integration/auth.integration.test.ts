// Roberto C Kakui
// Login and JWT authentication against the real database.
import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { hashPassword } from '../../modules/auth/password.js';
import { createCompany, startServer, type Company, type TestServer } from './helpers.js';

let api: TestServer;
let company: Company;
const PASSWORD = 'integration-pass-1';
const EMAIL = `login-${Date.now()}@test.local`;

beforeAll(async () => {
  api = await startServer();
  company = await createCompany('Auth');
  await prisma.user.update({
    where: { id: company.adminId },
    data: { email: EMAIL, passwordHash: await hashPassword(PASSWORD) },
  });
});

afterAll(async () => {
  await api.close();
  await prisma.$disconnect();
});

async function login(email: string, password: string) {
  return api.call('POST', '/api/auth/login', { body: { email, password } });
}

describe('login', () => {
  it('returns a token for the right email and password', async () => {
    const res = await login(EMAIL, PASSWORD);
    expect(res.status).toBe(200);
    expect(res.body.tokenType).toBe('Bearer');
    expect(typeof res.body.token).toBe('string');
  });

  it('the token opens protected routes', async () => {
    const res = await login(EMAIL, PASSWORD);
    const bearer = `Bearer ${res.body.token}`;
    const protectedRes = await fetchWithAuth('/api/transfers', bearer);
    expect(protectedRes.status).toBe(200);
  });

  it('a wrong password returns 401 with the standard error format', async () => {
    const res = await login(EMAIL, 'wrong-password-1');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(res.body.error.message).toBe('Invalid email or password');
  });

  it('an unknown email returns the same 401 message (no account enumeration)', async () => {
    const res = await login(`nobody-${Date.now()}@test.local`, PASSWORD);
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe('Invalid email or password');
  });

  it('an inactive user cannot log in', async () => {
    const inactive = await createCompany('Inactive');
    const email = `inactive-${Date.now()}@test.local`;
    await prisma.user.update({
      where: { id: inactive.adminId },
      data: { email, passwordHash: await hashPassword(PASSWORD), active: false },
    });
    const res = await login(email, PASSWORD);
    expect(res.status).toBe(401);
  });

  it('a user without a password set cannot log in', async () => {
    const noPassword = await createCompany('No password');
    const email = `nopass-${Date.now()}@test.local`;
    await prisma.user.update({ where: { id: noPassword.adminId }, data: { email } });
    const res = await login(email, PASSWORD);
    expect(res.status).toBe(401);
  });

  it('a request without a token is refused', async () => {
    const res = await api.call('GET', '/api/transfers');
    expect(res.status).toBe(401);
  });

  it('a tampered token is refused', async () => {
    const res = await login(EMAIL, PASSWORD);
    const [h, p] = res.body.token.split('.');
    const forged = `${h}.${p}.AAAA`;
    const r = await fetchWithAuth('/api/transfers', `Bearer ${forged}`);
    expect(r.status).toBe(401);
  });

  it('a token of a user that tenant-isolation tests use still isolates tenants', async () => {
    const res = await login(EMAIL, PASSWORD);
    const transfers = await fetchWithAuth('/api/transfers', `Bearer ${res.body.token}`);
    const list = await transfers.json();
    expect(Array.isArray(list)).toBe(true);
    expect(list.every((t: { tenantId: string }) => t.tenantId === company.tenantId)).toBe(true);
  });
});

async function fetchWithAuth(path: string, authorization: string): Promise<Response> {
  // The helper client only sends x-user-id; this sends a raw Authorization header.
  return fetch(api.baseUrl + path, { headers: { authorization } });
}
