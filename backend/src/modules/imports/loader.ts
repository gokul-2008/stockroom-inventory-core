import { createHash } from 'node:crypto';
import type { MovementType } from '@prisma/client';
import type { MovementInput, Tx } from '../stock-ledger-bridge/index.js';
import { conflict } from '../../utils/errors.js';
import { parseStockWorkbookBuffer } from './parser.js';
import {
  QUANTITY_COLUMNS,
  type ImportValidationReport,
  type ParsedStockRow,
  type QuantityColumn,
} from './types.js';

export const DEFAULT_CHUNK_ROWS = 50;
export const DEFAULT_MAX_MOVEMENTS_PER_CHUNK = 150;
export const DEFAULT_CHUNK_TX_TIMEOUT_MS = 30_000;
export const DEFAULT_CHUNK_TX_MAX_WAIT_MS = 5_000;

export type ImportJobStatus =
  | 'QUEUED'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'DUPLICATE_SKIPPED'
  | 'FAILED';

export type RowImportOutcome = 'LOADED' | 'CORRECTED' | 'LEFT_OUT' | 'UNPROCESSED';

export interface RowImportResult {
  rowNumber: number;
  outcome: RowImportOutcome;
  reason: string;
  /** Cumulative committed StockMovement count for this row (including exact-match movements skipped on retry). */
  movementsCreated: number;
  /** Movements newly inserted by this job run. */
  movementsNewlyCreated?: number;
  /** Exact-match movements skipped idempotently because they were already committed. */
  movementsSkippedExisting?: number;
  originalModel: string;
  originalBrand: string;
}

export interface ChunkTransactionOptions {
  timeout?: number;
  maxWait?: number;
}

export interface ChunkingOptions {
  maxRowsPerChunk?: number;
  maxMovementsPerChunk?: number;
  transactionOptions?: ChunkTransactionOptions;
}

export interface ExistingMovementRecord {
  idempotencyKey: string | null;
  variantId: string;
  locationId: string;
  qty: number;
  type: MovementType;
}

export interface ImportJobPayload {
  jobId: string;
  tenantId: string;
  actorId: string;
  fileName: string;
  fileHash: string;
  workbookBuffer: Buffer;
  locationMap: Partial<Record<QuantityColumn, string>>;
  /** Preloaded variant lookup map keyed by variantLookupKey(brand, model) -> variantId. */
  variantMap?: Map<string, string>;
  /** Optional loader to preload all relevant tenant variants once before chunking. */
  preloadVariants?: (tenantId: string) => Promise<Map<string, string>> | Map<string, string>;
  /** Fallback resolver (cached per distinct brand+model before chunk transactions). */
  variantResolver?: (row: ParsedStockRow) => Promise<string | null> | string | null;
}

export interface ImportJobResult {
  jobId: string;
  tenantId: string;
  fileName: string;
  fileHash: string;
  status: ImportJobStatus;
  attempts: number;
  totalRows: number;
  loadedCount: number;
  correctedCount: number;
  leftOutCount: number;
  unprocessedCount: number;
  movementsCreatedCount?: number;
  movementsSkippedCount?: number;
  rows: RowImportResult[];
  error?: string;
}

export class ImportExecutionError extends Error {
  constructor(
    message: string,
    public readonly partialResult: ImportJobResult,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = 'ImportExecutionError';
  }
}

export interface ImportDeduplicationStore {
  hasCompleted(tenantId: string, fileHash: string): Promise<boolean> | boolean;
  markCompleted(tenantId: string, fileHash: string, jobId: string): Promise<void> | void;
}

export class InMemoryDeduplicationStore implements ImportDeduplicationStore {
  private readonly completed = new Map<string, string>();

  private key(tenantId: string, fileHash: string): string {
    return `${tenantId}:${fileHash}`;
  }

  hasCompleted(tenantId: string, fileHash: string): boolean {
    return this.completed.has(this.key(tenantId, fileHash));
  }

  markCompleted(tenantId: string, fileHash: string, jobId: string): void {
    this.completed.set(this.key(tenantId, fileHash), jobId);
  }
}

