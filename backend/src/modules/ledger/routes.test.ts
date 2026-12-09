import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockPrisma = vi.hoisted(() => ({
  user: {
    findUnique: vi.fn(),
  },
  location: {
    findFirst: vi.fn(),
  },
  stockMovement: {
    groupBy: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  },
}));

vi.mock('../../config/prisma.js', () => ({
  prisma: mockPrisma,
}));

import { signToken } from '../auth/token.js';
import { createApp } from '../../server.js';

let baseUrl = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let authHeader = '';

const restrictedUser = {
  id: 'user-restricted',
  tenantId: 'tenant-1',
  active: true,
  roles: [{ role: 'STORE_STAFF', locationId: 'loc-1' }],
};

beforeAll(async () => {
  process.env.JWT_SECRET ??= 'test-jwt-secret-at-least-32-characters-long';
  authHeader = `Bearer ${signToken(restrictedUser.id)}`;
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.user.findUnique.mockResolvedValue(restrictedUser);
  mockPrisma.location.findFirst.mockResolvedValue({ id: 'loc-1' });
  mockPrisma.stockMovement.groupBy.mockResolvedValue([
    { variantId: 'var-1', locationId: 'loc-1', _sum: { qty: 12 } },
  ]);
  mockPrisma.stockMovement.findMany.mockResolvedValue([
    {
      id: 'mov-1',
      tenantId: 'tenant-1',
      variantId: 'var-1',
      locationId: 'loc-1',
      type: 'RECEIPT',
      qty: 12,
      reference: 'PO-1',
      actorId: 'user-restricted',
      createdAt: new Date('2026-12-07T00:00:00.000Z'),
    },
  ]);
  mockPrisma.stockMovement.count.mockResolvedValue(1);
});

describe('ledger routes (read-only API)', () => {
  it('requires authentication', async () => {
    const res = await fetch(`${baseUrl}/api/ledger/on-hand?locationId=loc-1`);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('UNAUTHORIZED');
  });

  it('validates query parameters on GET /api/ledger/on-hand', async () => {
    const res = await fetch(`${baseUrl}/api/ledger/on-hand`, {
      headers: { authorization: authHeader },
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('forbids restricted user from querying unassigned location on-hand', async () => {
    const res = await fetch(`${baseUrl}/api/ledger/on-hand?locationId=loc-2`, {
      headers: { authorization: authHeader },
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('FORBIDDEN');
  });

  it('returns stock-on-hand scoped to authenticated tenantId even if query supplies tenantId', async () => {
    const res = await fetch(
      `${baseUrl}/api/ledger/on-hand?locationId=loc-1&tenantId=tenant-evil`,
      { headers: { authorization: authHeader } },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      { variantId: 'var-1', locationId: 'loc-1', qty: 12 },
    ]);
    expect(mockPrisma.stockMovement.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: 'tenant-1',
          locationId: 'loc-1',
        }),
      }),
    );
  });

  it('validates query parameters on GET /api/ledger/movements', async () => {
    const res = await fetch(`${baseUrl}/api/ledger/movements?limit=500`, {
      headers: { authorization: authHeader },
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('forbids restricted user from querying unassigned location movements', async () => {
    const res = await fetch(`${baseUrl}/api/ledger/movements?locationId=loc-2`, {
      headers: { authorization: authHeader },
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('FORBIDDEN');
  });

  it('scopes movement history to assigned locations when locationId is omitted', async () => {
    const res = await fetch(`${baseUrl}/api/ledger/movements?tenantId=tenant-evil`, {
      headers: { authorization: authHeader },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[]; total: number };
    expect(body.total).toBe(1);
    expect(body.items).toHaveLength(1);
    expect(mockPrisma.stockMovement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: 'tenant-1',
          locationId: 'loc-1',
        }),
      }),
    );
  });

  it('does not expose POST, PUT, PATCH, or DELETE endpoints for movements', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await fetch(`${baseUrl}/api/ledger/movements`, {
        method,
        headers: {
          authorization: authHeader,
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(404);
    }
  });
});
