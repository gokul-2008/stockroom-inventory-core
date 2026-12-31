// Rc2 Kakui
// R24: whoever counted stays blind and cannot review the count, whatever their role.
// Tenant safety: the database itself refuses a user of another company.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { balance, type Company, createCompany, seedStock, startServer, type TestServer } from './helpers.js';

let api: TestServer;

beforeAll(async () => {
  api = await startServer();
});

afterAll(async () => {
  await api.close();
});

async function admin(c: Company) {
  const user = await prisma.user.create({
    data: { tenantId: c.tenantId, email: `${randomUUID()}@test.local`, name: 'Admin' },
  });
  await prisma.userRole.create({ data: { userId: user.id, role: 'ADMIN' } });
  return user.id;
}

async function count(c: Company, counter: string, submitter = counter) {
  await seedStock(c, c.storeId, 10);
  const created = await api.call('POST', '/api/counts', { userId: counter, body: { locationId: c.storeId } });
  const countId = created.body.id as string;
  const line = await api.call('POST', `/api/counts/${countId}/lines`, {
    userId: counter,
    body: { variantId: c.variantId, countedQty: 8 },
  });
  const submit = await api.call('POST', `/api/counts/${countId}/submit`, { userId: submitter });
  return { countId, lineId: line.body.id as string, submit };
}

describe('the person who counted (R24)', () => {
  it('gets no system figure on submit, even as an administrator', async () => {
    const c = await createCompany('Blind submit');
    const { submit } = await count(c, await admin(c));
    expect(submit.status).toBe(200);
    expect(Object.keys(submit.body.lines[0]).sort()).toEqual(['countId', 'countedQty', 'id', 'variantId']);
  });

  it('cannot approve or reject that count, but another reviewer can', async () => {
    const c = await createCompany('Blind review');
    const counter = await admin(c);
    // Someone else submits: having counted is enough to be excluded.
    const { countId, lineId } = await count(c, counter, c.adminId);
    const reviewer = await admin(c);
    const decide = (userId: string, decision: string) =>
      api.call('POST', `/api/counts/${countId}/lines/${lineId}/decision`, { userId, body: { decision, ...(decision === 'APPROVED' && { reason: 'MISCOUNT' }) } });

    for (const userId of [counter, c.adminId]) {
      expect((await decide(userId, 'APPROVED')).status).toBe(403);
      expect((await decide(userId, 'REJECTED')).status).toBe(403);
      expect((await api.call('POST', `/api/v1/counts/${countId}/approve`, { userId, body: { reason: 'MISCOUNT' } })).status).toBe(403);
    }
    expect(await balance(c, c.storeId)).toBe(10);
    expect((await decide(reviewer, 'APPROVED')).status).toBe(200);
    expect(await balance(c, c.storeId)).toBe(8);
  });
});

describe('tenant ownership in the database', () => {
  it('refuses a serial event by a user of another company', async () => {
    const c = await createCompany('Tenant event');
    const other = await createCompany('Tenant event other');
    const serial = await prisma.serial.create({
      data: { tenantId: c.tenantId, variantId: c.variantId, serialNumber: `SN-${randomUUID()}` },
    });
    const insert = (tenantId: string, actorId: string) =>
      prisma.$executeRaw`INSERT INTO "SerialEvent" (id, "tenantId", "serialId", type, "actorId")
        VALUES (${randomUUID()}, ${tenantId}, ${serial.id}, 'MARKED_DEMO', ${actorId})`;

    await expect(insert(c.tenantId, other.adminId)).rejects.toThrow(/foreign key/i);
    await expect(insert(other.tenantId, other.adminId)).rejects.toThrow(/foreign key/i);
    await expect(insert(c.tenantId, c.adminId)).resolves.toBe(1);
  });

  it('refuses a shortfall closed by a user of another company', async () => {
    const c = await createCompany('Tenant shortfall');
    const other = await createCompany('Tenant shortfall other');
    const transfer = await prisma.transfer.create({
      data: { tenantId: c.tenantId, fromLocationId: c.warehouseId, toLocationId: c.storeId, dispatchedById: c.adminId },
    });
    const close = (userId: string) =>
      prisma.transfer.update({ where: { id: transfer.id }, data: { shortfallClosedById: userId } });

    await expect(close(other.adminId)).rejects.toThrow();
    await expect(close(c.adminId)).resolves.toBeTruthy();
  });
});
