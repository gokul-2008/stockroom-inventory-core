// Rc2 Kakui
// BRD rules for counts: missing units need the central store or an administrator (rule 6), and the
// person counting does not see the system figure (R24).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { balance, type Company, createCompany, createCounter, seedStock, startServer, type TestServer } from './helpers.js';

let api: TestServer;

beforeAll(async () => {
  api = await startServer();
});

afterAll(async () => {
  await api.close();
});

type RoleName = 'ADMIN' | 'WAREHOUSE_MANAGER' | 'PICKER';

async function userWith(c: Company, role: RoleName, locationId: string | null) {
  const user = await prisma.user.create({
    data: { tenantId: c.tenantId, email: `${randomUUID()}@test.local`, name: role },
  });
  await prisma.userRole.create({ data: { userId: user.id, role, locationId } });
  return user.id;
}

async function countAtStore(c: Company, countedQty: number, by?: string) {
  const counter = by ?? (await createCounter(c));
  await seedStock(c, c.storeId, 10);
  const count = await api.call('POST', '/api/counts', { userId: counter, body: { locationId: c.storeId } });
  const countId = count.body.id as string;
  const line = await api.call('POST', `/api/counts/${countId}/lines`, {
    userId: counter,
    body: { variantId: c.variantId, countedQty },
  });
  const submit = await api.call('POST', `/api/counts/${countId}/submit`, { userId: counter });
  return { countId, line, submit, lineId: line.body.id as string };
}

const decide = (userId: string, countId: string, lineId: string, decision = 'APPROVED') =>
  api.call('POST', `/api/counts/${countId}/lines/${lineId}/decision`, { userId, body: { decision, ...(decision === 'APPROVED' && { reason: 'MISCOUNT' }) } });

describe('missing units at a count (rule 6)', () => {
  it('cannot be approved by the store manager, on the line or on the whole count', async () => {
    const c = await createCompany('Rule6 store manager');
    const { countId, lineId } = await countAtStore(c, 7);
    const manager = await userWith(c, 'WAREHOUSE_MANAGER', c.storeId);

    expect((await decide(manager, countId, lineId)).status).toBe(403);
    expect((await api.call('POST', `/api/v1/counts/${countId}/approve`, { userId: manager, body: { reason: 'MISCOUNT' } })).status).toBe(403);
    expect(await balance(c, c.storeId)).toBe(10);
  });

  it('can be approved by the central store in-charge, who has no role at the store', async () => {
    const c = await createCompany('Rule6 central');
    const { countId, lineId } = await countAtStore(c, 7);
    const central = await userWith(c, 'WAREHOUSE_MANAGER', c.warehouseId);

    expect((await decide(central, countId, lineId)).status).toBe(200);
    expect(await balance(c, c.storeId)).toBe(7);
  });

  it('can be approved by an administrator of the store', async () => {
    const c = await createCompany('Rule6 admin');
    const { countId } = await countAtStore(c, 7);
    const admin = await userWith(c, 'ADMIN', c.storeId);

    expect((await api.call('POST', `/api/v1/counts/${countId}/approve`, { userId: admin, body: { reason: 'MISCOUNT' } })).status).toBe(200);
    expect(await balance(c, c.storeId)).toBe(7);
  });

  it('does not stop the store manager from approving extra units or rejecting a shortage', async () => {
    const extra = await createCompany('Rule6 extra');
    const more = await countAtStore(extra, 12);
    const m1 = await userWith(extra, 'WAREHOUSE_MANAGER', extra.storeId);
    expect((await decide(m1, more.countId, more.lineId)).status).toBe(200);

    const missing = await createCompany('Rule6 reject');
    const less = await countAtStore(missing, 7);
    const m2 = await userWith(missing, 'WAREHOUSE_MANAGER', missing.storeId);
    expect((await decide(m2, less.countId, less.lineId, 'REJECTED')).status).toBe(200);
  });
});

describe('blind count (R24)', () => {
  const hidden = ['expectedQty', 'variance', 'varianceStatus'];

  it('does not show the system figure to the person counting', async () => {
    const c = await createCompany('Blind picker');
    const picker = await userWith(c, 'PICKER', c.storeId);
    const { line, submit } = await countAtStore(c, 7, picker);

    expect(line.body).toMatchObject({ variantId: c.variantId, countedQty: 7 });
    expect(submit.status).toBe(200);
    for (const key of hidden) {
      expect(line.body).not.toHaveProperty(key);
      expect(submit.body.lines[0]).not.toHaveProperty(key);
    }
  });

  it('stays hidden from a manager who did the counting', async () => {
    const c = await createCompany('Blind manager');
    const manager = await userWith(c, 'WAREHOUSE_MANAGER', c.storeId);
    const { line, submit } = await countAtStore(c, 7, manager);

    expect(line.body).not.toHaveProperty('expectedQty');
    expect(submit.body.lines[0]).not.toHaveProperty('expectedQty');
  });
});
