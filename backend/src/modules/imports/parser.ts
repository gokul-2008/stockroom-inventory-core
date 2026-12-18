import { z } from 'zod';
import {
  QUANTITY_COLUMNS,
  type ImportValidationReport,
  type NormalizedCategory,
  type ParsedStockRow,
  type QuantityColumn,
  type RawStockRow,
  type RowValidationStatus,
  type StockValidationIssue,
} from './types.js';
import { readStockSheetFromBuffer, readStockSheetFromFile } from './xlsxReader.js';

const CANONICAL_BRANDS: Record<string, string> = {
  volta: 'Volta',
  volt: 'Volta',
  zenmark: 'Zenmark',
  zenmar: 'Zenmark',
  generic: 'Generic',
  generi: 'Generic',
  pixo: 'Pixo',
  pix: 'Pixo',
  solara: 'Solara',
  solar: 'Solara',
  orbix: 'Orbix',
  orbi: 'Orbix',
  meridian: 'Meridian',
  meridia: 'Meridian',
  kiran: 'Kiran',
  kira: 'Kiran',
  tavish: 'Tavish',
  tavis: 'Tavish',
  corvid: 'Corvid',
  corvi: 'Corvid',
  lumio: 'Lumio',
  lumi: 'Lumio',
};

const CATEGORY_ALIASES: Record<string, { canonical: NormalizedCategory; isStandard: boolean }> = {
  mobile: { canonical: 'MOBILE', isStandard: true },
  mob: { canonical: 'MOBILE', isStandard: false },
  'smart phone': { canonical: 'MOBILE', isStandard: false },
  smartphone: { canonical: 'MOBILE', isStandard: false },
  laptop: { canonical: 'LAPTOP', isStandard: true },
  lap: { canonical: 'LAPTOP', isStandard: false },
  tv: { canonical: 'TV', isStandard: true },
  television: { canonical: 'TV', isStandard: false },
  'led tv': { canonical: 'TV', isStandard: false },
  accessory: { canonical: 'ACCESSORY', isStandard: true },
  accessories: { canonical: 'ACCESSORY', isStandard: false },
  acc: { canonical: 'ACCESSORY', isStandard: false },
};

const SERIALIZED_CATEGORIES = new Set<NormalizedCategory>(['MOBILE', 'LAPTOP', 'TV']);
const IMEI_15_REGEX = /^\d{15}$/;
const ALPHANUM_10_REGEX = /^[A-Z0-9]{10}$/;

const rawQuantitiesSchema = z.object({
  Q_HZ: z.string(),
  Q_AM: z.string(),
  Q_AL: z.string(),
  Q_GN: z.string(),
  Q_IN: z.string(),
  Q_MH: z.string(),
  Q_KN1: z.string(),
  Q_KN2: z.string(),
  Q_CS: z.string(),
});

const rawStockRowSchema = z.object({
  rowNumber: z.number().int().positive(),
  model: z.string(),
  brand: z.string(),
  cat: z.string(),
  mrp: z.string(),
  quantities: rawQuantitiesSchema,
  serials: z.string(),
  demo: z.string(),
  dist: z.string(),
});

function normalizeBrand(rawBrand: string): {
  trimmed: string;
  canonical: string | null;
  needsCorrection: boolean;
  reason: string | null;
} {
  const trimmed = rawBrand.trim();
  if (!trimmed) {
    return { trimmed, canonical: null, needsCorrection: false, reason: null };
  }

  const key = trimmed.toLowerCase();
  const mapped = CANONICAL_BRANDS[key];
  if (mapped) {
    const needsCorrection = trimmed !== mapped;
    return {
      trimmed,
      canonical: mapped,
      needsCorrection,
      reason: needsCorrection
        ? `Brand "${trimmed}" should be normalized to "${mapped}".`
        : null,
    };
  }

  const titleCase = trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
  const needsCorrection = trimmed !== titleCase;
  return {
    trimmed,
    canonical: titleCase,
    needsCorrection,
    reason: needsCorrection
      ? `Brand "${trimmed}" has non-standard casing (normalized to "${titleCase}").`
      : null,
  };
}

function normalizeCategory(rawCat: string): {
  trimmed: string;
  canonical: NormalizedCategory | null;
  isStandard: boolean;
  isUnknown: boolean;
} {
  const trimmed = rawCat.trim();
  if (!trimmed) {
    return { trimmed, canonical: null, isStandard: false, isUnknown: false };
  }

  const key = trimmed.toLowerCase().replace(/\s+/g, ' ');
  const entry = CATEGORY_ALIASES[key];
  if (!entry) {
    return { trimmed, canonical: null, isStandard: false, isUnknown: true };
  }

  const exactCaseMatch =
    (entry.canonical === 'MOBILE' && trimmed === 'Mobile') ||
    (entry.canonical === 'LAPTOP' && trimmed === 'Laptop') ||
    (entry.canonical === 'TV' && trimmed === 'TV') ||
    (entry.canonical === 'ACCESSORY' && trimmed === 'Accessory');

  return {
    trimmed,
    canonical: entry.canonical,
    isStandard: entry.isStandard && exactCaseMatch,
    isUnknown: false,
  };
}

