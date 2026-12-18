import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { validationError } from '../../utils/errors.js';
import { STOCK_COLUMNS, type QuantityColumn, type RawStockRow } from './types.js';

interface ZipEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  localHeaderOffset: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;

function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_match, entity: string) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    if (entity.startsWith('#x')) {
      return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    }
    if (entity.startsWith('#')) {
      return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    }
    return _match;
  });
}

function readZipEntries(buffer: Buffer): Map<string, Buffer> {
  let eocdOffset = -1;
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw validationError({ file: ['Invalid XLSX file: ZIP end of central directory not found'] });
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);

  const entries: ZipEntry[] = [];
  let offset = centralDirOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (buffer.readUInt32LE(offset) !== CENTRAL_DIR_SIGNATURE) {
      throw validationError({ file: ['Invalid XLSX file: corrupt ZIP central directory'] });
    }
    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const fileNameLength = buffer.readUInt16LE(offset + 28);
    const extraFieldLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + fileNameLength).toString('utf8');

    entries.push({ name, compressionMethod, compressedSize, localHeaderOffset });
    offset += 46 + fileNameLength + extraFieldLength + commentLength;
  }

  const files = new Map<string, Buffer>();
  for (const entry of entries) {
    if (buffer.readUInt32LE(entry.localHeaderOffset) !== LOCAL_HEADER_SIGNATURE) {
      throw validationError({ file: [`Invalid XLSX file: corrupt local header for ${entry.name}`] });
    }
    const localNameLen = buffer.readUInt16LE(entry.localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(entry.localHeaderOffset + 28);
    const dataStart = entry.localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressed = buffer.subarray(dataStart, dataStart + entry.compressedSize);

    if (entry.compressionMethod === 0) {
      files.set(entry.name, compressed);
    } else if (entry.compressionMethod === 8) {
      files.set(entry.name, inflateRawSync(compressed));
    } else {
      throw validationError({
        file: [`Unsupported ZIP compression method ${entry.compressionMethod} for ${entry.name}`],
      });
    }
  }

  return files;
}

function getAttribute(tag: string, attrName: string): string | null {
  const regex = new RegExp(`\\b${attrName}="([^"]*)"`);
  const match = regex.exec(tag);
  return match ? decodeXmlEntities(match[1]) : null;
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  const strings: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRegex.exec(xml)) !== null) {
    const inner = siMatch[1];
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let combined = '';
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      combined += decodeXmlEntities(tMatch[1]);
    }
    strings.push(combined);
  }
  return strings;
}

function resolveSheetPath(files: Map<string, Buffer>, sheetName: string): string {
  const workbookXml = files.get('xl/workbook.xml')?.toString('utf8');
  if (!workbookXml) {
    throw validationError({ file: ['Invalid XLSX file: missing xl/workbook.xml'] });
  }

  let targetRelId: string | null = null;
  const sheetRegex = /<sheet\b([^>]*)\/?\s*>/g;
  let match: RegExpExecArray | null;
  while ((match = sheetRegex.exec(workbookXml)) !== null) {
    const attrs = match[1];
    const name = getAttribute(attrs, 'name');
    if (name === sheetName) {
      targetRelId = getAttribute(attrs, 'r:id') ?? getAttribute(attrs, 'id');
      break;
    }
  }

  if (!targetRelId) {
    throw validationError({ sheetName: [`Worksheet "${sheetName}" not found in workbook`] });
  }

  const relsXml = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8');
  if (!relsXml) {
    throw validationError({ file: ['Invalid XLSX file: missing xl/_rels/workbook.xml.rels'] });
  }

  const relRegex = /<Relationship\b([^>]*)\/?\s*>/g;
  while ((match = relRegex.exec(relsXml)) !== null) {
    const attrs = match[1];
    if (getAttribute(attrs, 'Id') === targetRelId) {
      const target = getAttribute(attrs, 'Target');
      if (!target) break;
      const normalized = target.replace(/^\/+/, '');
      return normalized.startsWith('xl/') ? normalized : `xl/${normalized}`;
    }
  }

  throw validationError({ sheetName: [`Worksheet relationship "${targetRelId}" not found`] });
}

function colRefToLetters(cellRef: string): string {
  return cellRef.replace(/\d+$/, '').toUpperCase();
}

