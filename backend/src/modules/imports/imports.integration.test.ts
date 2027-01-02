import { randomUUID } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { balance, createCompany, startServer, type TestServer } from '../../test/integration/helpers.js';
import { onHand } from '../stock-ledger-bridge/index.js';
import {
  bullmqJobId,
  BullMQImportDispatcher,
  createImportWorker,
  type ManagedImportWorker,
} from './bullmqQueue.js';
import { computeFileHash, executeImportJob, ImportExecutionError, type ImportDeduplicationStore } from './loader.js';
import {
  PrismaImportRepository,
  StaleLeaseError,
  preloadTenantVariantMap,
} from './repository.js';
import { importsLifecycle } from './routes.js';
import { recordMovement, recordMovements } from '../stock-ledger-bridge/index.js';
import { STOCK_COLUMNS } from './types.js';

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStockXlsxBuffer(rows: string[][]): Buffer {
  const sharedStrings: string[] = [];
  const stringMap = new Map<string, number>();
  const getSharedIdx = (text: string): number => {
    const existing = stringMap.get(text);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(text);
    stringMap.set(text, idx);
    return idx;
  };
  const colLetter = (idx: number): string => String.fromCharCode(65 + idx);
  const escapeXml = (s: string): string =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const rowXmls = rows.map((row, rIdx) => {
    const rNum = rIdx + 1;
    const cellsXml = row
      .map((val, cIdx) =>
        val === '' ? '' : `<c r="${colLetter(cIdx)}${rNum}" t="s"><v>${getSharedIdx(val)}</v></c>`,
      )
      .join('');
    return `<row r="${rNum}">${cellsXml}</row>`;
  });

  const files = [
    {
      name: 'xl/workbook.xml',
      content: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="STOCK" sheetId="1" r:id="rId1"/></sheets></workbook>',
        'utf8',
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        'utf8',
      ),
    },
    {
      name: 'xl/sharedStrings.xml',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${sharedStrings.map((s) => `<si><t>${escapeXml(s)}</t></si>`).join('')}</sst>`,
        'utf8',
      ),
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXmls.join('')}</sheetData></worksheet>`,
        'utf8',
      ),
    },
  ];

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const compressed = deflateRawSync(file.content);
    const crc = crc32(file.content);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(file.content.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(file.content.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDir, eocd]);
}

let api: TestServer | undefined;
let managedWorker: ManagedImportWorker | undefined;

// Note: This test uses the shared `stock-import` Redis queue.
// No external `worker:imports` process should run simultaneously, and this test
// must not clear or obliterate the shared queue.
beforeAll(async () => {
  api = await startServer();
  managedWorker = createImportWorker({
    outboxIntervalMs: 60_000,
    recoveryIntervalMs: 60_000,
    leaseDurationMs: 10_000,
  });
});

afterAll(async () => {
  const safeClose = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      console.error(`Cleanup warning (${label}):`, err);
    }
  };

  if (managedWorker) {
    await safeClose('managedWorker.close', () => managedWorker!.close());
  }
  await safeClose('importsLifecycle.close', () => importsLifecycle.close());
  if (api) {
    await safeClose('api.close', () => api!.close());
  }
  await safeClose('prisma.$disconnect', () => prisma.$disconnect());
});

