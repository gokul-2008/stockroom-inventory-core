import { hostname } from 'node:os';
import { Queue, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { prisma } from '../../config/prisma.js';
import { createRedisConnection } from '../../config/redis.js';
import { HttpError } from '../../utils/errors.js';
import { recordMovement, recordMovements } from '../stock-ledger-bridge/index.js';
import {
  ImportExecutionError,
  executeImportJob,
  type ImportDeduplicationStore,
} from './loader.js';
import { DEFAULT_IMPORT_JOB_OPTIONS, IMPORT_QUEUE_NAME } from './redisConfig.js';
import {
  DEFAULT_LEASE_DURATION_MS,
  DEFAULT_MAX_JOB_ATTEMPTS,
  PrismaImportRepository,
  StaleLeaseError,
  preloadTenantVariantMap,
} from './repository.js';
import type { QuantityColumn } from './types.js';

export interface BullMQImportJobData {
  importJobId: string;
  tenantId: string;
  fileHash: string;
  dispatchGeneration: number;
}

export function bullmqJobId(importJobId: string, dispatchGeneration: number): string {
  return `${importJobId}-${dispatchGeneration}`;
}

/**
 * Durable outbox dispatcher: PostgreSQL ImportJob rows are created first in QUEUED state,
 * then enqueued to BullMQ using deterministic `${importJobId}-${dispatchGeneration}` job IDs.
 * If Redis is temporarily unavailable, jobs remain safely in PostgreSQL and are dispatched on
 * the next outbox sweep.
 */
export class BullMQImportDispatcher {
  private readonly queue: Queue<BullMQImportJobData>;
  private readonly connection: Redis;

  constructor(
    private readonly repo = new PrismaImportRepository(),
    connection?: Redis,
  ) {
    this.connection = connection ?? createRedisConnection();
    this.queue = new Queue<BullMQImportJobData>(IMPORT_QUEUE_NAME, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: DEFAULT_IMPORT_JOB_OPTIONS.attempts,
        backoff: {
          type: DEFAULT_IMPORT_JOB_OPTIONS.backoff.type,
          delay: DEFAULT_IMPORT_JOB_OPTIONS.backoff.delayMs,
        },
        removeOnComplete: DEFAULT_IMPORT_JOB_OPTIONS.removeOnComplete,
        removeOnFail: DEFAULT_IMPORT_JOB_OPTIONS.removeOnFail,
      },
    });
  }

  async enqueueJob(data: BullMQImportJobData): Promise<boolean> {
    try {
      await this.queue.add('stock-import', data, {
        jobId: bullmqJobId(data.importJobId, data.dispatchGeneration),
      });
      await this.repo.markDispatched(data.importJobId, data.dispatchGeneration);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.repo.recordDispatchError(data.importJobId, data.dispatchGeneration, msg);
      return false;
    }
  }

  async runOutboxDispatchCycle(staleDispatchAgeMs = 120_000): Promise<number> {
    const pending = await this.repo.findUndispatchedQueuedJobs(staleDispatchAgeMs);
    let dispatched = 0;
    for (const job of pending) {
      const ok = await this.enqueueJob({
        importJobId: job.id,
        tenantId: job.tenantId,
        fileHash: job.fileHash,
        dispatchGeneration: job.dispatchGeneration,
      });
      if (ok) dispatched += 1;
    }
    return dispatched;
  }

  async close(): Promise<void> {
    await this.queue.close();
    await this.connection.quit();
  }
}

/**
 * Processes a single claimed ImportJob from PostgreSQL using chunked transactions,
 * leaseToken fencing, and atomic per-chunk progress persistence.
 */