export interface LedgerBridgePort {
  recordMovement: (tx: Tx, input: MovementInput) => Promise<unknown>;
  recordMovements?: (tx: Tx, inputs: MovementInput[]) => Promise<unknown>;
}

export interface ChunkCommitContext {
  chunkIndex: number;
  totalChunks: number;
  rows: RowImportResult[];
  newlyCreatedCount: number;
  skippedExistingCount: number;
}

export interface ImportExecutionDeps {
  dedupStore: ImportDeduplicationStore;
  ledger: LedgerBridgePort;
  runInTransaction: <T>(
    fn: (tx: Tx) => Promise<T>,
    options?: ChunkTransactionOptions,
  ) => Promise<T>;
  findExistingMovements?: (
    tx: Tx,
    tenantId: string,
    idempotencyKeys: string[],
  ) => Promise<ExistingMovementRecord[]>;
  beforeChunkInTx?: (tx: Tx, chunkIndex: number) => Promise<void>;
  onChunkCommitted?: (tx: Tx, ctx: ChunkCommitContext) => Promise<void>;
  chunking?: ChunkingOptions;
}

export function computeFileHash(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export function variantLookupKey(brand: string, model: string): string {
  return `${brand.trim().toLowerCase()}|${model.trim().toLowerCase()}`;
}

export interface PlannedRowAction {
  row: ParsedStockRow;
  outcome: RowImportOutcome;
  reason: string;
  movements: Array<{
    column: QuantityColumn;
    locationId: string;
    qty: number;
  }>;
}

export function planRowImportActions(
  report: ImportValidationReport,
  locationMap: Partial<Record<QuantityColumn, string>>,
): PlannedRowAction[] {
  const planned: PlannedRowAction[] = [];

  for (const row of report.rows) {
    if (row.status === 'VALIDATION_ERROR') {
      planned.push({
        row,
        outcome: 'LEFT_OUT',
        reason: row.issues.map((i) => i.explanation).join(' '),
        movements: [],
      });
      continue;
    }

    if (row.status === 'REQUIRES_CLARIFICATION') {
      planned.push({
        row,
        outcome: 'LEFT_OUT',
        reason: `Requires clarification: ${row.issues.map((i) => i.explanation).join(' ')}`,
        movements: [],
      });
      continue;
    }

    // Never guess location mappings or silently drop non-zero quantities for unmapped columns.
    const unmappedCols: QuantityColumn[] = [];
    const movements: Array<{ column: QuantityColumn; locationId: string; qty: number }> = [];

    for (const col of QUANTITY_COLUMNS) {
      const qty = row.normalized.quantities[col];
      if (qty === null || qty === 0) continue;
      const locationId = locationMap[col];
      if (!locationId) {
        unmappedCols.push(col);
      } else {
        movements.push({ column: col, locationId, qty });
      }
    }

    if (unmappedCols.length > 0) {
      planned.push({
        row,
        outcome: 'LEFT_OUT',
        reason: `Unmapped location column(s) with non-zero stock: ${unmappedCols.join(', ')}.`,
        movements: [],
      });
      continue;
    }

    if (row.status === 'REQUIRES_CORRECTION') {
      const hasUnresolvedMrp = row.issues.some(
        (i) => i.code === 'MISSING_MRP' || i.code === 'ZERO_MRP',
      );
      if (hasUnresolvedMrp) {
        planned.push({
          row,
          outcome: 'LEFT_OUT',
          reason: row.issues.map((i) => i.explanation).join(' '),
          movements: [],
        });
        continue;
      }

      planned.push({
        row,
        outcome: 'CORRECTED',
        reason: row.issues.map((i) => i.explanation).join(' '),
        movements,
      });
      continue;
    }

    planned.push({
      row,
      outcome: 'LOADED',
      reason: 'Validated with no issues.',
      movements,
    });
  }

  return planned;
}

export function chunkPlannedActions(
  planned: PlannedRowAction[],
  maxRowsPerChunk = DEFAULT_CHUNK_ROWS,
  maxMovementsPerChunk = DEFAULT_MAX_MOVEMENTS_PER_CHUNK,
): PlannedRowAction[][] {
  const chunks: PlannedRowAction[][] = [];
  let current: PlannedRowAction[] = [];
  let currentMovements = 0;

  for (const action of planned) {
    const actionMovements = action.outcome === 'LEFT_OUT' ? 0 : action.movements.length;
    const exceedsRows = current.length >= maxRowsPerChunk;
    const exceedsMovements =
      current.length > 0 && currentMovements + actionMovements > maxMovementsPerChunk;

    if (exceedsRows || exceedsMovements) {
      chunks.push(current);
      current = [];
      currentMovements = 0;
    }

    current.push(action);
    currentMovements += actionMovements;
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

async function resolveVariantIdsOnce(
  payload: ImportJobPayload,
  planned: PlannedRowAction[],
): Promise<Map<number, string | null>> {
  const resolvedByRow = new Map<number, string | null>();
  const preloadedMap =
    payload.variantMap ??
    (payload.preloadVariants ? await payload.preloadVariants(payload.tenantId) : undefined);

  const fallbackCache = new Map<string, string | null>();

  for (const action of planned) {
    if (action.outcome === 'LEFT_OUT') continue;

    const brand = action.row.normalized.brandCanonical ?? action.row.normalized.brand;
    const key = variantLookupKey(brand, action.row.normalized.model);

    if (preloadedMap) {
      const matched =
        preloadedMap.get(key) ??
        preloadedMap.get(variantLookupKey('', action.row.normalized.model)) ??
        null;
      resolvedByRow.set(action.row.rowNumber, matched);
      continue;
    }

    if (fallbackCache.has(key)) {
      resolvedByRow.set(action.row.rowNumber, fallbackCache.get(key) ?? null);
      continue;
    }

    const variantId = payload.variantResolver ? await payload.variantResolver(action.row) : null;
    fallbackCache.set(key, variantId);
    resolvedByRow.set(action.row.rowNumber, variantId);
  }

  return resolvedByRow;
}

async function defaultFindExistingMovements(
  tx: Tx,
  tenantId: string,
  idempotencyKeys: string[],
): Promise<ExistingMovementRecord[]> {
  if (idempotencyKeys.length === 0 || !tx.stockMovement?.findMany) {
    return [];
  }
  return tx.stockMovement.findMany({
    where: {
      tenantId,
      idempotencyKey: { in: idempotencyKeys },
    },
    select: {
      idempotencyKey: true,
      variantId: true,
      locationId: true,
      qty: true,
      type: true,
    },
  });
}

function buildPartialFailureReport(
  payload: ImportJobPayload,
  attempt: number,
  totalRows: number,
  completedRows: RowImportResult[],
  remainingActions: PlannedRowAction[],
  errorMessage: string,
): ImportJobResult {
  const rows: RowImportResult[] = [...completedRows];
  let loadedCount = 0;
  let correctedCount = 0;
  let leftOutCount = 0;
  let unprocessedCount = 0;

  for (const r of completedRows) {
    if (r.outcome === 'LOADED') loadedCount += 1;
    else if (r.outcome === 'CORRECTED') correctedCount += 1;
    else if (r.outcome === 'LEFT_OUT') leftOutCount += 1;
    else unprocessedCount += 1;
  }

  for (const action of remainingActions) {
    unprocessedCount += 1;
    rows.push({
      rowNumber: action.row.rowNumber,
      outcome: 'UNPROCESSED',
      reason: `Import failed before processing this row: ${errorMessage}`,
      movementsCreated: 0,
      originalModel: action.row.original.model,
      originalBrand: action.row.original.brand,
    });
  }

  return {
    jobId: payload.jobId,
    tenantId: payload.tenantId,
    fileName: payload.fileName,
    fileHash: payload.fileHash,
    status: 'FAILED',
    attempts: attempt,
    totalRows,
    loadedCount,
    correctedCount,
    leftOutCount,
    unprocessedCount,
    rows,
    error: errorMessage,
  };
}

export async function executeImportJob(
  payload: ImportJobPayload,
  deps: ImportExecutionDeps,
  attempt = 1,
): Promise<ImportJobResult> {
  const alreadyImported = await deps.dedupStore.hasCompleted(payload.tenantId, payload.fileHash);
  if (alreadyImported) {
    return {
      jobId: payload.jobId,
      tenantId: payload.tenantId,
      fileName: payload.fileName,
      fileHash: payload.fileHash,
      status: 'DUPLICATE_SKIPPED',
      attempts: attempt,
      totalRows: 0,
      loadedCount: 0,
      correctedCount: 0,
      leftOutCount: 0,
      unprocessedCount: 0,
      rows: [],
    };
  }

  const validationReport = parseStockWorkbookBuffer(payload.workbookBuffer);
  const planned = planRowImportActions(validationReport, payload.locationMap);
  const resolvedVariants = await resolveVariantIdsOnce(payload, planned);

  const maxRowsPerChunk = deps.chunking?.maxRowsPerChunk ?? DEFAULT_CHUNK_ROWS;
  const maxMovementsPerChunk =
    deps.chunking?.maxMovementsPerChunk ?? DEFAULT_MAX_MOVEMENTS_PER_CHUNK;
  const txOptions: ChunkTransactionOptions = {
    timeout: deps.chunking?.transactionOptions?.timeout ?? DEFAULT_CHUNK_TX_TIMEOUT_MS,
    maxWait: deps.chunking?.transactionOptions?.maxWait ?? DEFAULT_CHUNK_TX_MAX_WAIT_MS,
  };

  const chunks = chunkPlannedActions(planned, maxRowsPerChunk, maxMovementsPerChunk);
  const findExisting = deps.findExistingMovements ?? defaultFindExistingMovements;

  const rowResults: RowImportResult[] = [];
  let loadedCount = 0;
  let correctedCount = 0;
  let leftOutCount = 0;
  let movementsCreatedCount = 0;
  let movementsSkippedCount = 0;

  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex += 1) {
    const chunk = chunks[chunkIndex];

    try {
      const chunkResults = await deps.runInTransaction(async (tx) => {
        if (deps.beforeChunkInTx) {
          await deps.beforeChunkInTx(tx, chunkIndex);
        }

        const candidateInputs: Array<{ rowNumber: number; input: MovementInput }> = [];
        const localRows: RowImportResult[] = [];

        for (const action of chunk) {
          if (action.outcome === 'LEFT_OUT') {
            localRows.push({
              rowNumber: action.row.rowNumber,
              outcome: 'LEFT_OUT',
              reason: action.reason,
              movementsCreated: 0,
              originalModel: action.row.original.model,
              originalBrand: action.row.original.brand,
            });
            continue;
          }

          const variantId = resolvedVariants.get(action.row.rowNumber) ?? null;
          if (!variantId) {
            localRows.push({
              rowNumber: action.row.rowNumber,
              outcome: 'LEFT_OUT',
              reason: 'Matching product variant not found in tenant catalog.',
              movementsCreated: 0,
              originalModel: action.row.original.model,
              originalBrand: action.row.original.brand,
            });
            continue;
          }

          for (const m of action.movements) {
            candidateInputs.push({
              rowNumber: action.row.rowNumber,
              input: {
                tenantId: payload.tenantId,
                variantId,
                locationId: m.locationId,
                type: 'RECEIPT',
                qty: m.qty,
                reference: `IMPORT:${payload.fileHash.slice(0, 12)}:R${action.row.rowNumber}:${m.column}`,
                actorId: payload.actorId,
                idempotencyKey: `import:${payload.tenantId}:${payload.fileHash}:${action.row.rowNumber}:${m.column}`,
              },
            });
          }

          localRows.push({
            rowNumber: action.row.rowNumber,
            outcome: action.outcome,
            reason: action.reason,
            movementsCreated: action.movements.length,
            originalModel: action.row.original.model,
            originalBrand: action.row.original.brand,
          });
        }

        const keys = candidateInputs
          .map((c) => c.input.idempotencyKey)
          .filter((k): k is string => Boolean(k));

        const existingRecords =
          keys.length > 0 ? await findExisting(tx, payload.tenantId, keys) : [];
        const existingByKey = new Map<string, ExistingMovementRecord>();
        for (const rec of existingRecords) {
          if (rec.idempotencyKey) {
            existingByKey.set(rec.idempotencyKey, rec);
          }
        }

        const movementsToInsert: MovementInput[] = [];
        const skippedByRow = new Map<number, number>();

        for (const { rowNumber, input } of candidateInputs) {
          const existing = input.idempotencyKey
            ? existingByKey.get(input.idempotencyKey)
            : undefined;
          if (existing) {
            if (
              existing.variantId !== input.variantId ||
              existing.locationId !== input.locationId ||
              existing.qty !== input.qty ||
              existing.type !== input.type
            ) {
              throw conflict(
                `Idempotency key conflict for ${input.idempotencyKey}: existing movement does not match expected data`,
              );
            }
            skippedByRow.set(rowNumber, (skippedByRow.get(rowNumber) ?? 0) + 1);
            continue;
          }
          movementsToInsert.push(input);
        }

        if (movementsToInsert.length > 0) {
          if (deps.ledger.recordMovements) {
            await deps.ledger.recordMovements(tx, movementsToInsert);
          } else {
            // Deterministic variant lock ordering when only single recordMovement is supplied
            const sorted = [...movementsToInsert].sort((a, b) =>
              a.variantId.localeCompare(b.variantId),
            );
            for (const input of sorted) {
              await deps.ledger.recordMovement(tx, input);
            }
          }
        }

        const finalChunkRows = localRows.map((row) => {
          const skipped = skippedByRow.get(row.rowNumber) ?? 0;
          const newlyCreated = Math.max(0, row.movementsCreated - skipped);
          // movementsCreated reflects cumulative committed movements for each row
          // (including exact-match movements already committed and skipped on retry).
          return {
            ...row,
            movementsNewlyCreated: newlyCreated,
            movementsSkippedExisting: skipped,
          };
        });

        const newlyCreatedCount = movementsToInsert.length;
        const skippedExistingCount = candidateInputs.length - movementsToInsert.length;

        if (deps.onChunkCommitted) {
          await deps.onChunkCommitted(tx, {
            chunkIndex,
            totalChunks: chunks.length,
            rows: finalChunkRows,
            newlyCreatedCount,
            skippedExistingCount,
          });
        }

        return {
          rows: finalChunkRows,
          newlyCreatedCount,
          skippedExistingCount,
        };
      }, txOptions);

      for (const r of chunkResults.rows) {
        if (r.outcome === 'LOADED') loadedCount += 1;
        else if (r.outcome === 'CORRECTED') correctedCount += 1;
        else leftOutCount += 1;
        rowResults.push(r);
      }
      movementsCreatedCount += chunkResults.newlyCreatedCount;
      movementsSkippedCount += chunkResults.skippedExistingCount;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const remainingActions = chunks.slice(chunkIndex).flat();
      const partialResult = buildPartialFailureReport(
        payload,
        attempt,
        validationReport.totalRows,
        rowResults,
        remainingActions,
        message,
      );
      throw new ImportExecutionError(message, partialResult, err);
    }
  }

  await deps.dedupStore.markCompleted(payload.tenantId, payload.fileHash, payload.jobId);

  return {
    jobId: payload.jobId,
    tenantId: payload.tenantId,
    fileName: payload.fileName,
    fileHash: payload.fileHash,
    status: 'COMPLETED',
    attempts: attempt,
    totalRows: validationReport.totalRows,
    loadedCount,
    correctedCount,
    leftOutCount,
    unprocessedCount: 0,
    movementsCreatedCount,
    movementsSkippedCount,
    rows: rowResults,
  };
}
