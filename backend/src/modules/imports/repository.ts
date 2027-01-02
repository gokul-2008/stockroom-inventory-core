import { randomUUID } from 'node:crypto';
import { Prisma, type ImportJob, type ImportJobStatus } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import type { Tx } from '../stock-ledger-bridge/index.js';
import {
  variantLookupKey,
  type ImportDeduplicationStore,
  type ImportJobResult,
  type RowImportResult,
} from './loader.js';
import type { QuantityColumn } from './types.js';

export const DEFAULT_LEASE_DURATION_MS = 120_000;
export const DEFAULT_MAX_JOB_ATTEMPTS = 3;

export class StaleLeaseError extends Error {
  constructor(jobId: string, expectedToken: string) {
    super(`Stale worker lease for ImportJob ${jobId} (token ${expectedToken} is no longer active)`);
    this.name = 'StaleLeaseError';
  }
}

export interface CreateImportJobInput {
  tenantId: string;
  uploadedById: string;
  fileHash: string;
  originalFilename: string;
  workbookData: Buffer;
  locationMap: Partial<Record<QuantityColumn, string>>;
  totalRows: number;
  allowReimport?: boolean;
  reimportOfJobId?: string;
}

export class PrismaImportDeduplicationStore implements ImportDeduplicationStore {
  async hasCompleted(tenantId: string, fileHash: string): Promise<boolean> {
    const existing = await prisma.importJob.findFirst({
      where: { tenantId, fileHash, status: 'COMPLETED' },
      select: { id: true },
    });
    return existing !== null;
  }

  async markCompleted(_tenantId: string, _fileHash: string, _jobId: string): Promise<void> {
    // Completion is persisted atomically by PrismaImportRepository.completeJobInTx.
  }
}

export function reconcileReportRows(existingJson: Prisma.JsonValue | null, chunkRows: RowImportResult[]): RowImportResult[] {
  const byRow = new Map<number, RowImportResult>();
  if (Array.isArray(existingJson)) {
    for (const item of existingJson) {
      if (item && typeof item === 'object' && 'rowNumber' in item) {
        const row = item as unknown as RowImportResult;
        byRow.set(row.rowNumber, row);
      }
    }
  }
  for (const row of chunkRows) {
    byRow.set(row.rowNumber, row);
  }
  return Array.from(byRow.values()).sort((a, b) => a.rowNumber - b.rowNumber);
}

export function summarizeCounts(rows: RowImportResult[]) {
  let loadedCount = 0;
  let correctedCount = 0;
  let leftOutCount = 0;
  let unprocessedCount = 0;

  for (const row of rows) {
    if (row.outcome === 'LOADED') loadedCount += 1;
    else if (row.outcome === 'CORRECTED') correctedCount += 1;
    else if (row.outcome === 'LEFT_OUT') leftOutCount += 1;
    else unprocessedCount += 1;
  }

  return { loadedCount, correctedCount, leftOutCount, unprocessedCount };
}

export async function preloadTenantVariantMap(tenantId: string): Promise<Map<string, string>> {
  const variants = await prisma.variant.findMany({
    where: { tenantId },
    select: {
      id: true,
      sku: true,
      barcode: true,
      product: { select: { name: true } },
    },
  });

  const map = new Map<string, string>();
  const productCounts = new Map<string, number>();
  for (const v of variants) {
    const productKey = variantLookupKey('', v.product.name);
    productCounts.set(productKey, (productCounts.get(productKey) ?? 0) + 1);
  }

  for (const v of variants) {
    // Always index by unique tenant SKU.
    map.set(variantLookupKey('', v.sku), v.id);
    // Only index by product name when the product has a single unambiguous variant;
    // never overwrite or guess between multiple variants of the same product.
    const productKey = variantLookupKey('', v.product.name);
    if (productCounts.get(productKey) === 1) {
      map.set(productKey, v.id);
    }
  }
  return map;
}

