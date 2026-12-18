import { existsSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { HttpError } from '../../utils/errors.js';
import {
  parseAndValidateStockRows,
  parseStockWorkbookBuffer,
  parseStockWorkbookFile,
  validateStockRow,
} from './parser.js';
import { QUANTITY_COLUMNS, STOCK_COLUMNS, type QuantityColumn, type RawStockRow } from './types.js';

const REAL_WORKBOOK_PATH =
  'C:\\Users\\Gokul.B\\.gemini\\antigravity\\brain\\dc9efa6e-e554-4e1c-9ed6-85a195b69f72\\.user_uploaded\\media_1797257439512_6bc4bbb8.xlsx';

function makeRawRow(
  rowNumber: number,
  overrides: Partial<Omit<RawStockRow, 'quantities'>> & {
    quantities?: Partial<Record<QuantityColumn, string>>;
  } = {},
): RawStockRow {
  const quantities = {} as Record<QuantityColumn, string>;
  for (const col of QUANTITY_COLUMNS) {
    quantities[col] = overrides.quantities?.[col] ?? '0';
  }
  return {
    rowNumber,
    model: overrides.model ?? 'Zenmark Z10',
    brand: overrides.brand ?? 'Zenmark',
    cat: overrides.cat ?? 'Mobile',
    mrp: overrides.mrp ?? '15999',
    quantities,
    serials: overrides.serials ?? '',
    demo: overrides.demo ?? '',
    dist: overrides.dist ?? '',
  };
}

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

function buildMinimalXlsxBuffer(sheetName: string, rows: string[][]): Buffer {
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
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const rowXmls = rows.map((row, rIdx) => {
    const rNum = rIdx + 1;
    const cellsXml = row
      .map((val, cIdx) => {
        if (val === '') return '';
        const ref = `${colLetter(cIdx)}${rNum}`;
        const sIdx = getSharedIdx(val);
        return `<c r="${ref}" t="s"><v>${sIdx}</v></c>`;
      })
      .join('');
    return `<row r="${rNum}">${cellsXml}</row>`;
  });

  const files: Array<{ name: string; content: Buffer }> = [
    {
      name: 'xl/workbook.xml',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        'utf8',
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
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
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(file.content.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(file.content.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

describe('imports parser and validator', () => {
  it('parses a valid XLSX buffer for the STOCK worksheet and preserves row numbers and 9 quantities', () => {
    const xlsx = buildMinimalXlsxBuffer('STOCK', [
      [...STOCK_COLUMNS],
      [
        '  Zenmark Z10 Pro  ',
        'Zenmark',
        'Mobile',
        '19999',
        '1',
        '0',
        '1',
        '0',
        '0',
        '0',
        '0',
        '0',
        '0',
        '351234567890123\n351234567890124',
        '',
        'Direct',
      ],
      [
        'Volta USB-C Cable',
        'Volta',
        'Accessory',
        '499',
        '5',
        '3',
        '0',
        '2',
        '0',
        '0',
        '0',
        '0',
        '10',
        '',
        '',
        '',
      ],
    ]);

    const report = parseStockWorkbookBuffer(xlsx);
    expect(report.totalRows).toBe(2);
    expect(report.validRows).toBe(2);
    expect(report.issues).toHaveLength(0);

    expect(report.rows[0].rowNumber).toBe(2);
    expect(report.rows[0].original.model).toBe('  Zenmark Z10 Pro  ');
    expect(report.rows[0].normalized.model).toBe('Zenmark Z10 Pro');
    expect(report.rows[0].normalized.serials).toEqual([
      '351234567890123',
      '351234567890124',
    ]);
    expect(report.rows[0].normalized.quantities.Q_HZ).toBe(1);
    expect(report.rows[0].normalized.quantities.Q_AL).toBe(1);

    expect(report.rows[1].rowNumber).toBe(3);
    expect(report.rows[1].normalized.totalQuantity).toBe(20);
    expect(report.rows[1].normalized.quantities.Q_CS).toBe(10);
  });

  it('flags missing model, missing brand, missing/zero MRP, and negative quantities without zeroing them', () => {
    const missingModel = validateStockRow(makeRawRow(10, { model: '   ', brand: '' }));
    expect(missingModel.status).toBe('VALIDATION_ERROR');
    expect(missingModel.issues.map((i) => i.code)).toContain('MISSING_MODEL');
    expect(missingModel.issues.map((i) => i.code)).toContain('MISSING_BRAND');

    const zeroMrp = validateStockRow(
      makeRawRow(11, { cat: 'Accessory', mrp: '0', quantities: { Q_HZ: '4' } }),
    );
    expect(zeroMrp.status).toBe('REQUIRES_CORRECTION');
    expect(zeroMrp.issues.map((i) => i.code)).toContain('ZERO_MRP');

    const negativeQty = validateStockRow(
      makeRawRow(41, {
        cat: 'Accessory',
        mrp: '599',
        quantities: { Q_KN1: '-1', Q_CS: '3' },
      }),
    );
    expect(negativeQty.status).toBe('VALIDATION_ERROR');
    expect(negativeQty.normalized.quantities.Q_KN1).toBe(-1);
    expect(negativeQty.normalized.quantities.Q_CS).toBe(3);
    expect(negativeQty.issues.map((i) => i.code)).toContain('NEGATIVE_QUANTITY');
  });

  it('detects missing serials, invalid serial formats, and serial-quantity mismatches', () => {
    const missingSerials = validateStockRow(
      makeRawRow(20, { cat: 'Laptop', quantities: { Q_HZ: '2' }, serials: '' }),
    );
    expect(missingSerials.status).toBe('VALIDATION_ERROR');
    expect(missingSerials.issues.map((i) => i.code)).toContain('MISSING_SERIALS');

    const invalidImei = validateStockRow(
      makeRawRow(21, {
        cat: 'Mobile',
        quantities: { Q_HZ: '1' },
        serials: '35703730443479', // 14 digits instead of 15
      }),
    );
    expect(invalidImei.status).toBe('VALIDATION_ERROR');
    expect(invalidImei.issues.map((i) => i.code)).toContain('INVALID_SERIAL_FORMAT');

    const mismatch = validateStockRow(
      makeRawRow(22, {
        cat: 'TV',
        quantities: { Q_HZ: '2', Q_AM: '1' },
        serials: 'COR1234567 COR1234568',
      }),
    );
    expect(mismatch.status).toBe('VALIDATION_ERROR');
    expect(mismatch.issues.map((i) => i.code)).toContain('SERIAL_QUANTITY_MISMATCH');
  });

  it('normalizes brand and category casing/aliases while preserving original values', () => {
    const row = validateStockRow(
      makeRawRow(30, {
        brand: 'ZENMAR',
        cat: 'ACCESSORIES',
        quantities: { Q_CS: '5' },
      }),
    );
    expect(row.status).toBe('REQUIRES_CORRECTION');
    expect(row.original.brand).toBe('ZENMAR');
    expect(row.original.cat).toBe('ACCESSORIES');
    expect(row.normalized.brandCanonical).toBe('Zenmark');
    expect(row.normalized.categoryCanonical).toBe('ACCESSORY');
  });

  it('throws VALIDATION_ERROR when STOCK worksheet is missing', () => {
    const xlsx = buildMinimalXlsxBuffer('OTHER_SHEET', [[...STOCK_COLUMNS]]);
    expect(() => parseStockWorkbookBuffer(xlsx)).toThrow(HttpError);
  });

  it('accounts for all 2,148 rows when validating the dataset', () => {
    const rows: RawStockRow[] = [];
    for (let i = 0; i < 2148; i += 1) {
      rows.push(
        makeRawRow(i + 2, {
          cat: 'Accessory',
          quantities: { Q_CS: '1' },
        }),
      );
    }
    const report = parseAndValidateStockRows(rows);
    expect(report.totalRows).toBe(2148);
    expect(
      report.validRows +
        report.rowsRequiringCorrection +
        report.rowsRequiringClarification +
        report.rowsWithValidationErrors,
    ).toBe(2148);
  });

  it.skipIf(!existsSync(REAL_WORKBOOK_PATH))(
    'parses and validates all 2,148 rows of the actual ZD_STOCK_EXPORT_19NOV.xlsx workbook',
    () => {
      const report = parseStockWorkbookFile(REAL_WORKBOOK_PATH, 'STOCK');
      expect(report.sheetName).toBe('STOCK');
      expect(report.totalRows).toBe(2148);
      expect(report.rows[0].rowNumber).toBe(2);
      expect(report.rows[report.rows.length - 1].rowNumber).toBe(2149);
      expect(
        report.validRows +
          report.rowsRequiringCorrection +
          report.rowsRequiringClarification +
          report.rowsWithValidationErrors,
      ).toBe(2148);
      expect(report.rowsWithValidationErrors).toBeGreaterThan(0);
      expect(report.issues.length).toBeGreaterThan(0);
    },
  );
});
