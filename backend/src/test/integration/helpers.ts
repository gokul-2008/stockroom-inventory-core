// Roberto C Kakui
// Helpers for integration tests. Every test creates its own companies (tenants) with random ids,
// so tests never depend on each other. Stock movements cannot be deleted (ledger is immutable),
// so data accumulates: run against a disposable local database.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { prisma } from '../../config/prisma.js';
import { createApp } from '../../server.js';

export interface Company {
  tenantId: string;
  adminId: string;
  warehouseId: string;
  storeId: string;
  variantId: string;
}

export async function createCompany(label: string): Promise<Company> {
  const tenant = await prisma.tenant.create({ data: { name: `${label} ${randomUUID()}` } });
  const admin = await prisma.user.create({
    data: { tenantId: tenant.id, email: `${randomUUID()}@test.local`, name: `${label} admin` },
  });
  // Whole-company role (locationId null): can work in every location of the company.
  await prisma.userRole.create({ data: { userId: admin.id, role: 'WAREHOUSE_MANAGER', locationId: null } });

  const warehouse = await prisma.location.create({
    data: { tenantId: tenant.id, type: 'WAREHOUSE', name: 'Warehouse', code: `WH-${randomUUID().slice(0, 8)}` },
  });
  const store = await prisma.location.create({
    data: { tenantId: tenant.id, type: 'STORE', name: 'Store', code: `ST-${randomUUID().slice(0, 8)}` },
  });
  const product = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Phone' } });
  const variant = await prisma.variant.create({
    data: {
      tenantId: tenant.id,
      productId: product.id,
      sku: `SKU-${randomUUID().slice(0, 8)}`,
      barcode: `BC-${randomUUID().slice(0, 12)}`,
    },
  });

  return {
    tenantId: tenant.id,
    adminId: admin.id,
    warehouseId: warehouse.id,
    storeId: store.id,
    variantId: variant.id,
  };
}

/** A company-wide picker: counts, so that the admin stays free to review (R24). */
export async function createCounter(company: Company): Promise<string> {
  const user = await prisma.user.create({
    data: { tenantId: company.tenantId, email: `${randomUUID()}@test.local`, name: 'Counter' },
  });
  await prisma.userRole.create({ data: { userId: user.id, role: 'PICKER', locationId: null } });
  return user.id;
}

/** Marks the company's variant as tracked by serial, so units can be registered for it. */
export async function trackSerials(company: Company) {
  await prisma.variant.update({ where: { id: company.variantId }, data: { requiresSerial: true } });
}

/** Puts stock into a location through the same write path the app uses (a RECEIPT movement). */
export async function seedStock(company: Company, locationId: string, qty: number) {
  await prisma.stockMovement.create({
    data: {
      tenantId: company.tenantId,
      variantId: company.variantId,
      locationId,
      type: 'RECEIPT',
      qty,
      actorId: company.adminId,
    },
  });
}

export async function balance(company: Company, locationId: string): Promise<number> {
  const agg = await prisma.stockMovement.aggregate({
    where: { tenantId: company.tenantId, variantId: company.variantId, locationId },
    _sum: { qty: true },
  });
  return agg._sum.qty ?? 0;
}

export interface ApiResponse {
  status: number;
  body: any;
}

export interface TestServer {
  call(
    method: string,
    path: string,
    opts?: { userId?: string; body?: unknown; headers?: Record<string, string> },
  ): Promise<ApiResponse>;
  close(): Promise<void>;
  baseUrl: string;
}

/** Starts the real Express app on a random port and returns a small HTTP client. */
export async function startServer(): Promise<TestServer> {
  const server: Server = createApp().listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  return {
    async call(method, path, opts = {}) {
      const headers: Record<string, string> = { ...(opts.headers ?? {}) };
      if (opts.userId) headers['x-user-id'] = opts.userId;
      if (opts.body !== undefined) headers['content-type'] = 'application/json';
      const res = await fetch(base + path, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    },
    baseUrl: base,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