export function splitSerials(rawSerials: string): string[] {
  const trimmed = rawSerials.trim();
  if (!trimmed) return [];
  return trimmed
    .split(/[\r\n,\s]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

function isValidSerialForCategory(
  serial: string,
  category: NormalizedCategory | null,
): boolean {
  if (category === 'MOBILE') {
    return IMEI_15_REGEX.test(serial);
  }
  if (category === 'LAPTOP' || category === 'TV') {
    return ALPHANUM_10_REGEX.test(serial);
  }
  return IMEI_15_REGEX.test(serial) || ALPHANUM_10_REGEX.test(serial);
}

function deriveRowStatus(issues: StockValidationIssue[]): RowValidationStatus {
  if (issues.some((i) => i.severity === 'ERROR')) {
    return 'VALIDATION_ERROR';
  }
  if (issues.some((i) => i.severity === 'CLARIFICATION')) {
    return 'REQUIRES_CLARIFICATION';
  }
  if (issues.some((i) => i.severity === 'CORRECTION')) {
    return 'REQUIRES_CORRECTION';
  }
  return 'VALID';
}

export function validateStockRow(input: RawStockRow): ParsedStockRow {
  const raw = rawStockRowSchema.parse(input);
  const issues: StockValidationIssue[] = [];

  const modelTrimmed = raw.model.trim();
  if (!modelTrimmed) {
    issues.push({
      rowNumber: raw.rowNumber,
      severity: 'ERROR',
      code: 'MISSING_MODEL',
      field: 'MODEL',
      explanation: 'Model description is missing.',
    });
  }

  const brandResult = normalizeBrand(raw.brand);
  if (!brandResult.trimmed) {
    issues.push({
      rowNumber: raw.rowNumber,
      severity: 'ERROR',
      code: 'MISSING_BRAND',
      field: 'BRAND',
      explanation: 'Brand is missing.',
    });
  } else if (brandResult.needsCorrection && brandResult.reason) {
    issues.push({
      rowNumber: raw.rowNumber,
      severity: 'CORRECTION',
      code: 'BRAND_NORMALIZATION',
      field: 'BRAND',
      explanation: brandResult.reason,
    });
  }

  const catResult = normalizeCategory(raw.cat);
  if (!catResult.trimmed) {
    issues.push({
      rowNumber: raw.rowNumber,
      severity: 'CLARIFICATION',
      code: 'MISSING_CATEGORY',
      field: 'CAT',
      explanation: 'Category is missing and requires clarification.',
    });
  } else if (catResult.isUnknown) {
    issues.push({
      rowNumber: raw.rowNumber,
      severity: 'ERROR',
      code: 'INVALID_CATEGORY',
      field: 'CAT',
      explanation: `Unrecognized category "${catResult.trimmed}".`,
    });
  } else if (!catResult.isStandard) {
    issues.push({
      rowNumber: raw.rowNumber,
      severity: 'CORRECTION',
      code: 'CATEGORY_NORMALIZATION',
      field: 'CAT',
      explanation: `Category "${catResult.trimmed}" should be normalized to "${catResult.canonical}".`,
    });
  }

  const mrpTrimmed = raw.mrp.trim();
  let mrpValue: number | null = null;
  if (!mrpTrimmed) {
    issues.push({
      rowNumber: raw.rowNumber,
      severity: 'CORRECTION',
      code: 'MISSING_MRP',
      field: 'MRP',
      explanation: 'MRP is missing and requires correction.',
    });
  } else {
    const parsedMrp = Number(mrpTrimmed);
    if (!Number.isFinite(parsedMrp)) {
      issues.push({
        rowNumber: raw.rowNumber,
        severity: 'ERROR',
        code: 'INVALID_MRP',
        field: 'MRP',
        explanation: `MRP "${mrpTrimmed}" is not a valid number.`,
      });
    } else if (parsedMrp < 0) {
      mrpValue = parsedMrp;
      issues.push({
        rowNumber: raw.rowNumber,
        severity: 'ERROR',
        code: 'NEGATIVE_MRP',
        field: 'MRP',
        explanation: `MRP cannot be negative (${parsedMrp}).`,
      });
    } else if (parsedMrp === 0) {
      mrpValue = 0;
      issues.push({
        rowNumber: raw.rowNumber,
        severity: 'CORRECTION',
        code: 'ZERO_MRP',
        field: 'MRP',
        explanation: 'MRP is 0 and requires correction.',
      });
    } else {
      mrpValue = parsedMrp;
    }
  }

  const parsedQuantities = {} as Record<QuantityColumn, number | null>;
  let totalQuantity = 0;
  let hasInvalidQuantity = false;

  for (const col of QUANTITY_COLUMNS) {
    const qRaw = (raw.quantities[col] ?? '').trim();
    if (qRaw === '') {
      parsedQuantities[col] = 0;
      continue;
    }
    const num = Number(qRaw);
    if (!Number.isFinite(num) || !Number.isInteger(num)) {
      parsedQuantities[col] = null;
      hasInvalidQuantity = true;
      issues.push({
        rowNumber: raw.rowNumber,
        severity: 'ERROR',
        code: 'INVALID_QUANTITY',
        field: col,
        explanation: `Quantity "${qRaw}" in ${col} is not a valid integer.`,
      });
      continue;
    }
    // Preserve negative quantities without converting to zero
    parsedQuantities[col] = num;
    totalQuantity += num;
    if (num < 0) {
      issues.push({
        rowNumber: raw.rowNumber,
        severity: 'ERROR',
        code: 'NEGATIVE_QUANTITY',
        field: col,
        explanation: `Negative quantity (${num}) in ${col} is not permitted.`,
      });
    }
  }

  const serials = splitSerials(raw.serials);
  const isSerializedCategory =
    catResult.canonical !== null && SERIALIZED_CATEGORIES.has(catResult.canonical);

  if (isSerializedCategory && totalQuantity > 0 && serials.length === 0) {
    issues.push({
      rowNumber: raw.rowNumber,
      severity: 'ERROR',
      code: 'MISSING_SERIALS',
      field: 'SERIALS',
      explanation: `Category ${catResult.canonical} requires serial numbers for total quantity ${totalQuantity}, but none were provided.`,
    });
  } else if (
    isSerializedCategory &&
    !hasInvalidQuantity &&
    serials.length > 0 &&
    serials.length !== totalQuantity
  ) {
    issues.push({
      rowNumber: raw.rowNumber,
      severity: 'ERROR',
      code: 'SERIAL_QUANTITY_MISMATCH',
      field: 'SERIALS',
      explanation: `Found ${serials.length} serial number(s) for ${catResult.canonical}, but total quantity across locations is ${totalQuantity}.`,
    });
  }

  if (serials.length > 0) {
    const invalidSerials = serials.filter(
      (s) => !isValidSerialForCategory(s, catResult.canonical),
    );
    if (invalidSerials.length > 0) {
      issues.push({
        rowNumber: raw.rowNumber,
        severity: 'ERROR',
        code: 'INVALID_SERIAL_FORMAT',
        field: 'SERIALS',
        explanation: `Invalid serial format for ${invalidSerials.length} serial(s): ${invalidSerials.slice(0, 3).join(', ')}${invalidSerials.length > 3 ? '...' : ''}.`,
      });
    }
  }

  const demoTrimmed = raw.demo.trim();
  if (demoTrimmed) {
    issues.push({
      rowNumber: raw.rowNumber,
      severity: 'CLARIFICATION',
      code: 'DEMO_STOCK_FLAGGED',
      field: 'DEMO',
      explanation: `DEMO column contains "${demoTrimmed}" and requires clarification for separate demo tracking.`,
    });
  }

  const status = deriveRowStatus(issues);

  return {
    rowNumber: raw.rowNumber,
    original: raw,
    normalized: {
      model: modelTrimmed,
      brand: brandResult.trimmed,
      brandCanonical: brandResult.canonical,
      category: catResult.trimmed,
      categoryCanonical: catResult.canonical,
      mrp: mrpValue,
      quantities: parsedQuantities,
      totalQuantity,
      serials,
      demoRaw: demoTrimmed,
      distRaw: raw.dist.trim(),
    },
    status,
    issues,
  };
}

export function parseAndValidateStockRows(
  rawRows: RawStockRow[],
  sheetName = 'STOCK',
): ImportValidationReport {
  const rows: ParsedStockRow[] = [];
  const issues: StockValidationIssue[] = [];

  let validRows = 0;
  let rowsRequiringCorrection = 0;
  let rowsRequiringClarification = 0;
  let rowsWithValidationErrors = 0;

  for (const rawRow of rawRows) {
    const parsed = validateStockRow(rawRow);
    rows.push(parsed);
    issues.push(...parsed.issues);

    switch (parsed.status) {
      case 'VALID':
        validRows += 1;
        break;
      case 'REQUIRES_CORRECTION':
        rowsRequiringCorrection += 1;
        break;
      case 'REQUIRES_CLARIFICATION':
        rowsRequiringClarification += 1;
        break;
      case 'VALIDATION_ERROR':
        rowsWithValidationErrors += 1;
        break;
    }
  }

  return {
    sheetName,
    totalRows: rows.length,
    validRows,
    rowsRequiringCorrection,
    rowsRequiringClarification,
    rowsWithValidationErrors,
    issues,
    rows,
  };
}

export function parseStockWorkbookBuffer(
  buffer: Buffer,
  sheetName = 'STOCK',
): ImportValidationReport {
  const rawRows = readStockSheetFromBuffer(buffer, sheetName);
  return parseAndValidateStockRows(rawRows, sheetName);
}

export function parseStockWorkbookFile(
  filePath: string,
  sheetName = 'STOCK',
): ImportValidationReport {
  const rawRows = readStockSheetFromFile(filePath, sheetName);
  return parseAndValidateStockRows(rawRows, sheetName);
}