export async function processPersistedImportJob(
  data: BullMQImportJobData,
  deps: {
    repo?: PrismaImportRepository;
    workerId?: string;
    leaseDurationMs?: number;
    attemptsMade?: number;
    maxAttempts?: number;
  } = {},
): Promise<void> {
  const repo = deps.repo ?? new PrismaImportRepository();
  const workerId = deps.workerId ?? `${hostname()}:${process.pid}`;
  const leaseDurationMs = deps.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
  const attemptsMade = deps.attemptsMade ?? 0;
  const maxAttempts = deps.maxAttempts ?? DEFAULT_IMPORT_JOB_OPTIONS.attempts;

  const claimed = await repo.claimJob(data.tenantId, data.importJobId, workerId, leaseDurationMs);
  if (!claimed) {
    return;
  }

  const { job, leaseToken } = claimed;
  if (!job.workbookData) {
    await repo.failJob(data.tenantId, job.id, leaseToken, 'Workbook payload missing from ImportJob');
    return;
  }

  const noOpDedupStore: ImportDeduplicationStore = {
    hasCompleted: () => false,
    markCompleted: () => undefined,
  };

  try {
    const result = await executeImportJob(
      {
        jobId: job.id,
        tenantId: job.tenantId,
        actorId: job.uploadedById,
        fileName: job.originalFilename,
        fileHash: job.fileHash,
        workbookBuffer: Buffer.from(job.workbookData),
        locationMap: job.locationMap as Partial<Record<QuantityColumn, string>>,
        preloadVariants: preloadTenantVariantMap,
      },
      {
        dedupStore: noOpDedupStore,
        ledger: { recordMovement, recordMovements },
        runInTransaction: (fn, opts) => prisma.$transaction(fn, opts),
        // Strict lock order: ImportJob (FOR UPDATE + leaseToken check) -> Variant (FOR UPDATE)
        beforeChunkInTx: async (tx) => {
          await repo.assertAndExtendLeaseInTx(
            tx,
            job.tenantId,
            job.id,
            leaseToken,
            leaseDurationMs,
          );
        },
        onChunkCommitted: async (tx, ctx) => {
          await repo.persistChunkProgressInTx(tx, {
            tenantId: job.tenantId,
            jobId: job.id,
            leaseToken,
            chunkRows: ctx.rows,
            newlyCreatedCount: ctx.newlyCreatedCount,
            skippedExistingCount: ctx.skippedExistingCount,
            leaseDurationMs,
          });
        },
      },
      job.attempts,
    );

    await repo.completeJob(job.tenantId, job.id, leaseToken, result);
  } catch (err) {
    if (
      err instanceof StaleLeaseError ||
      (err instanceof ImportExecutionError && err.cause instanceof StaleLeaseError)
    ) {
      // Another worker/recovery sweep now owns this job; exit without touching ImportJob.
      return;
    }

    const message = err instanceof Error ? err.message : String(err);
    const partialResult = err instanceof ImportExecutionError ? err.partialResult : undefined;
    const isNonRetryable = err instanceof HttpError && err.status >= 400 && err.status < 500;
    const hasRemainingAttempts = attemptsMade + 1 < maxAttempts;

    if (!isNonRetryable && hasRemainingAttempts) {
      await repo.requeueForRetry(job.tenantId, job.id, leaseToken, message, partialResult);
    } else {
      await repo.failJob(job.tenantId, job.id, leaseToken, message, partialResult);
    }
    throw err;
  }
}

export interface ManagedImportWorker {
  worker: Worker<BullMQImportJobData>;
  dispatcher: BullMQImportDispatcher;
  close: () => Promise<void>;
}

export function createImportWorker(options: {
  workerId?: string;
  outboxIntervalMs?: number;
  recoveryIntervalMs?: number;
  leaseDurationMs?: number;
} = {}): ManagedImportWorker {
  const repo = new PrismaImportRepository();
  const workerConnection = createRedisConnection();
  const dispatcher = new BullMQImportDispatcher(repo);
  const workerId = options.workerId ?? `${hostname()}:${process.pid}`;

  const worker = new Worker<BullMQImportJobData>(
    IMPORT_QUEUE_NAME,
    async (bullJob: Job<BullMQImportJobData>) => {
      const configuredAttempts =
        typeof bullJob.opts.attempts === 'number'
          ? bullJob.opts.attempts
          : DEFAULT_IMPORT_JOB_OPTIONS.attempts;
      await processPersistedImportJob(bullJob.data, {
        repo,
        workerId,
        leaseDurationMs: options.leaseDurationMs,
        attemptsMade: bullJob.attemptsMade,
        maxAttempts: configuredAttempts,
      });
    },
    {
      connection: workerConnection,
      concurrency: 1,
    },
  );

  const outboxTimer = setInterval(() => {
    void dispatcher.runOutboxDispatchCycle().catch((err) => {
      console.error('Import outbox dispatch error:', err);
    });
  }, options.outboxIntervalMs ?? 15_000);

  const recoveryTimer = setInterval(() => {
    void repo.recoverExpiredLeases(DEFAULT_MAX_JOB_ATTEMPTS).catch((err) => {
      console.error('Import lease recovery error:', err);
    });
  }, options.recoveryIntervalMs ?? 30_000);

  const close = async () => {
    clearInterval(outboxTimer);
    clearInterval(recoveryTimer);
    await worker.close();
    await dispatcher.close();
    await workerConnection.quit();
  };

  return { worker, dispatcher, close };
}
