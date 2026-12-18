import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import type { Tx } from '../stock-ledger-bridge/index.js';
import {
  InMemoryDeduplicationStore,
  computeFileHash,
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

function makePayload(workbookBuffer: Buffer, overrides: Partial<ImportJobPayload> = {}): ImportJobPayload {
  return {
    jobId: overrides.jobId ?? 'job-1',
    tenantId: overrides.tenantId ?? 'tenant-1',
    actorId: overrides.actorId ?? 'user-1',
    fileName: overrides.fileName ?? 'ZD_STOCK_EXPORT_19NOV.xlsx',
    fileHash: overrides.fileHash ?? computeFileHash(workbookBuffer),
    workbookBuffer,
    locationMap: overrides.locationMap ?? { Q_HZ: 'loc-hz', Q_CS: 'loc-cs' },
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

  it('retries transient failures up to maxAttempts and marks permanent failures as FAILED', async () => {
    const buf = makeSampleWorkbook();
    let callCount = 0;
    const ledger: LedgerBridgePort = {
      recordMovement: vi.fn().mockImplementation(async () => {
        callCount += 1;
        if (callCount <= 2) throw new Error('Transient DB timeout');
        return { id: 'mov-ok' };
      }),
    };
    const dedupStore = new InMemoryDeduplicationStore();
    const queue = new InMemoryImportQueue(
      {
        dedupStore,
        ledger,
        runInTransaction: async (fn) => fn({} as Tx),
      },
      { attempts: 3 },
    );

    await queue.enqueue(makePayload(buf, { jobId: 'retry-job' }));

    // Attempt 1 fails -> re-queued
    expect(await queue.processNext()).toBeNull();
    expect(queue.getJob('retry-job')?.status).toBe('QUEUED');

    // Attempt 2 fails -> re-queued
    expect(await queue.processNext()).toBeNull();
    expect(queue.getJob('retry-job')?.status).toBe('QUEUED');

    // Attempt 3 succeeds
    const finalResult = await queue.processNext();
    expect(finalResult?.status).toBe('COMPLETED');
    expect(finalResult?.attempts).toBe(3);

    // Exhausted retries -> FAILED
    const failingQueue = new InMemoryImportQueue(
      {
        dedupStore: new InMemoryDeduplicationStore(),
        ledger: { recordMovement: vi.fn().mockRejectedValue(new Error('Permanent error')) },
        runInTransaction: async (fn) => fn({} as Tx),
      },
      { attempts: 2 },
    );
    await failingQueue.enqueue(makePayload(buf, { jobId: 'fail-job' }));
    expect(await failingQueue.processNext()).toBeNull();
    const failed = await failingQueue.processNext();
    expect(failed?.status).toBe('FAILED');
    expect(failed?.attempts).toBe(2);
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
