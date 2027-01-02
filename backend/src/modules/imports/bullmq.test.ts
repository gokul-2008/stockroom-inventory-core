import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { prisma } from '../../config/prisma.js';
import type { Tx } from '../stock-ledger-bridge/index.js';
import { bullmqJobId, BullMQImportDispatcher, processPersistedImportJob } from './bullmqQueue.js';
import {
  executeImportJob,
  ImportExecutionError,
  InMemoryDeduplicationStore,
  variantLookupKey,
  type RowImportResult,
} from './loader.js';
import {
  PrismaImportRepository,
  reconcileReportRows,
  StaleLeaseError,
  summarizeCounts,
} from './repository.js';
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

function buildValidWorkbookBuffer(): Buffer {
  const rows = [
    [...STOCK_COLUMNS],
    ['Volta Cable', 'Volta', 'Accessory', '499', '5', '0', '0', '0', '0', '0', '0', '0', '0', '', '', ''],
  ];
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
  const rowXmls = rows.map((row, rIdx) => {
    const rNum = rIdx + 1;
    const cellsXml = row
      .map((val, cIdx) => (val === '' ? '' : `<c r="${colLetter(cIdx)}${rNum}" t="s"><v>${getSharedIdx(val)}</v></c>`))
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
        `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${sharedStrings.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`,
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

describe('BullMQ dispatcher, outbox & lease helpers', () => {
  it('builds deterministic job IDs with dispatchGeneration', () => {
    expect(bullmqJobId('job_123', 1)).toBe('job_123-1');
    expect(bullmqJobId('job_123', 2)).toBe('job_123-2');
  });

  it('keeps job QUEUED and records dispatch error when Redis is unavailable', async () => {
    const markDispatched = vi.fn();
    const recordDispatchError = vi.fn();
    const fakeRepo = {
      markDispatched,
      recordDispatchError,
    };
    const fakeRedis = { quit: vi.fn() };
    const dispatcher = new BullMQImportDispatcher(fakeRepo as never, fakeRedis as never);
    // Simulate Redis outage on queue.add
    (dispatcher as unknown as { queue: { add: () => Promise<void> } }).queue = {
      add: vi.fn().mockRejectedValue(new Error('ECONNREFUSED 127.0.0.1:6379')),
    };

    const ok = await dispatcher.enqueueJob({
      importJobId: 'imp-1',
      tenantId: 'ten-1',
      fileHash: 'a'.repeat(64),
      dispatchGeneration: 1,
    });

    expect(ok).toBe(false);
    expect(markDispatched).not.toHaveBeenCalled();
    expect(recordDispatchError).toHaveBeenCalledWith('imp-1', 1, 'ECONNREFUSED 127.0.0.1:6379');
  });

  it('reconciles chunk reportRows and summarizes counts without double counting on retry', () => {
    const chunk1: RowImportResult[] = [
      {
        rowNumber: 2,
        outcome: 'LOADED',
        reason: 'ok',
        movementsCreated: 2,
        originalModel: 'M1',
        originalBrand: 'B1',
      },
      {
        rowNumber: 3,
        outcome: 'LEFT_OUT',
        reason: 'bad',
        movementsCreated: 0,
        originalModel: 'M2',
        originalBrand: 'B2',
      },
    ];
    const chunk2: RowImportResult[] = [
      {
        rowNumber: 2,
        outcome: 'LOADED',
        reason: 'ok',
        movementsCreated: 2,
        originalModel: 'M1',
        originalBrand: 'B1',
      },
      {
        rowNumber: 4,
        outcome: 'CORRECTED',
        reason: 'norm',
        movementsCreated: 1,
        originalModel: 'M3',
        originalBrand: 'B3',
      },
    ];

    const merged = reconcileReportRows(chunk1 as never, chunk2);
    expect(merged.map((r) => r.rowNumber)).toEqual([2, 3, 4]);
    expect(summarizeCounts(merged)).toEqual({
      loadedCount: 1,
      correctedCount: 1,
      leftOutCount: 1,
      unprocessedCount: 0,
    });
  });

  it('exposes StaleLeaseError for stale-worker fencing', () => {
    const err = new StaleLeaseError('imp-1', 'tok-1');
    expect(err.name).toBe('StaleLeaseError');
    expect(err.message).toContain('imp-1');
  });

  it('requeues on intermediate transient failure, completes on retry, and marks FAILED on final attempt', async () => {
    const workbookData = Uint8Array.from(buildValidWorkbookBuffer());
    const requeueForRetry = vi.fn().mockResolvedValue(undefined);
    const failJob = vi.fn().mockResolvedValue(undefined);
    const completeJob = vi.fn().mockResolvedValue(undefined);

    // Attempt 1 (attemptsMade: 0 < 2): transient DB error -> requeueForRetry, NOT failJob
    const variantSpy = vi.spyOn(prisma.variant, 'findMany').mockResolvedValue([]);
    const txSpy = vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(new Error('DB connection lost'));
    const claimJob = vi.fn().mockResolvedValue({
      job: {
        id: 'imp-retry',
        tenantId: 'ten-1',
        uploadedById: 'usr-1',
        originalFilename: 'stock.xlsx',
        fileHash: 'a'.repeat(64),
        workbookData,
        locationMap: {},
        attempts: 1,
      },
      leaseToken: 'lease-1',
    });

    await expect(
      processPersistedImportJob(
        { importJobId: 'imp-retry', tenantId: 'ten-1', fileHash: 'a'.repeat(64), dispatchGeneration: 1 },
        {
          repo: { claimJob, requeueForRetry, failJob, completeJob } as never,
          attemptsMade: 0,
          maxAttempts: 3,
        },
      ),
    ).rejects.toThrow('DB connection lost');

    expect(requeueForRetry).toHaveBeenCalledTimes(1);
    expect(failJob).not.toHaveBeenCalled();

    // Attempt 2 (attemptsMade: 1): succeeds and calls completeJob
    txSpy.mockImplementationOnce(async (fn: unknown) =>
      (fn as (tx: Tx) => Promise<unknown>)({} as Tx),
    );
    const assertAndExtendLeaseInTx = vi.fn().mockResolvedValue({});
    const persistChunkProgressInTx = vi.fn().mockResolvedValue(undefined);

    await processPersistedImportJob(
      { importJobId: 'imp-retry', tenantId: 'ten-1', fileHash: 'a'.repeat(64), dispatchGeneration: 1 },
      {
        repo: {
          claimJob,
          requeueForRetry,
          failJob,
          completeJob,
          assertAndExtendLeaseInTx,
          persistChunkProgressInTx,
        } as never,
        attemptsMade: 1,
        maxAttempts: 3,
      },
    );
    expect(completeJob).toHaveBeenCalledTimes(1);

    // Attempt 3 (attemptsMade: 2, final attempt): marks FAILED, does not requeue
    txSpy.mockRejectedValueOnce(new Error('Final failure'));
    await expect(
      processPersistedImportJob(
        { importJobId: 'imp-retry', tenantId: 'ten-1', fileHash: 'a'.repeat(64), dispatchGeneration: 1 },
        {
          repo: { claimJob, requeueForRetry, failJob, completeJob } as never,
          attemptsMade: 2,
          maxAttempts: 3,
        },
      ),
    ).rejects.toThrow('Final failure');

    expect(requeueForRetry).toHaveBeenCalledTimes(1);
    expect(failJob).toHaveBeenCalledTimes(1);

    // StaleLeaseError exits cleanly without calling requeueForRetry or failJob
    txSpy.mockRejectedValueOnce(new StaleLeaseError('imp-retry', 'lease-1'));
    await processPersistedImportJob(
      { importJobId: 'imp-retry', tenantId: 'ten-1', fileHash: 'a'.repeat(64), dispatchGeneration: 1 },
      {
        repo: { claimJob, requeueForRetry, failJob, completeJob } as never,
        attemptsMade: 0,
        maxAttempts: 3,
      },
    );
    expect(requeueForRetry).toHaveBeenCalledTimes(1);
    expect(failJob).toHaveBeenCalledTimes(1);
    txSpy.mockRestore();
    variantSpy.mockRestore();
  });

  it('preserves 2,148 totalRows and reconciles unprocessedCount across chunks in persistChunkProgressInTx', async () => {
    const repo = new PrismaImportRepository();
    const updateCalls: Array<Record<string, unknown>> = [];
    const fakeRows = (start: number, count: number): RowImportResult[] =>
      Array.from({ length: count }, (_, i) => ({
        rowNumber: start + i,
        outcome: 'LOADED',
        reason: 'ok',
        movementsCreated: 1,
        originalModel: `M-${start + i}`,
        originalBrand: 'Volta',
      }));

    const chunk1 = fakeRows(2, 50);
    const chunk2 = fakeRows(52, 50);

    let storedReport: RowImportResult[] | null = null;
    const assertSpy = vi
      .spyOn(repo, 'assertAndExtendLeaseInTx')
      .mockImplementation(async () => ({ totalRows: 2148, reportRows: storedReport }) as never);

    const fakeTx = {
      importJob: {
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          updateCalls.push(data);
          storedReport = data.reportRows as RowImportResult[];
          return {};
        }),
      },
    } as unknown as Tx;

    // After first 50 rows
    await repo.persistChunkProgressInTx(fakeTx, {
      tenantId: 'ten-1',
      jobId: 'imp-2148',
      leaseToken: 'tok-1',
      chunkRows: chunk1,
      newlyCreatedCount: 50,
      skippedExistingCount: 0,
    });

    expect(updateCalls[0].totalRows).toBe(2148);
    expect(updateCalls[0].loadedCount).toBe(50);
    expect(updateCalls[0].unprocessedCount).toBe(2098);

    // After second chunk (100 rows total)
    await repo.persistChunkProgressInTx(fakeTx, {
      tenantId: 'ten-1',
      jobId: 'imp-2148',
      leaseToken: 'tok-1',
      chunkRows: chunk2,
      newlyCreatedCount: 50,
      skippedExistingCount: 0,
    });

    expect(updateCalls[1].totalRows).toBe(2148);
    expect(updateCalls[1].loadedCount).toBe(100);
    expect(updateCalls[1].unprocessedCount).toBe(2048);
    assertSpy.mockRestore();
  });

  it('enforces ImportJob lease check BEFORE movement checks and Variant locks in chunk tx', async () => {
    const order: string[] = [];
    const buf = buildValidWorkbookBuffer();
    const recordMovements = vi.fn(async () => {
      order.push('recordMovements');
      return [];
    });
    const findExistingMovements = vi.fn(async () => {
      order.push('findExistingMovements');
      return [];
    });

    await executeImportJob(
      {
        jobId: 'imp-order',
        tenantId: 'ten-1',
        actorId: 'usr-1',
        fileName: 'stock.xlsx',
        fileHash: 'b'.repeat(64),
        workbookBuffer: buf,
        locationMap: { Q_HZ: 'loc-hz' },
        variantMap: new Map([[variantLookupKey('Volta', 'Volta Cable'), 'var-1']]),
      },
      {
        dedupStore: new InMemoryDeduplicationStore(),
        ledger: { recordMovement: vi.fn(), recordMovements },
        runInTransaction: async (fn) => fn({} as Tx),
        beforeChunkInTx: async () => {
          order.push('beforeChunkInTx:leaseCheck');
        },
        findExistingMovements,
      },
    );

    expect(order).toEqual(['beforeChunkInTx:leaseCheck', 'findExistingMovements', 'recordMovements']);

    // Expired/replaced lease token aborts before any movement write
    const recordOnStale = vi.fn();
    await expect(
      executeImportJob(
        {
          jobId: 'imp-stale',
          tenantId: 'ten-1',
          actorId: 'usr-1',
          fileName: 'stock.xlsx',
          fileHash: 'c'.repeat(64),
          workbookBuffer: buf,
          locationMap: { Q_HZ: 'loc-hz' },
          variantMap: new Map([[variantLookupKey('Volta', 'Volta Cable'), 'var-1']]),
        },
        {
          dedupStore: new InMemoryDeduplicationStore(),
          ledger: { recordMovement: vi.fn(), recordMovements: recordOnStale },
          runInTransaction: async (fn) => fn({} as Tx),
          beforeChunkInTx: async () => {
            throw new StaleLeaseError('imp-stale', 'expired-token');
          },
        },
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ImportExecutionError && err.cause instanceof StaleLeaseError,
    );
    expect(recordOnStale).not.toHaveBeenCalled();
  });

  it('does not overwrite ambiguous product names when preloading multi-variant products', async () => {
    const findSpy = vi.spyOn(prisma.variant, 'findMany').mockResolvedValueOnce([
      { id: 'v-128', sku: 'Z10-128', barcode: 'B1', product: { name: 'Zenmark Z10' } },
      { id: 'v-256', sku: 'Z10-256', barcode: 'B2', product: { name: 'Zenmark Z10' } },
      { id: 'v-cable', sku: 'CAB-1', barcode: 'B3', product: { name: 'Volta Cable' } },
    ] as never);

    const { preloadTenantVariantMap } = await import('./repository.js');
    const map = await preloadTenantVariantMap('ten-1');

    expect(map.get(variantLookupKey('', 'Z10-128'))).toBe('v-128');
    expect(map.get(variantLookupKey('', 'Z10-256'))).toBe('v-256');
    expect(map.get(variantLookupKey('', 'Volta Cable'))).toBe('v-cable');
    // Ambiguous multi-variant product name is NOT mapped
    expect(map.has(variantLookupKey('', 'Zenmark Z10'))).toBe(false);
    findSpy.mockRestore();
  });
});