function parseCellValue(cellXml: string, cellType: string | null, sharedStrings: string[]): string {
  if (cellType === 'inlineStr') {
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let combined = '';
    let match: RegExpExecArray | null;
    while ((match = tRegex.exec(cellXml)) !== null) {
      combined += decodeXmlEntities(match[1]);
    }
    return combined;
  }

  const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(cellXml);
  if (!vMatch) return '';
  const rawVal = decodeXmlEntities(vMatch[1]);

  if (cellType === 's') {
    const idx = Number.parseInt(rawVal, 10);
    return Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
  }

  return rawVal;
}

function colIndexToLetters(index: number): string {
  let n = index;
  let letters = '';
  while (n >= 0) {
    letters = String.fromCharCode((n % 26) + 65) + letters;
    n = Math.floor(n / 26) - 1;
  }
  return letters;
}

export function readStockSheetFromBuffer(buffer: Buffer, sheetName = 'STOCK'): RawStockRow[] {
  const files = readZipEntries(buffer);
  const sharedStrings = parseSharedStrings(files.get('xl/sharedStrings.xml')?.toString('utf8'));
  const sheetPath = resolveSheetPath(files, sheetName);
  const sheetXml = files.get(sheetPath)?.toString('utf8');

  if (!sheetXml) {
    throw validationError({ sheetName: [`Worksheet XML "${sheetPath}" missing from archive`] });
  }

  const parsedRows: Array<{ rowNumber: number; cells: Record<string, string> }> = [];
  const rowRegex = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;
  let fallbackRowNumber = 0;

  while ((rowMatch = rowRegex.exec(sheetXml)) !== null) {
    fallbackRowNumber += 1;
    const rowAttrs = rowMatch[1];
    const rowInner = rowMatch[2];
    const rAttr = getAttribute(rowAttrs, 'r');
    const rowNumber = rAttr ? Number.parseInt(rAttr, 10) : fallbackRowNumber;

    const cells: Record<string, string> = {};
    const cellRegex = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRegex.exec(rowInner)) !== null) {
      const cellAttrs = cellMatch[1];
      const cellInner = cellMatch[2] ?? '';
      const ref = getAttribute(cellAttrs, 'r');
      if (!ref) continue;
      const colLetters = colRefToLetters(ref);
      const cellType = getAttribute(cellAttrs, 't');
      cells[colLetters] = parseCellValue(cellInner, cellType, sharedStrings);
    }

    parsedRows.push({ rowNumber, cells });
  }

  if (parsedRows.length === 0) {
    throw validationError({ sheetName: [`Worksheet "${sheetName}" is empty`] });
  }

  const headerRow = parsedRows[0];
  const expectedHeaders = STOCK_COLUMNS.map((col, idx) => ({
    col,
    letter: colIndexToLetters(idx),
  }));

  for (const { col, letter } of expectedHeaders) {
    const actual = (headerRow.cells[letter] ?? '').trim();
    if (actual !== col) {
      throw validationError({
        headers: [`Expected column ${letter} header "${col}", got "${actual}"`],
      });
    }
  }

  const dataRows: RawStockRow[] = [];
  for (let i = 1; i < parsedRows.length; i += 1) {
    const { rowNumber, cells } = parsedRows[i];
    const hasAnyValue = STOCK_COLUMNS.some((_, idx) => (cells[colIndexToLetters(idx)] ?? '') !== '');
    if (!hasAnyValue) continue;

    const quantities = {} as Record<QuantityColumn, string>;
    QUANTITY_COLUMNS_LIST.forEach((col, qIdx) => {
      quantities[col] = cells[colIndexToLetters(4 + qIdx)] ?? '';
    });

    dataRows.push({
      rowNumber,
      model: cells['A'] ?? '',
      brand: cells['B'] ?? '',
      cat: cells['C'] ?? '',
      mrp: cells['D'] ?? '',
      quantities,
      serials: cells['N'] ?? '',
      demo: cells['O'] ?? '',
      dist: cells['P'] ?? '',
    });
  }

  return dataRows;
}

const QUANTITY_COLUMNS_LIST: readonly QuantityColumn[] = [
  'Q_HZ',
  'Q_AM',
  'Q_AL',
  'Q_GN',
  'Q_IN',
  'Q_MH',
  'Q_KN1',
  'Q_KN2',
  'Q_CS',
];

export function readStockSheetFromFile(filePath: string, sheetName = 'STOCK'): RawStockRow[] {
  const buffer = readFileSync(filePath);
  return readStockSheetFromBuffer(buffer, sheetName);
}