export class PrismaImportRepository {
  async createJob(input: CreateImportJobInput): Promise<ImportJob> {
    const active = await prisma.importJob.findFirst({
      where: {
        tenantId: input.tenantId,
        fileHash: input.fileHash,
        status: { in: ['QUEUED', 'PROCESSING'] },
      },
      select: { id: true, status: true },
    });
    if (active) {
      throw conflict('An active import for this file is already in progress', {
        existingJobId: active.id,
        status: active.status,
      });
    }

    let resolvedReimportParentId: string | null = input.reimportOfJobId ?? null;
    if (input.reimportOfJobId) {
      const parent = await prisma.importJob.findFirst({
        where: { id: input.reimportOfJobId, tenantId: input.tenantId },
        select: { id: true, status: true },
      });
      if (!parent) throw notFound('Parent import job');
      if (parent.status !== 'COMPLETED') {
        throw unprocessable('Re-import parent must be a previously COMPLETED import job');
      }
    } else if (!input.allowReimport) {
      const completed = await prisma.importJob.findFirst({
        where: { tenantId: input.tenantId, fileHash: input.fileHash, status: 'COMPLETED' },
        orderBy: { completedAt: 'desc' },
        select: { id: true, completedAt: true },
      });
      if (completed) {
        throw new (await import('../../utils/errors.js')).HttpError(
          409,
          'DUPLICATE_REQUEST',
          'This file has already been imported. Pass allowReimport=true to run an intentional re-import.',
          { existingJobId: completed.id, completedAt: completed.completedAt },
        );
      }
    } else {
      const latestCompleted = await prisma.importJob.findFirst({
        where: { tenantId: input.tenantId, fileHash: input.fileHash, status: 'COMPLETED' },
        orderBy: { completedAt: 'desc' },
        select: { id: true },
      });
      resolvedReimportParentId = latestCompleted?.id ?? null;
    }

    try {
      return await prisma.importJob.create({
        data: {
          tenantId: input.tenantId,
          uploadedById: input.uploadedById,
          fileHash: input.fileHash,
          originalFilename: input.originalFilename,
          status: 'QUEUED',
          dispatchGeneration: 1,
          workbookData: Uint8Array.from(input.workbookData),
          locationMap: input.locationMap as Prisma.InputJsonValue,
          reportVersion: 1,
          totalRows: input.totalRows,
          unprocessedCount: input.totalRows,
          reimportOfJobId: resolvedReimportParentId,
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw conflict('An active import for this file is already in progress');
      }
      throw err;
    }
  }

  async getJobForTenant(tenantId: string, jobId: string) {
    const job = await prisma.importJob.findFirst({
      where: { id: jobId, tenantId },
      select: {
        id: true,
        tenantId: true,
        uploadedById: true,
        fileHash: true,
        originalFilename: true,
        status: true,
        attempts: true,
        dispatchGeneration: true,
        dispatchedAt: true,
        reimportOfJobId: true,
        reportVersion: true,
        totalRows: true,
        loadedCount: true,
        correctedCount: true,
        leftOutCount: true,
        unprocessedCount: true,
        movementsCreatedCount: true,
        movementsSkippedCount: true,
        errorSummary: true,
        reportRows: true,
        createdAt: true,
        startedAt: true,
        completedAt: true,
        updatedAt: true,
      },
    });
    if (!job) throw notFound('Import job');
    return job;
  }

  async findUndispatchedQueuedJobs(staleDispatchAgeMs = 120_000) {
    const staleBefore = new Date(Date.now() - staleDispatchAgeMs);
    return prisma.importJob.findMany({
      where: {
        status: 'QUEUED',
        OR: [{ dispatchedAt: null }, { dispatchedAt: { lt: staleBefore } }],
      },
      orderBy: { createdAt: 'asc' },
      take: 25,
      select: {
        id: true,
        tenantId: true,
        fileHash: true,
        dispatchGeneration: true,
      },
    });
  }

  async markDispatched(jobId: string, dispatchGeneration: number): Promise<void> {
    await prisma.importJob.updateMany({
      where: { id: jobId, dispatchGeneration, status: 'QUEUED' },
      data: { dispatchedAt: new Date(), lastDispatchError: null },
    });
  }

  async recordDispatchError(
    jobId: string,
    dispatchGeneration: number,
    errorMessage: string,
  ): Promise<void> {
    await prisma.importJob.updateMany({
      where: { id: jobId, dispatchGeneration, status: 'QUEUED' },
      data: {
        dispatchAttempts: { increment: 1 },
        lastDispatchError: errorMessage.slice(0, 1000),
      },
    });
  }

  async claimJob(
    tenantId: string,
    jobId: string,
    workerId: string,
    leaseDurationMs = DEFAULT_LEASE_DURATION_MS,
  ): Promise<{ job: ImportJob; leaseToken: string } | null> {
    const leaseToken = randomUUID();
    const now = new Date();
    const leaseExpiresAt = new Date(now.getTime() + leaseDurationMs);

    const updated = await prisma.importJob.updateMany({
      where: { id: jobId, tenantId, status: 'QUEUED' },
      data: {
        status: 'PROCESSING',
        workerId,
        leaseToken,
        attempts: { increment: 1 },
        startedAt: now,
        heartbeatAt: now,
        leaseExpiresAt,
      },
    });

    if (updated.count === 0) {
      return null;
    }

    const job = await prisma.importJob.findFirst({ where: { id: jobId, tenantId } });
    if (!job) return null;
    return { job, leaseToken };
  }

  async assertAndExtendLeaseInTx(
    tx: Tx,
    tenantId: string,
    jobId: string,
    expectedLeaseToken: string,
    leaseDurationMs = DEFAULT_LEASE_DURATION_MS,
  ): Promise<ImportJob> {
    const rows = await tx.$queryRaw<
      Array<{ id: string; status: ImportJobStatus; leaseToken: string | null }>
    >`SELECT id, status, "leaseToken" FROM "ImportJob" WHERE id = ${jobId} AND "tenantId" = ${tenantId} FOR UPDATE`;

    const current = rows[0];
    if (!current || current.status !== 'PROCESSING' || current.leaseToken !== expectedLeaseToken) {
      throw new StaleLeaseError(jobId, expectedLeaseToken);
    }

    const now = new Date();
    return tx.importJob.update({
      where: { id: jobId },
      data: {
        heartbeatAt: now,
        leaseExpiresAt: new Date(now.getTime() + leaseDurationMs),
      },
    });
  }

  async persistChunkProgressInTx(
    tx: Tx,
    params: {
      tenantId: string;
      jobId: string;
      leaseToken: string;
      chunkRows: RowImportResult[];
      newlyCreatedCount: number;
      skippedExistingCount: number;
      leaseDurationMs?: number;
    },
  ): Promise<void> {
    const locked = await this.assertAndExtendLeaseInTx(
      tx,
      params.tenantId,
      params.jobId,
      params.leaseToken,
      params.leaseDurationMs,
    );

    const mergedRows = reconcileReportRows(locked.reportRows, params.chunkRows);
    const counts = summarizeCounts(mergedRows);
    const totalRows = Math.max(locked.totalRows, mergedRows.length);
    const processedCount = counts.loadedCount + counts.correctedCount + counts.leftOutCount;
    const unprocessedCount = Math.max(0, totalRows - processedCount);

    await tx.importJob.update({
      where: { id: params.jobId },
      data: {
        reportRows: mergedRows as unknown as Prisma.InputJsonValue,
        totalRows,
        loadedCount: counts.loadedCount,
        correctedCount: counts.correctedCount,
        leftOutCount: counts.leftOutCount,
        unprocessedCount,
        movementsCreatedCount: { increment: params.newlyCreatedCount },
        movementsSkippedCount: { increment: params.skippedExistingCount },
      },
    });
  }

  async completeJob(
    tenantId: string,
    jobId: string,
    leaseToken: string,
    result: ImportJobResult,
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await this.assertAndExtendLeaseInTx(tx, tenantId, jobId, leaseToken);
      await tx.importJob.update({
        where: { id: jobId },
        data: {
          status: 'COMPLETED',
          totalRows: result.totalRows,
          loadedCount: result.loadedCount,
          correctedCount: result.correctedCount,
          leftOutCount: result.leftOutCount,
          unprocessedCount: 0,
          reportRows: result.rows as unknown as Prisma.InputJsonValue,
          workbookData: null,
          errorSummary: null,
          leaseToken: null,
          leaseExpiresAt: null,
          completedAt: new Date(),
        },
      });
    });
  }

