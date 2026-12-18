export const QUANTITY_COLUMNS = [
  'Q_HZ',
  'Q_AM',
  'Q_AL',
  'Q_GN',
  'Q_IN',
  'Q_MH',
  'Q_KN1',
  'Q_KN2',
  'Q_CS',
] as const;

export type QuantityColumn = (typeof QUANTITY_COLUMNS)[number];

export const STOCK_COLUMNS = [
  'MODEL',
  'BRAND',
  'CAT',
  'MRP',
  ...QUANTITY_COLUMNS,
  'SERIALS',
  'DEMO',
  'DIST',
] as const;

export type StockColumn = (typeof STOCK_COLUMNS)[number];

export type NormalizedCategory = 'MOBILE' | 'LAPTOP' | 'TV' | 'ACCESSORY';

export type IssueSeverity = 'CORRECTION' | 'CLARIFICATION' | 'ERROR';

export type RowValidationStatus =
  | 'VALID'
  | 'REQUIRES_CORRECTION'
  | 'REQUIRES_CLARIFICATION'
  | 'VALIDATION_ERROR';

export interface StockValidationIssue {
  rowNumber: number;
  severity: IssueSeverity;
  code: string;
  field: string;
  explanation: string;
}

export interface RawStockRow {
  rowNumber: number;
  model: string;
  brand: string;
  cat: string;
  mrp: string;
  quantities: Record<QuantityColumn, string>;
  serials: string;
  demo: string;
  dist: string;
}

export interface NormalizedStockRow {
  model: string;
  brand: string;
  brandCanonical: string | null;
  category: string;
  categoryCanonical: NormalizedCategory | null;
  mrp: number | null;
  quantities: Record<QuantityColumn, number | null>;
  totalQuantity: number;
  serials: string[];
  demoRaw: string;
  distRaw: string;
}

export interface ParsedStockRow {
  rowNumber: number;
  original: RawStockRow;
  normalized: NormalizedStockRow;
  status: RowValidationStatus;
  issues: StockValidationIssue[];
}

export interface ImportValidationReport {
  sheetName: string;
  totalRows: number;
  validRows: number;
  rowsRequiringCorrection: number;
  rowsRequiringClarification: number;
  rowsWithValidationErrors: number;
  issues: StockValidationIssue[];
  rows: ParsedStockRow[];
}
