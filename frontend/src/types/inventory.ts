export type ProductCategory = 'Smartphones' | 'Laptops' | 'Televisions' | 'Accessories';

export type TrackingRequirement = 'SERIALIZED_IMEI' | 'SERIALIZED_SN' | 'BATCH_QUANTITY';

export type DeviceCondition = 'NEW' | 'OPEN_BOX' | 'DEMO' | 'FAULTY' | 'DAMAGED';

export type DeviceStatus =
  | 'IN_STOCK'
  | 'RESERVED'
  | 'IN_TRANSIT'
  | 'DISPATCHED'
  | 'SERVICE_FAULTY'
  | 'RETIRED';

export type LocationType = 'WAREHOUSE' | 'RETAIL_STORE' | 'SERVICE_CENTRE';

export type EmployeeRole =
  | 'ADMIN'
  | 'WAREHOUSE_MANAGER'
  | 'PICKER'
  | 'STORE_STAFF'
  | 'READ_ONLY'
  | 'OPERATIONS_ADMIN'
  | 'STORE_MANAGER'
  | 'INVENTORY_ANALYST'
  | 'SERVICE_COORDINATOR';

export type MovementType =
  | 'GOODS_RECEIVED'
  | 'GOODS_DISPATCHED'
  | 'TRANSFER'
  | 'STOCK_ADJUSTMENT'
  | 'RETURN'
  | 'SERVICE_DISPATCH'
  | 'SERVICE_RETURN';

export type TransferStatus =
  | 'REQUESTED'
  | 'APPROVED'
  | 'DISPATCHED'
  | 'IN_TRANSIT'
  | 'PARTIALLY_RECEIVED'
  | 'COMPLETED'
  | 'CANCELLED';

export type StockCountStatus =
  | 'DRAFT'
  | 'IN_PROGRESS'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED';

export type ImportStatus =
  | 'UPLOADED'
  | 'VALIDATING'
  | 'QUEUED'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'COMPLETED_WITH_ERRORS'
  | 'FAILED';

export type ServiceStatus =
  | 'REPORTED'
  | 'APPROVED'
  | 'SENT'
  | 'UNDER_REPAIR'
  | 'REPAIRED'
  | 'RETURNED'
  | 'UNREPAIRABLE';

export interface Company {
  id: string;
  code: string;
  name: string;
  legalName: string;
  gstin: string;
  headquartersCity: string;
  currency: string;
  timezone: string;
  employeeCount: number;
  activeLocationsCount: number;
}

export interface Location {
  id: string;
  companyId: string;
  code: string;
  name: string;
  type: LocationType;
  city: 'Lucknow' | 'Kanpur';
  address: string;
  managerName: string;
  contactPhone: string;
  capacityUnits: number;
  isActive: boolean;
  parentId?: string;
  isSamplePlaceholder?: boolean;
}

export interface Warehouse extends Location {
  type: 'WAREHOUSE';
  dockBays: number;
  securityZone: string;
}

export interface Store extends Location {
  type: 'RETAIL_STORE';
  storeTier: 'Flagship' | 'Standard';
  posTerminals: number;
}

export interface Employee {
  id: string;
  companyId: string;
  employeeCode: string;
  fullName: string;
  email: string;
  role: EmployeeRole;
  assignedLocationIds: string[];
  primaryLocationId: string;
  status: 'ACTIVE' | 'INACTIVE';
}

export interface ProductVariant {
  id: string;
  productId: string;
  sku: string;
  barcode?: string;
  color: string;
  storage?: string;
  modelCode: string;
  configuration: string;
  reorderLevel: number;
  unitCostInr: number;
}