  async requeueForRetry(
    tenantId: string,
    jobId: string,
    leaseToken: string,
    errorMessage: string,
    partialResult?: ImportJobResult,
  ): Promise<void> {
    await prisma.importJob.updateMany({
      where: { id: jobId, tenantId, leaseToken, status: 'PROCESSING' },
      data: {
        status: 'QUEUED',
        workerId: null,
        leaseToken: null,
        leaseExpiresAt: null,
        errorSummary: errorMessage.slice(0, 1000),
        ...(partialResult
          ? {
              totalRows: partialResult.totalRows,
              loadedCount: partialResult.loadedCount,
              correctedCount: partialResult.correctedCount,
              leftOutCount: partialResult.leftOutCount,
              unprocessedCount: partialResult.unprocessedCount,
              reportRows: partialResult.rows as unknown as Prisma.InputJsonValue,
            }
          : {}),
      },
    });
  }

  async failJob(
    tenantId: string,
    jobId: string,
    leaseToken: string,
    errorMessage: string,
    partialResult?: ImportJobResult,
  ): Promise<void> {
    await prisma.importJob.updateMany({
      where: { id: jobId, tenantId, leaseToken, status: 'PROCESSING' },
      data: {
        status: 'FAILED',
        errorSummary: errorMessage.slice(0, 1000),
        leaseToken: null,
        leaseExpiresAt: null,
        ...(partialResult
          ? {
              totalRows: partialResult.totalRows,
              loadedCount: partialResult.loadedCount,
              correctedCount: partialResult.correctedCount,
              leftOutCount: partialResult.leftOutCount,
              unprocessedCount: partialResult.unprocessedCount,
              reportRows: partialResult.rows as unknown as Prisma.InputJsonValue,
            }
          : {}),
      },
    });
  }

  async recoverExpiredLeases(maxAttempts = DEFAULT_MAX_JOB_ATTEMPTS): Promise<{
    requeued: number;
    failed: number;
  }> {
    return prisma.$transaction(async (tx) => {
      const expired = await tx.$queryRaw<Array<{ id: string; attempts: number }>>`
        SELECT id, attempts
        FROM "ImportJob"
        WHERE status = 'PROCESSING' AND "leaseExpiresAt" < NOW()
        FOR UPDATE SKIP LOCKED
      `;

      let requeued = 0;
      let failed = 0;

      for (const job of expired) {
        if (job.attempts < maxAttempts) {
          await tx.importJob.update({
            where: { id: job.id },
            data: {
              status: 'QUEUED',
              dispatchGeneration: { increment: 1 },
              dispatchedAt: null,
              workerId: null,
              leaseToken: null,
              leaseExpiresAt: null,
            },
          });
          requeued += 1;
        } else {
          await tx.importJob.update({
            where: { id: job.id },
            data: {
              status: 'FAILED',
              errorSummary: 'Worker lease expired after max attempts',
              workerId: null,
              leaseToken: null,
              leaseExpiresAt: null,
            },
          });
          failed += 1;
        }
      }

      return { requeued, failed };
    });
  }
}
