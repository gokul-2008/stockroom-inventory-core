// Roberto C Kakui
// Platform admin: companies and stores. Only platform administrators may create them.
import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { createCompany, startServer, type Company, type TestServer } from './helpers.js';

let api: TestServer;
let platformAdmin: Company;
let companyAdmin: Company;

beforeAll(async () => {
  api = await startServer();
  platformAdmin = await createCompany('Platform');
  await prisma.user.update({ where: { id: platformAdmin.adminId }, data: { isPlatformAdmin: true } });
  companyAdmin = await createCompany('Regular');
});

afterAll(async () => {
  await api.close();
  await prisma.$disconnect();
});

const uniqueCode = () => `S-${Math.random().toString(36).slice(2, 10)}`;

describe('companies', () => {
  it('a platform admin creates a company', async () => {
    const res = await api.call('POST', '/api/admin/companies', {
      userId: platformAdmin.adminId,
      body: { name: 'Zenmark Digital (test)' },
    });
    expect(res.status).toBe(201);
    expect(res.body.id).toBeTruthy();
    expect(res.body.name).toBe('Zenmark Digital (test)');
  });

  it('the new company appears in the list', async () => {
    const created = await api.call('POST', '/api/admin/companies', {
      userId: platformAdmin.adminId,
      body: { name: 'Listed company' },
    });
    const list = await api.call('GET', '/api/admin/companies', { userId: platformAdmin.adminId });
    expect(list.status).toBe(200);
    expect(list.body.map((c: { id: string }) => c.id)).toContain(created.body.id);
  });

  it('a company administrator (not platform admin) is refused with 403', async () => {
    const res = await api.call('POST', '/api/admin/companies', {
      userId: companyAdmin.adminId,
      body: { name: 'Should not be created' },
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('a company name that is too short returns 400 with details', async () => {
    const res = await api.call('POST', '/api/admin/companies', {
      userId: platformAdmin.adminId,
      body: { name: 'x' },
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toBeTruthy();
  });
});

describe('stores and warehouses', () => {
  it('a platform admin creates a store and a warehouse for a company', async () => {
    const company = await createCompany('Stores');
    const store = await api.call('POST', `/api/admin/companies/${company.tenantId}/stores`, {
      userId: platformAdmin.adminId,
      body: { name: 'Downtown store', code: uniqueCode(), type: 'STORE' },
    });
    const warehouse = await api.call('POST', `/api/admin/companies/${company.tenantId}/stores`, {
      userId: platformAdmin.adminId,
      body: { name: 'Main warehouse', code: uniqueCode(), type: 'WAREHOUSE' },
    });
    expect(store.status).toBe(201);
    expect(store.body.type).toBe('STORE');
    expect(warehouse.status).toBe(201);
    expect(warehouse.body.type).toBe('WAREHOUSE');

    const list = await api.call('GET', `/api/admin/companies/${company.tenantId}/stores`, {
      userId: platformAdmin.adminId,
    });
    // The helper already created one warehouse and one store, so the list has those plus the two new ones.
    const ids = list.body.map((l: { id: string }) => l.id);
    expect(ids).toContain(store.body.id);
    expect(ids).toContain(warehouse.body.id);
    expect(list.body.every((l: { tenantId: string }) => l.tenantId === company.tenantId)).toBe(true);
  });

  it('a duplicate store code in the same company returns 409 DUPLICATE_RECORD', async () => {
    const company = await createCompany('Duplicate code');
    const code = uniqueCode();
    const path = `/api/admin/companies/${company.tenantId}/stores`;
    const first = await api.call('POST', path, { userId: platformAdmin.adminId, body: { name: 'One', code, type: 'STORE' } });
    const second = await api.call('POST', path, { userId: platformAdmin.adminId, body: { name: 'Two', code, type: 'STORE' } });
    expect(first.status).toBe(201);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('DUPLICATE_RECORD');
  });

  it('an unknown type is refused with 400', async () => {
    const company = await createCompany('Bad type');
    const res = await api.call('POST', `/api/admin/companies/${company.tenantId}/stores`, {
      userId: platformAdmin.adminId,
      body: { name: 'Bin store', code: uniqueCode(), type: 'BIN' },
    });
    expect(res.status).toBe(400);
  });

  it('a store for an unknown company returns 404', async () => {
    const res = await api.call('POST', '/api/admin/companies/does-not-exist/stores', {
      userId: platformAdmin.adminId,
      body: { name: 'Ghost', code: uniqueCode(), type: 'STORE' },
    });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('a company administrator cannot create stores, even in their own company', async () => {
    const res = await api.call('POST', `/api/admin/companies/${companyAdmin.tenantId}/stores`, {
      userId: companyAdmin.adminId,
      body: { name: 'Own store', code: uniqueCode(), type: 'STORE' },
    });
    expect(res.status).toBe(403);
  });
});