describe('imports end-to-end (PostgreSQL + Redis/BullMQ)', () => {
  it('processes an uploaded STOCK workbook via BullMQ worker into PostgreSQL and Stock Ledger', async () => {
    const company = await createCompany('Imports E2E');
    const variant = await prisma.variant.findUniqueOrThrow({
      where: { id: company.variantId },
      select: { sku: true },
    });

    const workbook = buildStockXlsxBuffer([
      [...STOCK_COLUMNS],
      [variant.sku, 'Zenmark', 'Accessory', '499', '5', '0', '0', '0', '0', '0', '0', '0', '10', '', '', ''],
      [variant.sku, 'ZENMAR', 'ACCESSORIES', '499', '3', '0', '0', '0', '0', '0', '0', '0', '2', '', '', ''],
    ]);

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(workbook)]), 'stock-e2e.xlsx');
    form.append(
      'locationMap',
      JSON.stringify({
        Q_HZ: company.warehouseId,
        Q_CS: company.storeId,
      }),
    );

    const uploadRes = await fetch(`${api!.baseUrl}/api/imports`, {
      method: 'POST',
      headers: { 'x-user-id': company.adminId },
      body: form,
    });
    expect(uploadRes.status).toBe(202);

    const queued = (await uploadRes.json()) as {
      id: string;
      status: string;
      fileHash: string;
      originalFilename: string;
      reimportOfJobId: string | null;
      totalRows: number;
    };
    expect(queued.id).toBeTruthy();
    expect(queued.status).toBe('QUEUED');
    expect(queued.fileHash).toMatch(/^[0-9a-f]{64}$/);
    expect(queued.originalFilename).toBe('stock-e2e.xlsx');
    expect(queued.reimportOfJobId).toBeNull();
    expect(queued.totalRows).toBe(2);

    let completedBody: Record<string, unknown> | null = null;
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const statusRes = await api!.call('GET', `/api/imports/${queued.id}`, {
        userId: company.adminId,
      });
      expect(statusRes.status).toBe(200);

      if (statusRes.body.status === 'FAILED') {
        throw new Error(`ImportJob failed unexpectedly: ${statusRes.body.errorSummary}`);
      }
      if (statusRes.body.status === 'COMPLETED') {
        completedBody = statusRes.body as Record<string, unknown>;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    expect(completedBody).not.toBeNull();
    expect(completedBody).toMatchObject({
      id: queued.id,
      tenantId: company.tenantId,
      status: 'COMPLETED',
      totalRows: 2,
      loadedCount: 1,
      correctedCount: 1,
      leftOutCount: 0,
      unprocessedCount: 0,
      movementsCreatedCount: 4,
      movementsSkippedCount: 0,
    });

    const reportRows = completedBody!.reportRows as Array<{
      rowNumber: number;
      outcome: string;
      movementsCreated: number;
    }>;
    expect(reportRows).toHaveLength(2);
    expect(reportRows[0]).toMatchObject({ rowNumber: 2, outcome: 'LOADED', movementsCreated: 2 });
    expect(reportRows[1]).toMatchObject({ rowNumber: 3, outcome: 'CORRECTED', movementsCreated: 2 });

    const persistedJob = await prisma.importJob.findFirstOrThrow({
      where: { id: queued.id, tenantId: company.tenantId },
      select: { workbookData: true, status: true },
    });
    expect(persistedJob.status).toBe('COMPLETED');
    expect(persistedJob.workbookData).toBeNull();

    expect(await onHand(prisma, company.tenantId, company.variantId, company.warehouseId)).toBe(8);
    expect(await onHand(prisma, company.tenantId, company.variantId, company.storeId)).toBe(12);
    expect(await balance(company, company.warehouseId)).toBe(8);
    expect(await balance(company, company.storeId)).toBe(12);
  });

  it('prevents Tenant B from reading Tenant A import job (404) while Tenant A can retrieve it', async () => {
    const tenantA = await createCompany('Imports Isolation A');
    const tenantB = await createCompany('Imports Isolation B');
    const variantA = await prisma.variant.findUniqueOrThrow({
      where: { id: tenantA.variantId },
      select: { sku: true },
    });

    const workbook = buildStockXlsxBuffer([
      [...STOCK_COLUMNS],
      [variantA.sku, 'Zenmark', 'Accessory', '499', '2', '0', '0', '0', '0', '0', '0', '0', '0', '', '', ''],
    ]);

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(workbook)]), 'tenant-a-isolation.xlsx');
    form.append('locationMap', JSON.stringify({ Q_HZ: tenantA.warehouseId }));

    const uploadRes = await fetch(`${api!.baseUrl}/api/imports`, {
      method: 'POST',
      headers: { 'x-user-id': tenantA.adminId },
      body: form,
    });
    expect(uploadRes.status).toBe(202);
    const queued = (await uploadRes.json()) as { id: string };

    // Tenant B's admin must receive 404 when requesting Tenant A's import job
    const crossTenantRes = await api!.call('GET', `/api/imports/${queued.id}`, {
      userId: tenantB.adminId,
    });
    expect(crossTenantRes.status).toBe(404);

    // Tenant A's admin can still retrieve the same import job
    const ownTenantRes = await api!.call('GET', `/api/imports/${queued.id}`, {
      userId: tenantA.adminId,
    });
    expect(ownTenantRes.status).toBe(200);
    expect(ownTenantRes.body.id).toBe(queued.id);
    expect(ownTenantRes.body.tenantId).toBe(tenantA.tenantId);

    // Wait for worker completion before afterAll shuts down the worker
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const poll = await api!.call('GET', `/api/imports/${queued.id}`, {
        userId: tenantA.adminId,
      });
      if (poll.body.status === 'COMPLETED' || poll.body.status === 'FAILED') {
        expect(poll.body.status).toBe('COMPLETED');
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  });

  it('rejects uploading the same completed workbook again without allowReimport (409 DUPLICATE_REQUEST)', async () => {
    const company = await createCompany('Imports Duplicate');
    const variant = await prisma.variant.findUniqueOrThrow({
      where: { id: company.variantId },
      select: { sku: true },
    });

    const workbook = buildStockXlsxBuffer([
      [...STOCK_COLUMNS],
      [variant.sku, 'Zenmark', 'Accessory', '499', '4', '0', '0', '0', '0', '0', '0', '0', '0', '', '', ''],
    ]);

    const upload = () => {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(workbook)]), 'duplicate-check.xlsx');
      form.append('locationMap', JSON.stringify({ Q_HZ: company.warehouseId }));
      return fetch(`${api!.baseUrl}/api/imports`, {
        method: 'POST',
        headers: { 'x-user-id': company.adminId },
        body: form,
      });
    };

    const firstRes = await upload();
    expect(firstRes.status).toBe(202);
    const firstJob = (await firstRes.json()) as { id: string };

    const deadline = Date.now() + 15_000;
    let firstCompleted = false;
    while (Date.now() < deadline) {
      const poll = await api!.call('GET', `/api/imports/${firstJob.id}`, {
        userId: company.adminId,
      });
      if (poll.body.status === 'FAILED') {
        throw new Error(`First ImportJob failed unexpectedly: ${poll.body.errorSummary}`);
      }
      if (poll.body.status === 'COMPLETED') {
        firstCompleted = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(firstCompleted).toBe(true);

    // Re-uploading the exact same workbook without allowReimport=true or reimportOfJobId
    const secondRes = await upload();
    expect(secondRes.status).toBe(409);
    const secondBody = (await secondRes.json()) as {
      error: { code: string; details?: { existingJobId?: string } };
    };
    expect(secondBody.error.code).toBe('DUPLICATE_REQUEST');
    expect(secondBody.error.details?.existingJobId).toBe(firstJob.id);

    // Verify original import remains COMPLETED
    const originalCheck = await api!.call('GET', `/api/imports/${firstJob.id}`, {
      userId: company.adminId,
    });
    expect(originalCheck.status).toBe(200);
    expect(originalCheck.body.status).toBe('COMPLETED');
  });

  it('allows intentional re-import with allowReimport=true, links reimportOfJobId, and skips duplicate stock', async () => {
    const company = await createCompany('Imports Reimport');
    const variant = await prisma.variant.findUniqueOrThrow({
      where: { id: company.variantId },
      select: { sku: true },
    });

    const workbook = buildStockXlsxBuffer([
      [...STOCK_COLUMNS],
      [variant.sku, 'Zenmark', 'Accessory', '499', '6', '0', '0', '0', '0', '0', '0', '0', '0', '', '', ''],
    ]);

    const upload = (allowReimport?: boolean) => {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(workbook)]), 'reimport-check.xlsx');
      form.append('locationMap', JSON.stringify({ Q_HZ: company.warehouseId }));
      if (allowReimport !== undefined) {
        form.append('allowReimport', String(allowReimport));
      }
      return fetch(`${api!.baseUrl}/api/imports`, {
        method: 'POST',
        headers: { 'x-user-id': company.adminId },
        body: form,
      });
    };

    const pollUntilCompleted = async (jobId: string) => {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const poll = await api!.call('GET', `/api/imports/${jobId}`, {
          userId: company.adminId,
        });
        expect(poll.status).toBe(200);
        if (poll.body.status === 'FAILED') {
          throw new Error(`ImportJob ${jobId} failed unexpectedly: ${poll.body.errorSummary}`);
        }
        if (poll.body.status === 'COMPLETED') {
          return poll.body as Record<string, unknown>;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`Timed out waiting for ImportJob ${jobId} to complete`);
    };

    const firstRes = await upload();
    expect(firstRes.status).toBe(202);
    const firstJob = (await firstRes.json()) as { id: string };
    const firstCompleted = await pollUntilCompleted(firstJob.id);
    expect(firstCompleted.movementsCreatedCount).toBe(1);

    // Upload exact same workbook with allowReimport=true
    const secondRes = await upload(true);
    expect(secondRes.status).toBe(202);
    const secondJob = (await secondRes.json()) as { id: string; reimportOfJobId: string | null };
    expect(secondJob.id).not.toBe(firstJob.id);
    expect(secondJob.reimportOfJobId).toBe(firstJob.id);

    const secondCompleted = await pollUntilCompleted(secondJob.id);
    expect(secondCompleted.status).toBe('COMPLETED');
    expect(secondCompleted.reimportOfJobId).toBe(firstJob.id);
    expect(secondCompleted.movementsCreatedCount).toBe(0);
    expect(secondCompleted.movementsSkippedCount).toBe(1);

    // Verify both jobs remain retrievable and COMPLETED, and no duplicate stock was added
    const firstCheck = await api!.call('GET', `/api/imports/${firstJob.id}`, {
      userId: company.adminId,
    });
    expect(firstCheck.status).toBe(200);
    expect(firstCheck.body.status).toBe('COMPLETED');

    const secondCheck = await api!.call('GET', `/api/imports/${secondJob.id}`, {
      userId: company.adminId,
    });
    expect(secondCheck.status).toBe(200);
    expect(secondCheck.body.status).toBe('COMPLETED');

    expect(await onHand(prisma, company.tenantId, company.variantId, company.warehouseId)).toBe(6);
  });

  it('rejects locationMap referencing a location from another tenant (404 NOT_FOUND) and creates no job', async () => {
    const tenantA = await createCompany('Imports LocMap A');
    const tenantB = await createCompany('Imports LocMap B');
    const variantA = await prisma.variant.findUniqueOrThrow({
      where: { id: tenantA.variantId },
      select: { sku: true },
    });

    const workbook = buildStockXlsxBuffer([
      [...STOCK_COLUMNS],
      [variantA.sku, 'Zenmark', 'Accessory', '499', '3', '0', '0', '0', '0', '0', '0', '0', '0', '', '', ''],
    ]);

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(workbook)]), 'cross-tenant-location.xlsx');
    form.append('locationMap', JSON.stringify({ Q_HZ: tenantB.warehouseId }));

    const res = await fetch(`${api!.baseUrl}/api/imports`, {
      method: 'POST',
      headers: { 'x-user-id': tenantA.adminId },
      body: form,
    });
    expect(res.status).toBe(404);

    const body = (await res.json()) as {
      error: { code: string; message: string; details: unknown };
    };
    expect(body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Location not found',
        details: null,
      },
    });

    expect(await prisma.importJob.count({ where: { tenantId: tenantA.tenantId } })).toBe(0);
  });

  it('forbids READ_ONLY role from uploading imports (403 FORBIDDEN) and creates no job', async () => {
    const company = await createCompany('Imports RBAC');
    const variant = await prisma.variant.findUniqueOrThrow({
      where: { id: company.variantId },
      select: { sku: true },
    });

    const readOnlyUser = await prisma.user.create({
      data: {
        tenantId: company.tenantId,
        email: `ro-${randomUUID()}@test.local`,
        name: 'Read only user',
      },
    });
    await prisma.userRole.create({
      data: { userId: readOnlyUser.id, role: 'READ_ONLY', locationId: null },
    });

    const workbook = buildStockXlsxBuffer([
      [...STOCK_COLUMNS],
      [variant.sku, 'Zenmark', 'Accessory', '499', '1', '0', '0', '0', '0', '0', '0', '0', '0', '', '', ''],
    ]);

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(workbook)]), 'rbac-forbidden.xlsx');
    form.append('locationMap', JSON.stringify({ Q_HZ: company.warehouseId }));

    const res = await fetch(`${api!.baseUrl}/api/imports`, {
      method: 'POST',
      headers: { 'x-user-id': readOnlyUser.id },
      body: form,
    });
    expect(res.status).toBe(403);

    const body = (await res.json()) as {
      error: { code: string; message: string; details: unknown };
    };
    expect(body).toEqual({
      error: {
        code: 'FORBIDDEN',
        message: 'You do not have permission for this action',
        details: null,
      },
    });

    expect(await prisma.importJob.count({ where: { tenantId: company.tenantId } })).toBe(0);
  });

  it('recovers an expired lease, fences stale Worker A with StaleLeaseError, and completes via Worker B without duplicate stock', async () => {
    const company = await createCompany('Imports Lease Recovery');
    const variant = await prisma.variant.findUniqueOrThrow({
      where: { id: company.variantId },
      select: { sku: true },
    });

    const workbook = buildStockXlsxBuffer([
      [...STOCK_COLUMNS],
      [variant.sku, 'Zenmark', 'Accessory', '499', '7', '0', '0', '0', '0', '0', '0', '0', '0', '', '', ''],
    ]);
    const fileHash = computeFileHash(workbook);
    const repo = new PrismaImportRepository();

    const job = await repo.createJob({
      tenantId: company.tenantId,
      uploadedById: company.adminId,
      fileHash,
      originalFilename: 'lease-recovery.xlsx',
      workbookData: workbook,
      locationMap: { Q_HZ: company.warehouseId },
      totalRows: 1,
    });
    expect(job.status).toBe('QUEUED');
    expect(job.dispatchGeneration).toBe(1);

    // Worker A claims the job and captures its lease token
    const claimA = await repo.claimJob(company.tenantId, job.id, 'worker-A', 60_000);
    expect(claimA).not.toBeNull();
    const leaseTokenA = claimA!.leaseToken;

    // Expire Worker A's lease via controlled DB update
    await prisma.importJob.update({
      where: { id: job.id },
      data: { leaseExpiresAt: new Date(Date.now() - 10_000) },
    });

    // Run actual expired-lease recovery
    const recovery = await repo.recoverExpiredLeases();
    expect(recovery.requeued).toBeGreaterThanOrEqual(1);

    const afterRecovery = await prisma.importJob.findFirstOrThrow({
      where: { id: job.id, tenantId: company.tenantId },
    });
    expect(afterRecovery.status).toBe('QUEUED');
    expect(afterRecovery.dispatchGeneration).toBe(2);
    expect(afterRecovery.workerId).toBeNull();
    expect(afterRecovery.leaseToken).toBeNull();
    expect(afterRecovery.leaseExpiresAt).toBeNull();
    expect(afterRecovery.dispatchedAt).toBeNull();

    // Worker B claims the recovered job and gets a new lease token
    const claimB = await repo.claimJob(company.tenantId, job.id, 'worker-B', 60_000);
    expect(claimB).not.toBeNull();
    const leaseTokenB = claimB!.leaseToken;
    expect(leaseTokenB).not.toBe(leaseTokenA);

    const noOpDedupStore: ImportDeduplicationStore = {
      hasCompleted: () => false,
      markCompleted: () => undefined,
    };

    // Worker A attempts chunk execution with its stale leaseTokenA -> must fail with StaleLeaseError
    let staleErr: unknown = null;
    try {
      await executeImportJob(
        {
          jobId: job.id,
          tenantId: company.tenantId,
          actorId: company.adminId,
          fileName: 'lease-recovery.xlsx',
          fileHash,
          workbookBuffer: workbook,
          locationMap: { Q_HZ: company.warehouseId },
          preloadVariants: preloadTenantVariantMap,
        },
        {
          dedupStore: noOpDedupStore,
          ledger: { recordMovement, recordMovements },
          runInTransaction: (fn, opts) => prisma.$transaction(fn, opts),
          beforeChunkInTx: async (tx) => {
            await repo.assertAndExtendLeaseInTx(tx, company.tenantId, job.id, leaseTokenA);
          },
          onChunkCommitted: async (tx, ctx) => {
            await repo.persistChunkProgressInTx(tx, {
              tenantId: company.tenantId,
              jobId: job.id,
              leaseToken: leaseTokenA,
              chunkRows: ctx.rows,
              newlyCreatedCount: ctx.newlyCreatedCount,
              skippedExistingCount: ctx.skippedExistingCount,
            });
          },
        },
        claimA!.job.attempts,
      );
    } catch (err) {
      staleErr = err;
    }

    expect(staleErr).toBeInstanceOf(ImportExecutionError);
    expect((staleErr as ImportExecutionError).cause).toBeInstanceOf(StaleLeaseError);

    // Stale operation must NOT have committed movements or progress
    expect(await onHand(prisma, company.tenantId, company.variantId, company.warehouseId)).toBe(0);
    const afterStaleAttempt = await prisma.importJob.findFirstOrThrow({
      where: { id: job.id, tenantId: company.tenantId },
    });
    expect(afterStaleAttempt.status).toBe('PROCESSING');
    expect(afterStaleAttempt.leaseToken).toBe(leaseTokenB);
    expect(afterStaleAttempt.loadedCount).toBe(0);
    expect(afterStaleAttempt.movementsCreatedCount).toBe(0);

    // Worker B executes and completes the import cleanly
    const resultB = await executeImportJob(
      {
        jobId: job.id,
        tenantId: company.tenantId,
        actorId: company.adminId,
        fileName: 'lease-recovery.xlsx',
        fileHash,
        workbookBuffer: workbook,
        locationMap: { Q_HZ: company.warehouseId },
        preloadVariants: preloadTenantVariantMap,
      },
      {
        dedupStore: noOpDedupStore,
        ledger: { recordMovement, recordMovements },
        runInTransaction: (fn, opts) => prisma.$transaction(fn, opts),
        beforeChunkInTx: async (tx) => {
          await repo.assertAndExtendLeaseInTx(tx, company.tenantId, job.id, leaseTokenB);
        },
        onChunkCommitted: async (tx, ctx) => {
          await repo.persistChunkProgressInTx(tx, {
            tenantId: company.tenantId,
            jobId: job.id,
            leaseToken: leaseTokenB,
            chunkRows: ctx.rows,
            newlyCreatedCount: ctx.newlyCreatedCount,
            skippedExistingCount: ctx.skippedExistingCount,
          });
        },
      },
      claimB!.job.attempts,
    );
    await repo.completeJob(company.tenantId, job.id, leaseTokenB, resultB);

    // Verify BullMQ dispatcher accepts the generation-2 job ID without duplicating work
    const dispatcher = new BullMQImportDispatcher(repo);
    try {
      expect(bullmqJobId(job.id, afterRecovery.dispatchGeneration)).toBe(`${job.id}-2`);
      const enqueued = await dispatcher.enqueueJob({
        importJobId: job.id,
        tenantId: company.tenantId,
        fileHash,
        dispatchGeneration: afterRecovery.dispatchGeneration,
      });
      expect(enqueued).toBe(true);
    } finally {
      await dispatcher.close();
    }

    const finalJob = await prisma.importJob.findFirstOrThrow({
      where: { id: job.id, tenantId: company.tenantId },
    });
    expect(finalJob.status).toBe('COMPLETED');
    expect(finalJob.movementsCreatedCount).toBe(1);
    expect(finalJob.movementsSkippedCount).toBe(0);
    expect(await onHand(prisma, company.tenantId, company.variantId, company.warehouseId)).toBe(7);
    expect(
      await prisma.stockMovement.count({
        where: { tenantId: company.tenantId, variantId: company.variantId },
      }),
    ).toBe(1);
  });

  it('dispatches an undispatched QUEUED job via BullMQImportDispatcher.runOutboxDispatchCycle and completes via worker', async () => {
    const company = await createCompany('Imports Outbox Recovery');
    const variant = await prisma.variant.findUniqueOrThrow({
      where: { id: company.variantId },
      select: { sku: true },
    });

    const workbook = buildStockXlsxBuffer([
      [...STOCK_COLUMNS],
      [variant.sku, 'Zenmark', 'Accessory', '499', '9', '0', '0', '0', '0', '0', '0', '0', '0', '', '', ''],
    ]);
    const fileHash = computeFileHash(workbook);
    const repo = new PrismaImportRepository();

    // Simulate a persisted QUEUED job created while Redis was unavailable (dispatchedAt = null)
    const job = await repo.createJob({
      tenantId: company.tenantId,
      uploadedById: company.adminId,
      fileHash,
      originalFilename: 'outbox-recovery.xlsx',
      workbookData: workbook,
      locationMap: { Q_HZ: company.warehouseId },
      totalRows: 1,
    });
    expect(job.status).toBe('QUEUED');
    expect(job.dispatchedAt).toBeNull();
    expect(job.dispatchGeneration).toBe(1);

    const dispatcher = new BullMQImportDispatcher(repo);
    try {
      const dispatchedCount = await dispatcher.runOutboxDispatchCycle();
      expect(dispatchedCount).toBeGreaterThanOrEqual(1);
    } finally {
      await dispatcher.close();
    }

    const afterDispatch = await prisma.importJob.findFirstOrThrow({
      where: { id: job.id, tenantId: company.tenantId },
      select: { dispatchedAt: true, dispatchGeneration: true },
    });
    expect(afterDispatch.dispatchedAt).not.toBeNull();
    expect(afterDispatch.dispatchGeneration).toBe(1);

    // Existing managedWorker processes the dispatched BullMQ job
    let finalBody: Record<string, unknown> | null = null;
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const statusRes = await api!.call('GET', `/api/imports/${job.id}`, {
        userId: company.adminId,
      });
      expect(statusRes.status).toBe(200);
      if (statusRes.body.status === 'FAILED') {
        throw new Error(`Outbox ImportJob failed unexpectedly: ${statusRes.body.errorSummary}`);
      }
      if (statusRes.body.status === 'COMPLETED') {
        finalBody = statusRes.body as Record<string, unknown>;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    expect(finalBody).not.toBeNull();
    expect(finalBody!.status).toBe('COMPLETED');
    expect(finalBody!.movementsCreatedCount).toBe(1);
    expect(await onHand(prisma, company.tenantId, company.variantId, company.warehouseId)).toBe(9);
    expect(
      await prisma.stockMovement.count({
        where: { tenantId: company.tenantId, variantId: company.variantId },
      }),
    ).toBe(1);
  });
});
