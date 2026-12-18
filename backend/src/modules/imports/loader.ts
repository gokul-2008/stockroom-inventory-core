import { createHash } from 'node:crypto';
import type { MovementInput, Tx } from '../stock-ledger-bridge/index.js';
import { parseStockWorkbookBuffer } from './parser.js';
import {
  QUANTITY_COLUMNS,
  type ImportValidationReport,
  type ParsedStockRow,
  type QuantityColumn,
} from './types.js';

export type ImportJobStatus =
  | 'QUEUED'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'DUPLICATE_SKIPPED'
  | 'FAILED';

export type RowImportOutcome = 'LOADED' | 'CORRECTED' | 'LEFT_OUT';

export interface RowImportResult {
  rowNumber: number;
  outcome: RowImportOutcome;
  reason: string;
  movementsCreated: number;
  originalModel: string;
  originalBrand: string;
}

export interface ImportJobPayload {
  jobId: string;
  tenantId: string;
  actorId: string;
  fileName: string;
  fileHash: string;
  workbookBuffer: Buffer;
  locationMap: Partial<Record<QuantityColumn, string>>;
  variantResolver: (row: ParsedStockRow) => Promise<string | null> | string | null;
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
  rows: RowImportResult[];
  error?: string;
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
}

export function computeFileHash(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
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

export async function executeImportJob(
  payload: ImportJobPayload,
  deps: {
    dedupStore: ImportDeduplicationStore;
    ledger: LedgerBridgePort;
    runInTransaction: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  },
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
      rows: [],
    };
  }

  const validationReport = parseStockWorkbookBuffer(payload.workbookBuffer);
  const planned = planRowImportActions(validationReport, payload.locationMap);

  const rowResults: RowImportResult[] = [];
  let loadedCount = 0;
  let correctedCount = 0;
  let leftOutCount = 0;

  await deps.runInTransaction(async (tx) => {
    for (const action of planned) {
      if (action.outcome === 'LEFT_OUT') {
        leftOutCount += 1;
        rowResults.push({
          rowNumber: action.row.rowNumber,
          outcome: 'LEFT_OUT',
          reason: action.reason,
          movementsCreated: 0,
          originalModel: action.row.original.model,
          originalBrand: action.row.original.brand,
        });
        continue;
      }

      const variantId = await payload.variantResolver(action.row);
      if (!variantId) {
        leftOutCount += 1;
        rowResults.push({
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
        await deps.ledger.recordMovement(tx, {
          tenantId: payload.tenantId,
          variantId,
          locationId: m.locationId,
          type: 'RECEIPT',
          qty: m.qty,
          reference: `IMPORT:${payload.fileHash.slice(0, 12)}:R${action.row.rowNumber}:${m.column}`,
          actorId: payload.actorId,
          idempotencyKey: `import:${payload.tenantId}:${payload.fileHash}:${action.row.rowNumber}:${m.column}`,
        });
      }

      if (action.outcome === 'CORRECTED') {
        correctedCount += 1;
      } else {
        loadedCount += 1;
      }

      rowResults.push({
        rowNumber: action.row.rowNumber,
        outcome: action.outcome,
        reason: action.reason,
        movementsCreated: action.movements.length,
        originalModel: action.row.original.model,
        originalBrand: action.row.original.brand,
      });
    }
  });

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
    rows: rowResults,
  };
}
