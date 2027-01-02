import { deflateRawSync } from 'node:zlib';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MulterError } from 'multer';
import { errorHandler, conflict } from '../../utils/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import { createImportsRouter, createImportsRouterWithLifecycle } from './routes.js';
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

function buildValidXlsxBuffer(): Buffer {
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

describe('imports API routes', () => {
  const createJob = vi.fn();
  const getJobForTenant = vi.fn();
  const dispatchJob = vi.fn().mockResolvedValue(true);

  let currentUser: AuthUser = {
    id: 'usr-admin',
    tenantId: 'ten-1',
    isPlatformAdmin: false,
    roles: [{ role: 'ADMIN', locationId: null }],
  };

  let server: ReturnType<express.Express['listen']>;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use((req, _res, next) => {
      req.user = currentUser;
      next();
    });
    app.use(
      '/api/imports',
      createImportsRouter({
        repo: { createJob, getJobForTenant } as never,
        dispatchJob,
      }),
    );
    app.use(errorHandler);
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('POST /api/imports accepts valid workbook upload and returns 202', async () => {
    createJob.mockResolvedValueOnce({
      id: 'imp-1',
      tenantId: 'ten-1',
      status: 'QUEUED',
      fileHash: 'a'.repeat(64),
      originalFilename: 'stock.xlsx',
      reimportOfJobId: null,
      totalRows: 1,
      dispatchGeneration: 1,
      createdAt: new Date('2026-12-27T10:00:00Z'),
    });

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buildValidXlsxBuffer())]), 'stock.xlsx');
    form.append('locationMap', JSON.stringify({}));

    const res = await fetch(`${baseUrl}/api/imports`, { method: 'POST', body: form });
    expect(res.status).toBe(202);
    const body = (await res.json()) as { id: string; status: string };
    expect(body.id).toBe('imp-1');
    expect(body.status).toBe('QUEUED');
    expect(dispatchJob).toHaveBeenCalledTimes(1);
  });

  it('POST /api/imports rejects READ_ONLY users with 403', async () => {
    currentUser = {
      id: 'usr-ro',
      tenantId: 'ten-1',
      isPlatformAdmin: false,
      roles: [{ role: 'READ_ONLY', locationId: null }],
    };

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buildValidXlsxBuffer())]), 'stock.xlsx');
    form.append('locationMap', JSON.stringify({}));

    const res = await fetch(`${baseUrl}/api/imports`, { method: 'POST', body: form });
    expect(res.status).toBe(403);
  });

  it('POST /api/imports returns 409 when duplicate active/completed import is rejected', async () => {
    currentUser = {
      id: 'usr-admin',
      tenantId: 'ten-1',
      isPlatformAdmin: false,
      roles: [{ role: 'ADMIN', locationId: null }],
    };
    createJob.mockRejectedValueOnce(conflict('An active import for this file is already in progress'));

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buildValidXlsxBuffer())]), 'stock.xlsx');
    form.append('locationMap', JSON.stringify({}));

    const res = await fetch(`${baseUrl}/api/imports`, { method: 'POST', body: form });
    expect(res.status).toBe(409);
  });

  it('GET /api/imports/:id returns tenant-scoped job status and report', async () => {
    getJobForTenant.mockResolvedValueOnce({
      id: 'imp-1',
      tenantId: 'ten-1',
      status: 'COMPLETED',
      totalRows: 1,
      loadedCount: 1,
      correctedCount: 0,
      leftOutCount: 0,
      unprocessedCount: 0,
    });

    const res = await fetch(`${baseUrl}/api/imports/imp-1`);
    expect(res.status).toBe(200);
    expect(getJobForTenant).toHaveBeenCalledWith('ten-1', 'imp-1');
  });

  it('maps MulterError LIMIT_FILE_SIZE to 413 and other upload errors to 400 without stack traces', async () => {
    const app = express();
    app.post('/size-err', (_req, _res, next) => next(new MulterError('LIMIT_FILE_SIZE')));
    app.post('/field-err', (_req, _res, next) => next(new MulterError('LIMIT_UNEXPECTED_FILE')));
    app.use(errorHandler);

    const localServer = await new Promise<ReturnType<express.Express['listen']>>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const addr = localServer.address() as AddressInfo;
    const localUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const sizeRes = await fetch(`${localUrl}/size-err`, { method: 'POST' });
      expect(sizeRes.status).toBe(413);
      const sizeBody = (await sizeRes.json()) as { error: { code: string; stack?: string } };
      expect(sizeBody.error.code).toBe('PAYLOAD_TOO_LARGE');
      expect(sizeBody.error.stack).toBeUndefined();

      const fieldRes = await fetch(`${localUrl}/field-err`, { method: 'POST' });
      expect(fieldRes.status).toBe(400);
      const fieldBody = (await fieldRes.json()) as { error: { code: string; stack?: string } };
      expect(fieldBody.error.code).toBe('VALIDATION_ERROR');
      expect(fieldBody.error.stack).toBeUndefined();
    } finally {
      await new Promise<void>((resolve) => localServer.close(() => resolve()));
    }
  });

  it('supports idempotent close() on router lifecycle without double-closing', async () => {
    const handle = createImportsRouterWithLifecycle();
    await handle.close();
    await handle.close();
    expect(handle.router).toBeDefined();
  });
});
