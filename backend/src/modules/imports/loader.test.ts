import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import type { MovementInput, Tx } from '../stock-ledger-bridge/index.js';
import { HttpError } from '../../utils/errors.js';
import {
  InMemoryDeduplicationStore,
  computeFileHash,
  executeImportJob,
  variantLookupKey,
  type ExistingMovementRecord,
  type ImportJobPayload,
  type LedgerBridgePort,
} from './loader.js';
import { InMemoryImportQueue } from './queue.js';
import { getRedisConnectionConfig } from './redisConfig.js';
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

function buildXlsxBuffer(rows: string[][]): Buffer {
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
      .map((val, cIdx) => {
        if (val === '') return '';
        return `<c r="${colLetter(cIdx)}${rNum}" t="s"><v>${getSharedIdx(val)}</v></c>`;
      })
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

function makeSampleWorkbook(): Buffer {
  return buildXlsxBuffer([
    [...STOCK_COLUMNS],
    // Row 2: Valid accessory across 2 mapped locations (Q_HZ, Q_CS)
    ['Volta Cable', 'Volta', 'Accessory', '499', '5', '0', '0', '0', '0', '0', '0', '0', '10', '', '', ''],
    // Row 3: Brand/category normalized -> CORRECTED
    ['Zenmark Charger', 'ZENMAR', 'ACCESSORIES', '999', '2', '0', '0', '0', '0', '0', '0', '0', '0', '', '', ''],
    // Row 4: Negative quantity -> LEFT_OUT (never converted to 0)
    ['Pixo Case', 'Pixo', 'Accessory', '299', '-1', '0', '0', '0', '0', '0', '0', '0', '0', '', '', ''],
    // Row 5: Missing serials on Mobile -> LEFT_OUT
    ['Zenmark Z10', 'Zenmark', 'Mobile', '15999', '1', '0', '0', '0', '0', '0', '0', '0', '0', '', '', ''],
    // Row 6: Unmapped location Q_AM -> LEFT_OUT (never guessed)
    ['Volta Adapter', 'Volta', 'Accessory', '799', '0', '4', '0', '0', '0', '0', '0', '0', '0', '', '', ''],
  ]);
}

function makeMultiRowWorkbook(rowCount: number): Buffer {
  const rows: string[][] = [[...STOCK_COLUMNS]];
  for (let i = 0; i < rowCount; i += 1) {
    rows.push([
      `Accessory Model ${i + 1}`,
      'Volta',
      'Accessory',
      '499',
      '2',
      '0',
      '0',
      '0',
      '0',
      '0',
      '0',
      '0',
      '1',
      '',
      '',
      '',
    ]);
  }
  return buildXlsxBuffer(rows);
}

function makePayload(workbookBuffer: Buffer, overrides: Partial<ImportJobPayload> = {}): ImportJobPayload {
  return {
    jobId: overrides.jobId ?? 'job-1',
    tenantId: overrides.tenantId ?? 'tenant-1',
    actorId: overrides.actorId ?? 'user-1',
    fileName: overrides.fileName ?? 'ZD_STOCK_EXPORT_19NOV.xlsx',
    fileHash: overrides.fileHash ?? computeFileHash(workbookBuffer),
    workbookBuffer,
    locationMap: overrides.locationMap ?? { Q_HZ: 'loc-hz', Q_CS: 'loc-cs' },
    variantMap: overrides.variantMap,
    preloadVariants: overrides.preloadVariants,
    variantResolver: overrides.variantResolver ?? (() => 'var-1'),
  };
}

describe('imports redis config, queue, worker and deduplication', () => {
  it('parses REDIS_URL and host/port settings safely', () => {
    const fromUrl = getRedisConnectionConfig({ REDIS_URL: 'rediss://:secret@redis.example.com:6380' });
    expect(fromUrl.host).toBe('redis.example.com');
    expect(fromUrl.port).toBe(6380);
    expect(fromUrl.password).toBe('secret');
    expect(fromUrl.tls).toBe(true);
    expect(fromUrl.maxRetriesPerRequest).toBeNull();

    const defaults = getRedisConnectionConfig({});
    expect(defaults.host).toBe('127.0.0.1');
    expect(defaults.port).toBe(6379);

    expect(() => getRedisConnectionConfig({ REDIS_PORT: 'not-a-port' })).toThrow('Invalid REDIS_PORT');
  });

  it('computes deterministic SHA-256 file hashes', () => {
    const buf = makeSampleWorkbook();
    expect(computeFileHash(buf)).toBe(computeFileHash(Buffer.from(buf)));
    expect(computeFileHash(buf)).not.toBe(computeFileHash(Buffer.from('different')));
  });

  it('processes queued workbook and emits loaded, corrected and left-out row results via ledger bridge', async () => {
    const buf = makeSampleWorkbook();
    const recordMovement = vi.fn().mockResolvedValue({ id: 'mov-1' });
    const ledger: LedgerBridgePort = { recordMovement };
    const dedupStore = new InMemoryDeduplicationStore();
    const fakeTx = {} as Tx;
    const queue = new InMemoryImportQueue({
      dedupStore,
      ledger,
      runInTransaction: async (fn) => fn(fakeTx),
    });

    const payload = makePayload(buf);
    const queued = await queue.enqueue(payload);
    expect(queued.status).toBe('QUEUED');

    const result = await queue.processNext();
    expect(result).not.toBeNull();
    expect(result!.status).toBe('COMPLETED');
    expect(result!.totalRows).toBe(5);
    expect(result!.loadedCount).toBe(1);
    expect(result!.correctedCount).toBe(1);
    expect(result!.leftOutCount).toBe(3);

    // Row 2 creates 2 movements (Q_HZ=5, Q_CS=10), Row 3 creates 1 movement (Q_HZ=2)
    expect(recordMovement).toHaveBeenCalledTimes(3);
    expect(recordMovement).toHaveBeenNthCalledWith(
      1,
      fakeTx,
      expect.objectContaining({
        tenantId: 'tenant-1',
        locationId: 'loc-hz',
        type: 'RECEIPT',
        qty: 5,
      }),
    );
    expect(recordMovement).toHaveBeenNthCalledWith(
      2,
      fakeTx,
      expect.objectContaining({
        locationId: 'loc-cs',
        qty: 10,
      }),
    );

    expect(result!.rows.find((r) => r.rowNumber === 4)?.outcome).toBe('LEFT_OUT');
    expect(result!.rows.find((r) => r.rowNumber === 5)?.outcome).toBe('LEFT_OUT');
    expect(result!.rows.find((r) => r.rowNumber === 6)?.reason).toContain('Q_AM');
  });

  it('processes imports larger than one chunk with explicit transaction options and preloaded variants', async () => {
    const buf = makeMultiRowWorkbook(120);
    const variantMap = new Map<string, string>();
    for (let i = 0; i < 120; i += 1) {
      variantMap.set(variantLookupKey('Volta', `Accessory Model ${i + 1}`), `var-${i + 1}`);
    }
    const preloadVariants = vi.fn().mockResolvedValue(variantMap);
    const recordMovements = vi.fn().mockResolvedValue([]);
    const txOptionsCalls: Array<unknown> = [];
    const runInTransaction = async <T>(
      fn: (tx: Tx) => Promise<T>,
      options?: { timeout?: number; maxWait?: number },
    ): Promise<T> => {
      txOptionsCalls.push(options);
      return fn({} as Tx);
    };

    const result = await executeImportJob(
      makePayload(buf, { preloadVariants, variantResolver: undefined }),
      {
        dedupStore: new InMemoryDeduplicationStore(),
        ledger: { recordMovement: vi.fn(), recordMovements },
        runInTransaction,
        chunking: { maxRowsPerChunk: 50, maxMovementsPerChunk: 150 },
      },
    );

    // 120 rows -> 3 chunks (50, 50, 20), each with explicit timeout & maxWait
    expect(preloadVariants).toHaveBeenCalledTimes(1);
    expect(txOptionsCalls).toHaveLength(3);
    expect(txOptionsCalls[0]).toEqual({
      timeout: 30_000,
      maxWait: 5_000,
    });
    expect(recordMovements).toHaveBeenCalledTimes(3);
    expect(result.totalRows).toBe(120);
    expect(result.loadedCount).toBe(120);
    expect(result.rows.map((r) => r.rowNumber)).toEqual(
      Array.from({ length: 120 }, (_, i) => i + 2),
    );
  });

  it('skips existing exact-match idempotency keys without duplicate stock changes', async () => {
    const buf = makeSampleWorkbook();
    const fileHash = computeFileHash(buf);
    const existingKey = `import:tenant-1:${fileHash}:2:Q_HZ`;
    const recordMovements = vi.fn().mockResolvedValue([]);

    const result = await executeImportJob(makePayload(buf, { fileHash }), {
      dedupStore: new InMemoryDeduplicationStore(),
      ledger: { recordMovement: vi.fn(), recordMovements },
      runInTransaction: async (fn) => fn({} as Tx),
      findExistingMovements: async () => [
        {
          idempotencyKey: existingKey,
          variantId: 'var-1',
          locationId: 'loc-hz',
          qty: 5,
          type: 'RECEIPT',
        },
      ],
    });

    expect(result.status).toBe('COMPLETED');
    expect(result.totalRows).toBe(5);
    expect(result.unprocessedCount).toBe(0);
    expect(recordMovements).toHaveBeenCalledTimes(1);
    const insertedInputs = recordMovements.mock.calls[0][1] as MovementInput[];
    expect(insertedInputs).toHaveLength(2);
    expect(insertedInputs.map((m) => m.idempotencyKey)).not.toContain(existingKey);
    // Row 2 has 2 cumulative committed movements (1 skipped exact match + 1 newly inserted)
    expect(result.rows.find((r) => r.rowNumber === 2)?.movementsCreated).toBe(2);
  });

  it('fails safely when an existing idempotency key has conflicting movement data', async () => {
    const buf = makeSampleWorkbook();
    const fileHash = computeFileHash(buf);
    const existingKey = `import:tenant-1:${fileHash}:2:Q_HZ`;

    await expect(
      executeImportJob(makePayload(buf, { fileHash }), {
        dedupStore: new InMemoryDeduplicationStore(),
        ledger: { recordMovement: vi.fn(), recordMovements: vi.fn() },
        runInTransaction: async (fn) => fn({} as Tx),
        findExistingMovements: async () => [
          {
            idempotencyKey: existingKey,
            variantId: 'var-1',
            locationId: 'loc-hz',
            qty: 999, // conflicts with qty 5
            type: 'RECEIPT',
          },
        ],
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof Error && err.message.includes('Idempotency key conflict'));
  });

  it('recovers after a mid-import chunk failure without duplicating committed movements and preserves all rows', async () => {
    const buf = makeMultiRowWorkbook(75);
    const committed = new Map<string, ExistingMovementRecord>();
    let chunkCall = 0;

    const recordMovements = vi.fn(async (_tx: Tx, inputs: MovementInput[]) => {
      chunkCall += 1;
      // Fail on chunk 2 during first attempt
      if (chunkCall === 2) {
        throw new Error('Transient connection drop on chunk 2');
      }
      for (const m of inputs) {
        if (m.idempotencyKey) {
          committed.set(m.idempotencyKey, {
            idempotencyKey: m.idempotencyKey,
            variantId: m.variantId,
            locationId: m.locationId,
            qty: m.qty,
            type: m.type,
          });
        }
      }
      return [];
    });

    const queue = new InMemoryImportQueue(
      {
        dedupStore: new InMemoryDeduplicationStore(),
        ledger: { recordMovement: vi.fn(), recordMovements },
        runInTransaction: async (fn) => fn({} as Tx),
        findExistingMovements: async (_tx, _tenantId, keys) =>
          keys
            .map((k) => committed.get(k))
            .filter((r): r is ExistingMovementRecord => Boolean(r)),
        chunking: { maxRowsPerChunk: 50, maxMovementsPerChunk: 150 },
      },
      { attempts: 2 },
    );

    await queue.enqueue(makePayload(buf, { jobId: 'resume-job' }));

    // Attempt 1: chunk 1 (50 rows -> 100 movements) commits, chunk 2 fails -> re-queued with partial report
    expect(await queue.processNext()).toBeNull();
    const afterAttempt1 = queue.getJob('resume-job');
    expect(afterAttempt1?.status).toBe('QUEUED');
    expect(afterAttempt1?.result?.totalRows).toBe(75);
    expect(afterAttempt1?.result?.loadedCount).toBe(50);
    expect(afterAttempt1?.result?.leftOutCount).toBe(0);
    expect(afterAttempt1?.result?.unprocessedCount).toBe(25);
    expect(
      afterAttempt1!.result!.loadedCount +
        afterAttempt1!.result!.correctedCount +
        afterAttempt1!.result!.leftOutCount +
        afterAttempt1!.result!.unprocessedCount,
    ).toBe(afterAttempt1!.result!.totalRows);
    expect(afterAttempt1?.result?.rows.filter((r) => r.outcome === 'UNPROCESSED')).toHaveLength(25);
    expect(afterAttempt1?.result?.rows).toHaveLength(75);
    expect(committed.size).toBe(100);

    // Attempt 2: chunk 1 skipped via idempotency check, chunk 2 (25 rows -> 50 movements) commits
    const finalResult = await queue.processNext();
    expect(finalResult?.status).toBe('COMPLETED');
    expect(finalResult?.totalRows).toBe(75);
    expect(finalResult?.loadedCount).toBe(75);
    expect(finalResult?.unprocessedCount).toBe(0);
    expect(
      finalResult!.loadedCount +
        finalResult!.correctedCount +
        finalResult!.leftOutCount +
        finalResult!.unprocessedCount,
    ).toBe(finalResult!.totalRows);
    expect(finalResult?.rows.every((r) => r.movementsCreated === 2)).toBe(true);
    expect(finalResult?.rows).toHaveLength(75);
    expect(new Set(finalResult?.rows.map((r) => r.rowNumber)).size).toBe(75);
    expect(committed.size).toBe(150);
  });

  it('preserves full row report with UNPROCESSED (not LEFT_OUT) when retries are exhausted on chunk failure', async () => {
    const buf = makeSampleWorkbook();
    const failingQueue = new InMemoryImportQueue(
      {
        dedupStore: new InMemoryDeduplicationStore(),
        ledger: {
          recordMovement: vi.fn().mockRejectedValue(new HttpError(500, 'DB_ERR', 'Permanent error')),
        },
        runInTransaction: async (fn) => fn({} as Tx),
      },
      { attempts: 2 },
    );

    await failingQueue.enqueue(makePayload(buf, { jobId: 'fail-job' }));
    expect(await failingQueue.processNext()).toBeNull();
    const failed = await failingQueue.processNext();
    expect(failed?.status).toBe('FAILED');
    expect(failed?.attempts).toBe(2);
    expect(failed?.totalRows).toBe(5);
    expect(failed?.loadedCount).toBe(0);
    expect(failed?.correctedCount).toBe(0);
    expect(failed?.leftOutCount).toBe(0);
    expect(failed?.unprocessedCount).toBe(5);
    expect(failed?.rows.every((r) => r.outcome === 'UNPROCESSED')).toBe(true);
    expect(failed?.rows).toHaveLength(5);
    expect(failed?.error).toBe('Permanent error');
  });

  it('prevents duplicate stock on re-import of the same file while preserving tenant isolation', async () => {
    const buf = makeSampleWorkbook();
    const recordMovement = vi.fn().mockResolvedValue({ id: 'mov-1' });
    const dedupStore = new InMemoryDeduplicationStore();
    const queue = new InMemoryImportQueue({
      dedupStore,
      ledger: { recordMovement },
      runInTransaction: async (fn) => fn({} as Tx),
    });

    await queue.enqueue(makePayload(buf, { jobId: 't1-run1', tenantId: 'tenant-1' }));
    const first = await queue.processNext();
    expect(first?.status).toBe('COMPLETED');
    expect(recordMovement).toHaveBeenCalledTimes(3);

    // Same tenant, same file hash -> DUPLICATE_SKIPPED, zero additional movements
    await queue.enqueue(makePayload(buf, { jobId: 't1-run2', tenantId: 'tenant-1' }));
    const second = await queue.processNext();
    expect(second?.status).toBe('DUPLICATE_SKIPPED');
    expect(recordMovement).toHaveBeenCalledTimes(3);

    // Different tenant, same file -> allowed cleanly
    await queue.enqueue(makePayload(buf, { jobId: 't2-run1', tenantId: 'tenant-2' }));
    const third = await queue.processNext();
    expect(third?.status).toBe('COMPLETED');
    expect(recordMovement).toHaveBeenCalledTimes(6);
  });
});
