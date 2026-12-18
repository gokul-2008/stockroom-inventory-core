import type { Tx } from '../stock-ledger-bridge/index.js';
import {
  executeImportJob,
  type ImportDeduplicationStore,
  type ImportJobPayload,
  type ImportJobResult,
  type ImportJobStatus,
  type LedgerBridgePort,
} from './loader.js';
import { DEFAULT_IMPORT_JOB_OPTIONS, type ImportQueueJobOptions } from './redisConfig.js';

export interface QueuedImportJob {
  payload: ImportJobPayload;
  status: ImportJobStatus;
  attempts: number;
  result?: ImportJobResult;
  lastError?: string;
}

export interface ImportQueueDriver {
  enqueue(payload: ImportJobPayload): Promise<QueuedImportJob>;
  getJob(jobId: string): QueuedImportJob | undefined;
  processNext(): Promise<ImportJobResult | null>;
}

/**
 * In-memory BullMQ-compatible queue and worker driver.
 * Preserves BullMQ job lifecycle, deduplication, and retry semantics until
 * `bullmq` and `ioredis` are installed and Redis is provisioned.
 */
export class InMemoryImportQueue implements ImportQueueDriver {
  private readonly jobs = new Map<string, QueuedImportJob>();
  private readonly pendingIds: string[] = [];
  private readonly options: ImportQueueJobOptions;

  constructor(
    private readonly deps: {
      dedupStore: ImportDeduplicationStore;
      ledger: LedgerBridgePort;
      runInTransaction: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
    },
    options: Partial<ImportQueueJobOptions> = {},
  ) {
    this.options = { ...DEFAULT_IMPORT_JOB_OPTIONS, ...options };
  }

  async enqueue(payload: ImportJobPayload): Promise<QueuedImportJob> {
    const existing = this.jobs.get(payload.jobId);
    if (existing) {
      return existing;
    }
    const job: QueuedImportJob = {
      payload,
      status: 'QUEUED',
      attempts: 0,
    };
    this.jobs.set(payload.jobId, job);
    this.pendingIds.push(payload.jobId);
    return job;
  }

  getJob(jobId: string): QueuedImportJob | undefined {
    return this.jobs.get(jobId);
  }

  async processNext(): Promise<ImportJobResult | null> {
    const jobId = this.pendingIds.shift();
    if (!jobId) return null;

    const job = this.jobs.get(jobId);
    if (!job) return null;

    job.status = 'PROCESSING';
    job.attempts += 1;

    try {
      const result = await executeImportJob(job.payload, this.deps, job.attempts);
      job.status = result.status;
      job.result = result;
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      job.lastError = message;

      if (job.attempts < this.options.attempts) {
        job.status = 'QUEUED';
        this.pendingIds.push(jobId);
        return null;
      }

      const failedResult: ImportJobResult = {
        jobId: job.payload.jobId,
        tenantId: job.payload.tenantId,
        fileName: job.payload.fileName,
        fileHash: job.payload.fileHash,
        status: 'FAILED',
        attempts: job.attempts,
        totalRows: 0,
        loadedCount: 0,
        correctedCount: 0,
        leftOutCount: 0,
        rows: [],
        error: message,
      };
      job.status = 'FAILED';
      job.result = failedResult;
      return failedResult;
    }
  }
}