export interface Product {
  id: string;
  companyId: string;
  name: string;
  brand: string;
  category: ProductCategory;
  description: string;
  imageUrl?: string;
  trackingRequirement: TrackingRequirement;
  variants: ProductVariant[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SerializedDevice {
  id: string;
  companyId: string;
  identifier: string; // IMEI or Serial Number
  identifierType: 'IMEI' | 'SERIAL_NUMBER';
  productId: string;
  variantId: string;
  sku: string;
  locationId: string;
  condition: DeviceCondition;
  status: DeviceStatus;
  purchaseOrderRef?: string;
  receivedAt: string;
  lastMovementAt: string;
  notes?: string;
}

export interface InventoryBalance {
  id: string;
  companyId: string;
  productId: string;
  variantId: string;
  sku: string;
  locationId: string;
  totalQty: number;
  availableQty: number;
  reservedQty: number;
  damagedQty: number;
  inTransitQty: number;
  demoQty: number;
  reorderLevel: number;
  updatedAt: string;
}

export interface StockMovement {
  id: string;
  companyId: string;
  movementRef: string;
  productId: string;
  variantId: string;
  sku: string;
  locationId: string;
  movementType: MovementType;
  quantityDelta: number;
  referenceId: string;
  serialIdentifiers?: string[];
  responsibleEmployeeId: string;
  responsibleEmployeeName: string;
  notes?: string;
  timestamp: string;
}

export interface PurchaseOrderLine {
  id: string;
  productId: string;
  variantId: string;
  sku: string;
  orderedQty: number;
  previouslyReceivedQty: number;
  unitCostInr: number;
}

export interface PurchaseOrder {
  id: string;
  companyId: string;
  poNumber: string;
  supplierName: string;
  destinationWarehouseId: string;
  expectedDate: string;
  status: 'OPEN' | 'PARTIALLY_RECEIVED' | 'COMPLETED';
  lines: PurchaseOrderLine[];
}

export interface ReceivingLineInput {
  poLineId: string;
  productId: string;
  variantId: string;
  sku: string;
  receivedQty: number;
  damagedQty: number;
  condition: DeviceCondition;
  serialNumbers: string[];
}

export interface ReceivingRecord {
  id: string;
  companyId: string;
  grnReference: string;
  poId: string;
  poNumber: string;
  warehouseId: string;
  receivedByEmployeeId: string;
  receivedByEmployeeName: string;
  receivedAt: string;
  lines: ReceivingLineInput[];
  notes?: string;
}

export interface TransferLine {
  id: string;
  productId: string;
  variantId: string;
  sku: string;
  requestedQty: number;
  dispatchedQty: number;
  receivedQty: number;
  discrepancyQty: number;
  serialNumbers?: string[];
  discrepancyReason?: string;
}

export interface TransferTimelineStep {
  status: TransferStatus;
  timestamp: string;
  actorName: string;
  note: string;
}

export interface TransferOrder {
  id: string;
  companyId: string;
  transferRef: string;
  sourceLocationId: string;
  destinationLocationId: string;
  status: TransferStatus;
  requestedByName: string;
  approvedByName?: string;
  dispatchedAt?: string;
  receivedAt?: string;
  createdAt: string;
  lines: TransferLine[];
  timeline: TransferTimelineStep[];
}

export interface StockCountLine {
  id: string;
  productId: string;
  variantId: string;
  sku: string;
  systemQty: number;
  physicalQty: number | null;
  differenceQty: number;
  reason?: string;
}

export interface StockCount {
  id: string;
  companyId: string;
  countRef: string;
  locationId: string;
  assignedEmployeeId: string;
  assignedEmployeeName: string;
  status: StockCountStatus;
  scheduledDate: string;
  submittedAt?: string;
  approvedByName?: string;
  approvedAt?: string;
  lines: StockCountLine[];
}

export interface ImportRowResult {
  rowNumber: number;
  sku: string;
  status: 'VALID' | 'INVALID' | 'SKIPPED_DUPLICATE' | 'CORRECTED' | 'PROCESSED' | 'FAILED';
  message: string;
}

export interface ImportJob {
  id: string;
  companyId: string;
  jobRef: string;
  fileName: string;
  fileFormat: 'CSV' | 'XLSX';
  idempotencyHash: string;
  targetEntity: 'PRODUCTS' | 'OPENING_BALANCES' | 'SERIALIZED_DEVICES';
  status: ImportStatus;
  totalRecords: number;
  validRecords: number;
  invalidRecords: number;
  skippedRecords: number;
  correctedRecords: number;
  processedRecords: number;
  failedRecords: number;
  progressPercent: number;
  uploadedByName: string;
  createdAt: string;
  completedAt?: string;
  rowResults: ImportRowResult[];
}

export interface ServiceHistoryEntry {
  status: ServiceStatus;
  timestamp: string;
  updatedBy: string;
  note: string;
}

export interface ServiceRecord {
  id: string;
  companyId: string;
  ticketRef: string;
  deviceId: string;
  identifier: string;
  productId: string;
  variantId: string;
  sku: string;
  originLocationId: string;
  serviceCentreName: string;
  reportedFault: string;
  dispatchDate?: string;
  returnDate?: string;
  status: ServiceStatus;
  finalCondition?: DeviceCondition;
  createdAt: string;
  history: ServiceHistoryEntry[];
}

export interface AuditActivity {
  id: string;
  companyId: string;
  activityCode: string;
  employeeId: string;
  employeeName: string;
  operation: string;
  module:
    | 'PRODUCTS'
    | 'RECEIVING'
    | 'TRANSFERS'
    | 'STOCK_COUNTS'
    | 'SERVICE_CENTRE'
    | 'IMPORTS'
    | 'ORGANISATIONS'
    | 'AUTH';
  affectedProductName?: string;
  affectedSku?: string;
  locationId: string;
  transactionRef: string;
  timestamp: string;
  details: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  description: string;
  category: 'LOW_STOCK' | 'TRANSFER' | 'COUNT' | 'SERVICE' | 'IMPORT';
  timestamp: string;
  read: boolean;
  route: string;
}

export interface AuthSession {
  user: {
    id: string;
    fullName: string;
    email: string;
    role: EmployeeRole;
    companyId: string;
    primaryLocationId: string;
    assignedLocationIds: string[];
  };
  token: string;
  isDevelopmentAdapter: boolean;
  rememberSession: boolean;
  expiresAt: string;
}

export type RealtimeEventType =
  | 'inventory:updated'
  | 'receiving:confirmed'
  | 'transfer:dispatched'
  | 'transfer:received'
  | 'stockCount:updated'
  | 'import:progress'
  | 'service:updated';

export interface RealtimeEvent {
  type: RealtimeEventType;
  locationId?: string;
  reference?: string;
  message: string;
  timestamp: string;
}
