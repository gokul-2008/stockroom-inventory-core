import {
  INITIAL_ACTIVITIES,
  INITIAL_BALANCES,
  INITIAL_COMPANIES,
  INITIAL_DEVICES,
  INITIAL_EMPLOYEES,
  INITIAL_IMPORT_JOBS,
  INITIAL_LOCATIONS,
  INITIAL_MOVEMENTS,
  INITIAL_NOTIFICATIONS,
  INITIAL_PRODUCTS,
  INITIAL_PURCHASE_ORDERS,
  INITIAL_RECEIVING_RECORDS,
  INITIAL_SERVICE_RECORDS,
  INITIAL_STOCK_COUNTS,
  INITIAL_TRANSFERS,
} from '../data/sampleData';
import type {
  AuditActivity,
  Company,
  DeviceCondition,
  Employee,
  ImportJob,
  ImportRowResult,
  InventoryBalance,
  Location,
  NotificationItem,
  Product,
  ProductCategory,
  ProductVariant,
  PurchaseOrder,
  ReceivingLineInput,
  ReceivingRecord,
  SerializedDevice,
  ServiceRecord,
  ServiceStatus,
  StockCount,
  StockMovement,
  TrackingRequirement,
  TransferOrder,
} from '../types/inventory';
import { apiClient, IS_MOCK_ADAPTER_ACTIVE } from './apiClient';
import { socketService } from './socketService';

const STORE_KEY = 'stockroom_dev_store_v2';

interface DevStoreState {
  companies: Company[];
  locations: Location[];
  employees: Employee[];
  products: Product[];
  balances: InventoryBalance[];
  devices: SerializedDevice[];
  movements: StockMovement[];
  purchaseOrders: PurchaseOrder[];
  receivingRecords: ReceivingRecord[];
  transfers: TransferOrder[];
  stockCounts: StockCount[];
  importJobs: ImportJob[];
  serviceRecords: ServiceRecord[];
  activities: AuditActivity[];
  notifications: NotificationItem[];
}

function cloneInitialState(): DevStoreState {
  return structuredClone({
    companies: INITIAL_COMPANIES,
    locations: INITIAL_LOCATIONS,
    employees: INITIAL_EMPLOYEES,
    products: INITIAL_PRODUCTS,
    balances: INITIAL_BALANCES,
    devices: INITIAL_DEVICES,
    movements: INITIAL_MOVEMENTS,
    purchaseOrders: INITIAL_PURCHASE_ORDERS,
    receivingRecords: INITIAL_RECEIVING_RECORDS,
    transfers: INITIAL_TRANSFERS,
    stockCounts: INITIAL_STOCK_COUNTS,
    importJobs: INITIAL_IMPORT_JOBS,
    serviceRecords: INITIAL_SERVICE_RECORDS,
    activities: INITIAL_ACTIVITIES,
    notifications: INITIAL_NOTIFICATIONS,
  });
}

function isValidDevStore(candidate: unknown): candidate is DevStoreState {
  if (!candidate || typeof candidate !== 'object') return false;
  const record = candidate as Record<string, unknown>;
  const requiredArrays = [
    'companies',
    'locations',
    'employees',
    'products',
    'balances',
    'devices',
    'movements',
    'purchaseOrders',
    'receivingRecords',
    'transfers',
    'stockCounts',
    'importJobs',
    'serviceRecords',
    'activities',
    'notifications',
  ];
  return requiredArrays.every((key) => Array.isArray(record[key]));
}

function loadDevStore(): DevStoreState {
  try {
    localStorage.removeItem('stockroom_dev_store_v1');
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return cloneInitialState();
    const parsed: unknown = JSON.parse(raw);
    if (!isValidDevStore(parsed)) {
      localStorage.removeItem(STORE_KEY);
      return cloneInitialState();
    }
    return parsed;
  } catch {
    return cloneInitialState();
  }
}

function saveDevStore(state: DevStoreState): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota exceptions
  }
}

let devState: DevStoreState = loadDevStore();

function appendAudit(
  state: DevStoreState,
  partial: Omit<AuditActivity, 'id' | 'activityCode' | 'timestamp'>,
): void {
  const nextNum = 90413 + state.activities.length;
  state.activities.unshift({
    id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    activityCode: `AUD-${nextNum}`,
    timestamp: new Date().toISOString(),
    ...partial,
  });
}

function getOrCreateBalance(
  state: DevStoreState,
  companyId: string,
  productId: string,
  variantId: string,
  sku: string,
  locationId: string,
  reorderLevel: number,
): InventoryBalance {
  const existing = state.balances.find(
    (b) => b.companyId === companyId && b.variantId === variantId && b.locationId === locationId,
  );
  if (existing) return existing;
  const created: InventoryBalance = {
    id: `bal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    companyId,
    productId,
    variantId,
    sku,
    locationId,
    totalQty: 0,
    availableQty: 0,
    reservedQty: 0,
    damagedQty: 0,
    inTransitQty: 0,
    demoQty: 0,
    reorderLevel,
    updatedAt: new Date().toISOString(),
  };
  state.balances.push(created);
  return created;
}

export const inventoryService = {
  resetDevelopmentSampleData(): void {
    devState = cloneInitialState();
    saveDevStore(devState);
    socketService.emitLocalEvent({
      type: 'inventory:updated',
      message: 'Development sample dataset restored to initial baseline.',
      timestamp: new Date().toISOString(),
    });
  },

  async getCompanies(): Promise<Company[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<Company[]>('/organisations/companies');
      return res.data;
    }
    return [...devState.companies];
  },

  async getLocations(companyId: string): Promise<Location[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<Location[] | { locations: Location[] }>('/organisation/locations', { params: { companyId } });
      const data = res.data;
      return Array.isArray(data) ? data : (data as { locations: Location[] }).locations || [];
    }
    return devState.locations.filter((l) => l.companyId === companyId);
  },

  async createLocation(
    payload: Omit<Location, 'id' | 'isActive'>,
  ): Promise<Location> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<Location>('/organisation/locations', payload);
      return res.data;
    }
    if (devState.locations.some((l) => l.code.toLowerCase() === payload.code.trim().toLowerCase())) {
      throw new Error(`Location code "${payload.code}" already exists.`);
    }
    const created: Location = {
      ...payload,
      id: `loc-${Date.now()}`,
      isActive: true,
    };
    devState.locations.push(created);
    const parentCompany = devState.companies.find((c) => c.id === payload.companyId);
    if (parentCompany) {
      parentCompany.activeLocationsCount = devState.locations.filter(
        (l) => l.companyId === payload.companyId && l.isActive,
      ).length;
    }
    appendAudit(devState, {
      companyId: payload.companyId,
      employeeId: 'emp-002',
      employeeName: 'Operations Admin',
      operation: `Registered ${payload.type === 'WAREHOUSE' ? 'warehouse' : 'retail location'} ${payload.code}`,
      module: 'ORGANISATIONS',
      locationId: created.id,
      transactionRef: payload.code,
      details: `${payload.name} (${payload.city}) added to organisation registry.`,
    });
    saveDevStore(devState);
    return created;
  },

  async getEmployees(companyId: string): Promise<Employee[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<Employee[] | { users: Employee[] }>('/organisation/users', { params: { companyId } });
      const data = res.data;
      return Array.isArray(data) ? data : (data as { users: Employee[] }).users || [];
    }
    return devState.employees.filter((e) => e.companyId === companyId);
  },

  async updateEmployeeRoleAndLocations(
    employeeId: string,
    role: Employee['role'],
    primaryLocationId: string,
    assignedLocationIds: string[],
  ): Promise<Employee> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.patch<Employee>(`/organisations/employees/${employeeId}`, {
        role,
        primaryLocationId,
        assignedLocationIds,
      });
      return res.data;
    }
    const emp = devState.employees.find((e) => e.id === employeeId);
    if (!emp) throw new Error('Employee record not found.');
    emp.role = role;
    emp.primaryLocationId = primaryLocationId;
    emp.assignedLocationIds = assignedLocationIds;
    appendAudit(devState, {
      companyId: emp.companyId,
      employeeId: 'emp-002',
      employeeName: 'Operations Admin',
      operation: `Updated role & location scope for ${emp.fullName}`,
      module: 'ORGANISATIONS',
      locationId: primaryLocationId,
      transactionRef: emp.employeeCode,
      details: `Role set to ${role} across ${assignedLocationIds.length} authorized location(s).`,
    });
    saveDevStore(devState);
    return { ...emp };
  },

  async getProducts(companyId: string): Promise<Product[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<Product[] | { products: Product[] }>('/items/products', { params: { companyId } });
      const data = res.data;
      return Array.isArray(data) ? data : (data as { products: Product[] }).products || [];
    }
    return devState.products.filter((p) => p.companyId === companyId);
  },

  async createProduct(input: {
    companyId: string;
    name: string;
    brand: string;
    category: ProductCategory;
    description: string;
    trackingRequirement: TrackingRequirement;
    imageUrl?: string;
    initialVariant: Omit<ProductVariant, 'id' | 'productId'>;
  }): Promise<Product> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<Product>('/items/products', input);
      return res.data;
    }
    const normalizedSku = input.initialVariant.sku.trim().toUpperCase();
    const duplicateSku = devState.products.some((p) =>
      p.variants.some((v) => v.sku.toUpperCase() === normalizedSku),
    );
    if (duplicateSku) {
      throw new Error(`Duplicate SKU rejected: "${normalizedSku}" is already assigned in the Product Registry.`);
    }

    const productId = `prod-${Date.now()}`;
    const now = new Date().toISOString();
    const created: Product = {
      id: productId,
      companyId: input.companyId,
      name: input.name.trim(),
      brand: input.brand.trim(),
      category: input.category,
      description: input.description.trim(),
      imageUrl: input.imageUrl,
      trackingRequirement: input.trackingRequirement,
      isActive: true,
      createdAt: now,
      updatedAt: now,
      variants: [
        {
          ...input.initialVariant,
          id: `var-${Date.now()}`,
          productId,
          sku: normalizedSku,
        },
      ],
    };
    devState.products.unshift(created);
    appendAudit(devState, {
      companyId: input.companyId,
      employeeId: 'emp-002',
      employeeName: 'Operations Admin',
      operation: 'Created product & initial variant',
      module: 'PRODUCTS',
      affectedProductName: created.name,
      affectedSku: normalizedSku,
      locationId: 'loc-cwh-01',
      transactionRef: normalizedSku,
      details: `Added ${created.name} (${created.category}, ${created.trackingRequirement}).`,
    });
    saveDevStore(devState);
    socketService.emitLocalEvent({
      type: 'inventory:updated',
      reference: normalizedSku,
      message: `Product ${created.name} registered.`,
      timestamp: now,
    });
    return created;
  },

  async addVariant(
    productId: string,
    variant: Omit<ProductVariant, 'id' | 'productId'>,
  ): Promise<Product> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<Product>(`/products/${productId}/variants`, variant);
      return res.data;
    }
    const normalizedSku = variant.sku.trim().toUpperCase();
    const duplicateSku = devState.products.some((p) =>
      p.variants.some((v) => v.sku.toUpperCase() === normalizedSku),
    );
    if (duplicateSku) {
      throw new Error(`Duplicate SKU rejected: "${normalizedSku}" already exists.`);
    }
    const product = devState.products.find((p) => p.id === productId);
    if (!product) throw new Error('Product not found.');
    product.variants.push({
      ...variant,
      id: `var-${Date.now()}`,
      productId,
      sku: normalizedSku,
    });
    product.updatedAt = new Date().toISOString();
    appendAudit(devState, {
      companyId: product.companyId,
      employeeId: 'emp-002',
      employeeName: 'Operations Admin',
      operation: 'Added product variant',
      module: 'PRODUCTS',
      affectedProductName: product.name,
      affectedSku: normalizedSku,
      locationId: 'loc-cwh-01',
      transactionRef: normalizedSku,
      details: `Added variant ${variant.color} ${variant.storage || ''} (${normalizedSku}).`,
    });
    saveDevStore(devState);
    return { ...product };
  },

  async updateProduct(
    productId: string,
    patch: Partial<Pick<Product, 'name' | 'brand' | 'category' | 'description' | 'isActive'>>,
  ): Promise<Product> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.patch<Product>(`/products/${productId}`, patch);
      return res.data;
    }
    const product = devState.products.find((p) => p.id === productId);
    if (!product) throw new Error('Product not found.');
    Object.assign(product, patch, { updatedAt: new Date().toISOString() });
    appendAudit(devState, {
      companyId: product.companyId,
      employeeId: 'emp-002',
      employeeName: 'Operations Admin',
      operation: 'Updated product metadata',
      module: 'PRODUCTS',
      affectedProductName: product.name,
      affectedSku: product.variants[0]?.sku,
      locationId: 'loc-cwh-01',
      transactionRef: product.id,
      details: `Updated product registry fields for ${product.name}.`,
    });
    saveDevStore(devState);
    return { ...product };
  },

  async getSerializedDevices(companyId: string): Promise<SerializedDevice[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<SerializedDevice[]>('/devices', { params: { companyId } });
      return res.data;
    }
    return devState.devices.filter((d) => d.companyId === companyId);
  },

  async registerSerializedDevice(input: {
    companyId: string;
    identifier: string;
    identifierType: 'IMEI' | 'SERIAL_NUMBER';
    productId: string;
    variantId: string;
    sku: string;
    locationId: string;
    condition: DeviceCondition;
    notes?: string;
  }): Promise<SerializedDevice> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<SerializedDevice>('/devices', input);
      return res.data;
    }
    const normalized = input.identifier.trim().toUpperCase();
    if (devState.devices.some((d) => d.identifier.toUpperCase() === normalized)) {
      throw new Error(`Duplicate ${input.identifierType} rejected: "${normalized}" is already registered.`);
    }
    const now = new Date().toISOString();
    const device: SerializedDevice = {
      id: `dev-${Date.now()}`,
      companyId: input.companyId,
      identifier: normalized,
      identifierType: input.identifierType,
      productId: input.productId,
      variantId: input.variantId,
      sku: input.sku,
      locationId: input.locationId,
      condition: input.condition,
      status:
        input.condition === 'FAULTY' || input.condition === 'DAMAGED'
          ? 'SERVICE_FAULTY'
          : input.condition === 'DEMO'
            ? 'RESERVED'
            : 'IN_STOCK',
      receivedAt: now,
      lastMovementAt: now,
      notes: input.notes,
    };
    devState.devices.unshift(device);
    saveDevStore(devState);
    return device;
  },

  async getInventoryBalances(companyId: string): Promise<InventoryBalance[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<InventoryBalance[]>('/inventory/balances', { params: { companyId } });
      return res.data;
    }
    return devState.balances.filter((b) => b.companyId === companyId);
  },

  async getStockMovements(companyId: string): Promise<StockMovement[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<StockMovement[]>('/ledger/movements', { params: { companyId } });
      return res.data;
    }
    return devState.movements.filter((m) => m.companyId === companyId);
  },

  async getPurchaseOrders(companyId: string): Promise<PurchaseOrder[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<PurchaseOrder[]>('/purchase-orders', { params: { companyId } });
      return res.data;
    }
    return devState.purchaseOrders.filter((po) => po.companyId === companyId);
  },

  async getReceivingRecords(companyId: string): Promise<ReceivingRecord[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<ReceivingRecord[]>('/receiving', { params: { companyId } });
      return res.data;
    }
    return devState.receivingRecords.filter((r) => r.companyId === companyId);
  },

  async submitReceiving(input: {
    companyId: string;
    poId: string;
    warehouseId: string;
    receivedByEmployeeId: string;
    receivedByEmployeeName: string;
    lines: ReceivingLineInput[];
    notes?: string;
  }): Promise<ReceivingRecord> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<ReceivingRecord>('/receiving', input);
      return res.data;
    }
    const po = devState.purchaseOrders.find((p) => p.id === input.poId);
    if (!po) throw new Error('Selected Purchase Order was not found.');

    // Validate against over-receiving and duplicate serial numbers
    for (const line of input.lines) {
      const poLine = po.lines.find((l) => l.id === line.poLineId);
      if (!poLine) throw new Error(`Invalid PO line reference for SKU ${line.sku}.`);
      const remaining = poLine.orderedQty - poLine.previouslyReceivedQty;
      const totalInbound = line.receivedQty + line.damagedQty;
      if (totalInbound <= 0) continue;
      if (totalInbound > remaining) {
        throw new Error(
          `Over-receiving rejected for ${line.sku}: attempted ${totalInbound} units, remaining PO quantity is ${remaining}.`,
        );
      }
      for (const sn of line.serialNumbers) {
        const norm = sn.trim().toUpperCase();
        if (norm && devState.devices.some((d) => d.identifier.toUpperCase() === norm)) {
          throw new Error(`Duplicate IMEI/Serial rejected: "${norm}" already exists in device registry.`);
        }
      }
    }

    const now = new Date().toISOString();
    const grnRef = `GRN-2026-${String(319 + devState.receivingRecords.length).padStart(4, '0')}`;
    const validLines = input.lines.filter((l) => l.receivedQty + l.damagedQty > 0);
    if (validLines.length === 0) {
      throw new Error('Enter at least one received or damaged quantity before submitting.');
    }

    for (const line of validLines) {
      const poLine = po.lines.find((l) => l.id === line.poLineId)!;
      poLine.previouslyReceivedQty += line.receivedQty + line.damagedQty;

      const product = devState.products.find((p) => p.id === line.productId);
      const variant = product?.variants.find((v) => v.id === line.variantId);
      const bal = getOrCreateBalance(
        devState,
        input.companyId,
        line.productId,
        line.variantId,
        line.sku,
        input.warehouseId,
        variant?.reorderLevel ?? 10,
      );

      bal.totalQty += line.receivedQty + line.damagedQty;
      if (line.condition === 'DEMO') {
        bal.demoQty += line.receivedQty;
        bal.damagedQty += line.damagedQty;
      } else if (line.condition === 'DAMAGED' || line.condition === 'FAULTY') {
        bal.damagedQty += line.receivedQty + line.damagedQty;
      } else {
        bal.availableQty += line.receivedQty;
        bal.damagedQty += line.damagedQty;
      }
      bal.updatedAt = now;

      line.serialNumbers.forEach((rawId) => {
        const identifier = rawId.trim().toUpperCase();
        if (!identifier) return;
        devState.devices.unshift({
          id: `dev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          companyId: input.companyId,
          identifier,
          identifierType:
            product?.trackingRequirement === 'SERIALIZED_IMEI' ? 'IMEI' : 'SERIAL_NUMBER',
          productId: line.productId,
          variantId: line.variantId,
          sku: line.sku,
          locationId: input.warehouseId,
          condition: line.condition,
          status:
            line.condition === 'DEMO'
              ? 'RESERVED'
              : line.condition === 'FAULTY' || line.condition === 'DAMAGED'
                ? 'SERVICE_FAULTY'
                : 'IN_STOCK',
          purchaseOrderRef: po.poNumber,
          receivedAt: now,
          lastMovementAt: now,
        });
      });

      devState.movements.unshift({
        id: `mov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        companyId: input.companyId,
        movementRef: `LED-2026-${4416 + devState.movements.length}`,
        productId: line.productId,
        variantId: line.variantId,
        sku: line.sku,
        locationId: input.warehouseId,
        movementType: 'GOODS_RECEIVED',
        quantityDelta: line.receivedQty + line.damagedQty,
        referenceId: grnRef,
        serialIdentifiers: line.serialNumbers.length > 0 ? line.serialNumbers : undefined,
        responsibleEmployeeId: input.receivedByEmployeeId,
        responsibleEmployeeName: input.receivedByEmployeeName,
        notes: `Received against ${po.poNumber} (${line.condition}; damaged: ${line.damagedQty}).`,
        timestamp: now,
      });

      appendAudit(devState, {
        companyId: input.companyId,
        employeeId: input.receivedByEmployeeId,
        employeeName: input.receivedByEmployeeName,
        operation: 'Posted inbound receiving transaction',
        module: 'RECEIVING',
        affectedProductName: product?.name,
        affectedSku: line.sku,
        locationId: input.warehouseId,
        transactionRef: grnRef,
        details: `PO ${po.poNumber}: +${line.receivedQty} ${line.condition}, ${line.damagedQty} damaged.`,
      });
    }

    const allDone = po.lines.every((l) => l.previouslyReceivedQty >= l.orderedQty);
    po.status = allDone ? 'COMPLETED' : 'PARTIALLY_RECEIVED';

    const record: ReceivingRecord = {
      id: `grn-${Date.now()}`,
      companyId: input.companyId,
      grnReference: grnRef,
      poId: po.id,
      poNumber: po.poNumber,
      warehouseId: input.warehouseId,
      receivedByEmployeeId: input.receivedByEmployeeId,
      receivedByEmployeeName: input.receivedByEmployeeName,
      receivedAt: now,
      lines: validLines,
      notes: input.notes,
    };
    devState.receivingRecords.unshift(record);
    saveDevStore(devState);

    socketService.emitLocalEvent({
      type: 'receiving:confirmed',
      locationId: input.warehouseId,
      reference: grnRef,
      message: `${grnRef} confirmed against ${po.poNumber}.`,
      timestamp: now,
    });
    return record;
  },

  async getTransfers(companyId: string): Promise<TransferOrder[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<TransferOrder[]>('/transfers', { params: { companyId } });
      return res.data;
    }
    return devState.transfers.filter((t) => t.companyId === companyId);
  },

  async createTransfer(input: {
    companyId: string;
    sourceLocationId: string;
    destinationLocationId: string;
    requestedByName: string;
    lines: Array<{
      productId: string;
      variantId: string;
      sku: string;
      requestedQty: number;
    }>;
  }): Promise<TransferOrder> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<TransferOrder>('/transfers', input);
      return res.data;
    }
    if (input.sourceLocationId === input.destinationLocationId) {
      throw new Error('Source and destination locations must be different.');
    }
    for (const line of input.lines) {
      const sourceBal = devState.balances.find(
        (b) => b.locationId === input.sourceLocationId && b.variantId === line.variantId,
      );
      if (!sourceBal || sourceBal.availableQty < line.requestedQty) {
        throw new Error(
          `Insufficient available stock at source for ${line.sku}. Available: ${sourceBal?.availableQty ?? 0}.`,
        );
      }
    }

    const now = new Date().toISOString();
    const transferRef = `TRF-2026-${String(200 + devState.transfers.length).padStart(4, '0')}`;
    const created: TransferOrder = {
      id: `trf-${Date.now()}`,
      companyId: input.companyId,
      transferRef,
      sourceLocationId: input.sourceLocationId,
      destinationLocationId: input.destinationLocationId,
      status: 'REQUESTED',
      requestedByName: input.requestedByName,
      createdAt: now,
      lines: input.lines.map((l, idx) => ({
        id: `trl-${Date.now()}-${idx}`,
        productId: l.productId,
        variantId: l.variantId,
        sku: l.sku,
        requestedQty: l.requestedQty,
        dispatchedQty: 0,
        receivedQty: 0,
        discrepancyQty: 0,
      })),
      timeline: [
        {
          status: 'REQUESTED',
          timestamp: now,
          actorName: input.requestedByName,
          note: 'Transfer request submitted for approval.',
        },
      ],
    };
    devState.transfers.unshift(created);
    appendAudit(devState, {
      companyId: input.companyId,
      employeeId: 'emp-002',
      employeeName: input.requestedByName,
      operation: 'Created stock transfer request',
      module: 'TRANSFERS',
      affectedSku: input.lines[0]?.sku,
      locationId: input.sourceLocationId,
      transactionRef: transferRef,
      details: `Requested transfer of ${input.lines.reduce((s, l) => s + l.requestedQty, 0)} unit(s).`,
    });
    saveDevStore(devState);
    return created;
  },

  async approveTransfer(transferId: string, actorName: string): Promise<TransferOrder> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<TransferOrder>(`/transfers/${transferId}/approve`);
      return res.data;
    }
    const trf = devState.transfers.find((t) => t.id === transferId);
    if (!trf) throw new Error('Transfer order not found.');
    if (trf.status !== 'REQUESTED') throw new Error('Only requested transfers can be approved.');
    const now = new Date().toISOString();
    trf.status = 'APPROVED';
    trf.approvedByName = actorName;
    trf.timeline.push({
      status: 'APPROVED',
      timestamp: now,
      actorName,
      note: 'Transfer approved for warehouse dispatch.',
    });
    saveDevStore(devState);
    return { ...trf };
  },

  async dispatchTransfer(transferId: string, actorName: string): Promise<TransferOrder> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<TransferOrder>(`/transfers/${transferId}/dispatch`);
      return res.data;
    }
    const trf = devState.transfers.find((t) => t.id === transferId);
    if (!trf) throw new Error('Transfer order not found.');
    if (trf.status !== 'APPROVED') throw new Error('Transfer must be approved prior to dispatch.');
    const now = new Date().toISOString();

    for (const line of trf.lines) {
      const srcBal = devState.balances.find(
        (b) => b.locationId === trf.sourceLocationId && b.variantId === line.variantId,
      );
      if (!srcBal || srcBal.availableQty < line.requestedQty) {
        throw new Error(`Insufficient stock at source for ${line.sku} during dispatch.`);
      }
      srcBal.availableQty -= line.requestedQty;
      srcBal.totalQty -= line.requestedQty;
      srcBal.updatedAt = now;

      const destBal = getOrCreateBalance(
        devState,
        trf.companyId,
        line.productId,
        line.variantId,
        line.sku,
        trf.destinationLocationId,
        srcBal.reorderLevel,
      );
      destBal.inTransitQty += line.requestedQty;
      destBal.updatedAt = now;

      line.dispatchedQty = line.requestedQty;

      devState.movements.unshift({
        id: `mov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        companyId: trf.companyId,
        movementRef: `LED-2026-${4416 + devState.movements.length}`,
        productId: line.productId,
        variantId: line.variantId,
        sku: line.sku,
        locationId: trf.sourceLocationId,
        movementType: 'TRANSFER',
        quantityDelta: -line.dispatchedQty,
        referenceId: trf.transferRef,
        responsibleEmployeeId: 'emp-001',
        responsibleEmployeeName: actorName,
        notes: `Dispatched to ${trf.destinationLocationId}; stock placed in transit.`,
        timestamp: now,
      });
    }

    trf.status = 'IN_TRANSIT';
    trf.dispatchedAt = now;
    trf.timeline.push({
      status: 'DISPATCHED',
      timestamp: now,
      actorName,
      note: 'Physical units dispatched from source.',
    });
    trf.timeline.push({
      status: 'IN_TRANSIT',
      timestamp: now,
      actorName,
      note: 'Stock visible in transit awaiting destination confirmation.',
    });
    appendAudit(devState, {
      companyId: trf.companyId,
      employeeId: 'emp-001',
      employeeName: actorName,
      operation: 'Dispatched inter-location transfer',
      module: 'TRANSFERS',
      affectedSku: trf.lines[0]?.sku,
      locationId: trf.sourceLocationId,
      transactionRef: trf.transferRef,
      details: `Transfer ${trf.transferRef} moved to In-Transit.`,
    });
    saveDevStore(devState);
    socketService.emitLocalEvent({
      type: 'transfer:dispatched',
      locationId: trf.destinationLocationId,
      reference: trf.transferRef,
      message: `${trf.transferRef} dispatched and in transit.`,
      timestamp: now,
    });
    return { ...trf };
  },

  async receiveTransfer(
    transferId: string,
    actorName: string,
    receipts: Array<{ lineId: string; receivedQty: number; discrepancyReason?: string }>,
  ): Promise<TransferOrder> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<TransferOrder>(`/transfers/${transferId}/receive`, { receipts });
      return res.data;
    }
    const trf = devState.transfers.find((t) => t.id === transferId);
    if (!trf) throw new Error('Transfer order not found.');
    if (trf.status !== 'IN_TRANSIT' && trf.status !== 'DISPATCHED') {
      throw new Error('Only in-transit transfers can be received.');
    }

    const now = new Date().toISOString();
    let hasDiscrepancy = false;

    for (const r of receipts) {
      const line = trf.lines.find((l) => l.id === r.lineId);
      if (!line) continue;
      if (r.receivedQty < 0 || r.receivedQty > line.dispatchedQty) {
        throw new Error(
          `Invalid received quantity for ${line.sku}: cannot exceed dispatched (${line.dispatchedQty}).`,
        );
      }
      line.receivedQty = r.receivedQty;
      line.discrepancyQty = line.dispatchedQty - r.receivedQty;
      line.discrepancyReason = r.discrepancyReason;
      if (line.discrepancyQty > 0) hasDiscrepancy = true;

      const destBal = getOrCreateBalance(
        devState,
        trf.companyId,
        line.productId,
        line.variantId,
        line.sku,
        trf.destinationLocationId,
        8,
      );
      destBal.inTransitQty = Math.max(0, destBal.inTransitQty - line.dispatchedQty);
      destBal.availableQty += line.receivedQty;
      destBal.totalQty += line.receivedQty;
      destBal.updatedAt = now;

      devState.movements.unshift({
        id: `mov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        companyId: trf.companyId,
        movementRef: `LED-2026-${4416 + devState.movements.length}`,
        productId: line.productId,
        variantId: line.variantId,
        sku: line.sku,
        locationId: trf.destinationLocationId,
        movementType: 'TRANSFER',
        quantityDelta: line.receivedQty,
        referenceId: trf.transferRef,
        responsibleEmployeeId: 'emp-003',
        responsibleEmployeeName: actorName,
        notes:
          line.discrepancyQty > 0
            ? `Partial receipt: Dispatched ${line.dispatchedQty}, Received ${line.receivedQty}, Discrepancy ${line.discrepancyQty}.`
            : `Full transfer receipt confirmed (${line.receivedQty} units).`,
        timestamp: now,
      });
    }

    trf.status = hasDiscrepancy ? 'PARTIALLY_RECEIVED' : 'COMPLETED';
    trf.receivedAt = now;
    trf.timeline.push({
      status: trf.status,
      timestamp: now,
      actorName,
      note: hasDiscrepancy
        ? 'Partial receipt recorded with explicit discrepancy flags.'
        : 'Full receipt confirmed and transfer completed.',
    });
    appendAudit(devState, {
      companyId: trf.companyId,
      employeeId: 'emp-003',
      employeeName: actorName,
      operation: hasDiscrepancy
        ? 'Confirmed partial transfer receipt with discrepancy'
        : 'Confirmed complete transfer receipt',
      module: 'TRANSFERS',
      affectedSku: trf.lines[0]?.sku,
      locationId: trf.destinationLocationId,
      transactionRef: trf.transferRef,
      details: hasDiscrepancy
        ? 'Discrepancy units excluded from destination available stock.'
        : 'All dispatched units confirmed at destination.',
    });
    saveDevStore(devState);
    socketService.emitLocalEvent({
      type: 'transfer:received',
      locationId: trf.destinationLocationId,
      reference: trf.transferRef,
      message: `${trf.transferRef} receipt confirmed (${trf.status}).`,
      timestamp: now,
    });
    return { ...trf };
  },

  async getStockCounts(companyId: string): Promise<StockCount[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<StockCount[]>('/stock-counts', { params: { companyId } });
      return res.data;
    }
    return devState.stockCounts.filter((c) => c.companyId === companyId);
  },

  async createStockCount(input: {
    companyId: string;
    locationId: string;
    assignedEmployeeId: string;
    assignedEmployeeName: string;
    scheduledDate: string;
    variantIds: string[];
  }): Promise<StockCount> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<StockCount>('/stock-counts', input);
      return res.data;
    }
    const countRef = `CNT-2026-${String(53 + devState.stockCounts.length).padStart(4, '0')}`;
    const lines = input.variantIds.map((vid, idx) => {
      const bal = devState.balances.find(
        (b) => b.locationId === input.locationId && b.variantId === vid,
      );
      const product = devState.products.find((p) => p.variants.some((v) => v.id === vid));
      const variant = product?.variants.find((v) => v.id === vid);
      return {
        id: `cntl-${Date.now()}-${idx}`,
        productId: product?.id ?? '',
        variantId: vid,
        sku: variant?.sku ?? '',
        systemQty: bal?.totalQty ?? 0,
        physicalQty: null,
        differenceQty: 0,
      };
    });

    const created: StockCount = {
      id: `cnt-${Date.now()}`,
      companyId: input.companyId,
      countRef,
      locationId: input.locationId,
      assignedEmployeeId: input.assignedEmployeeId,
      assignedEmployeeName: input.assignedEmployeeName,
      status: 'IN_PROGRESS',
      scheduledDate: input.scheduledDate,
      lines,
    };
    devState.stockCounts.unshift(created);
    saveDevStore(devState);
    return created;
  },

  async submitStockCount(
    countId: string,
    entries: Array<{ lineId: string; physicalQty: number; reason?: string }>,
  ): Promise<StockCount> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<StockCount>(`/stock-counts/${countId}/submit`, { entries });
      return res.data;
    }
    const count = devState.stockCounts.find((c) => c.id === countId);
    if (!count) throw new Error('Stock count record not found.');
    const now = new Date().toISOString();
    for (const e of entries) {
      const line = count.lines.find((l) => l.id === e.lineId);
      if (!line) continue;
      if (e.physicalQty < 0) throw new Error('Physical quantity cannot be negative.');
      line.physicalQty = e.physicalQty;
      line.differenceQty = e.physicalQty - line.systemQty;
      line.reason = e.reason;
    }
    count.status = 'PENDING_APPROVAL';
    count.submittedAt = now;
    appendAudit(devState, {
      companyId: count.companyId,
      employeeId: count.assignedEmployeeId,
      employeeName: count.assignedEmployeeName,
      operation: 'Submitted physical stock count for approval',
      module: 'STOCK_COUNTS',
      affectedSku: count.lines[0]?.sku,
      locationId: count.locationId,
      transactionRef: count.countRef,
      details: 'Unapproved count held in review state; balances remain unchanged until approval.',
    });
    saveDevStore(devState);
    socketService.emitLocalEvent({
      type: 'stockCount:updated',
      locationId: count.locationId,
      reference: count.countRef,
      message: `${count.countRef} submitted for supervisor approval.`,
      timestamp: now,
    });
    return { ...count };
  },

  async approveStockCount(
    countId: string,
    approverName: string,
    decision: 'APPROVED' | 'REJECTED',
  ): Promise<StockCount> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<StockCount>(`/stock-counts/${countId}/decision`, {
        decision,
      });
      return res.data;
    }
    const count = devState.stockCounts.find((c) => c.id === countId);
    if (!count) throw new Error('Stock count record not found.');
    if (count.status !== 'PENDING_APPROVAL') {
      throw new Error('Only pending counts can be approved or rejected.');
    }
    const now = new Date().toISOString();
    count.status = decision;
    count.approvedByName = approverName;
    count.approvedAt = now;

    if (decision === 'APPROVED') {
      for (const line of count.lines) {
        if (line.differenceQty === 0) continue;
        const bal = getOrCreateBalance(
          devState,
          count.companyId,
          line.productId,
          line.variantId,
          line.sku,
          count.locationId,
          8,
        );
        bal.totalQty = Math.max(0, bal.totalQty + line.differenceQty);
        bal.availableQty = Math.max(0, bal.availableQty + line.differenceQty);
        bal.updatedAt = now;

        devState.movements.unshift({
          id: `mov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          companyId: count.companyId,
          movementRef: `LED-2026-${4416 + devState.movements.length}`,
          productId: line.productId,
          variantId: line.variantId,
          sku: line.sku,
          locationId: count.locationId,
          movementType: 'STOCK_ADJUSTMENT',
          quantityDelta: line.differenceQty,
          referenceId: count.countRef,
          responsibleEmployeeId: 'emp-002',
          responsibleEmployeeName: approverName,
          notes: `Approved count variance (${line.reason || 'Physical verification adjustment'}).`,
          timestamp: now,
        });
      }
    }

    appendAudit(devState, {
      companyId: count.companyId,
      employeeId: 'emp-002',
      employeeName: approverName,
      operation:
        decision === 'APPROVED'
          ? 'Approved physical stock count & posted adjustments'
          : 'Rejected physical stock count submission',
      module: 'STOCK_COUNTS',
      affectedSku: count.lines[0]?.sku,
      locationId: count.locationId,
      transactionRef: count.countRef,
      details:
        decision === 'APPROVED'
          ? 'Variance adjustments posted to immutable stock ledger.'
          : 'Count rejected; recount required before adjustment.',
    });
    saveDevStore(devState);
    socketService.emitLocalEvent({
      type: 'stockCount:updated',
      locationId: count.locationId,
      reference: count.countRef,
      message: `${count.countRef} ${decision.toLowerCase()} by ${approverName}.`,
      timestamp: now,
    });
    return { ...count };
  },

  async getImportJobs(companyId: string): Promise<ImportJob[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<ImportJob[]>('/imports', { params: { companyId } });
      return res.data;
    }
    return devState.importJobs.filter((j) => j.companyId === companyId);
  },

  async submitImportJob(input: {
    companyId: string;
    fileName: string;
    fileFormat: 'CSV' | 'XLSX';
    idempotencyHash: string;
    targetEntity: ImportJob['targetEntity'];
    uploadedByName: string;
    rows: Array<Record<string, string>>;
  }): Promise<ImportJob> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<ImportJob>('/imports', input);
      return res.data;
    }

    const duplicateJob = devState.importJobs.find(
      (j) => j.idempotencyHash === input.idempotencyHash && j.targetEntity === input.targetEntity,
    );
    if (duplicateJob) {
      throw new Error(
        `Idempotency protection: file "${input.fileName}" (${input.idempotencyHash}) was already processed under job ${duplicateJob.jobRef}.`,
      );
    }

    const now = new Date().toISOString();
    const jobRef = `IMP-2026-${String(105 + devState.importJobs.length).padStart(4, '0')}`;
    const knownSkus = new Set(
      devState.products.flatMap((p) => p.variants.map((v) => v.sku.toUpperCase())),
    );
    const seenSkus = new Set<string>();
    const rowResults: ImportRowResult[] = [];

    let validRecords = 0;
    let invalidRecords = 0;
    let skippedRecords = 0;
    let correctedRecords = 0;

    input.rows.forEach((row, index) => {
      const rawSku = (row.sku || row.SKU || Object.values(row)[0] || '').trim();
      const normalizedSku = rawSku.toUpperCase();
      if (!normalizedSku) {
        invalidRecords += 1;
        rowResults.push({
          rowNumber: index + 1,
          sku: '(empty)',
          status: 'INVALID',
          message: 'Missing required SKU identifier.',
        });
        return;
      }
      if (seenSkus.has(normalizedSku)) {
        skippedRecords += 1;
        rowResults.push({
          rowNumber: index + 1,
          sku: normalizedSku,
          status: 'SKIPPED_DUPLICATE',
          message: 'Duplicate row within import file skipped.',
        });
        return;
      }
      seenSkus.add(normalizedSku);

      if (rawSku !== normalizedSku) {
        correctedRecords += 1;
      }

      if (input.targetEntity === 'OPENING_BALANCES' && !knownSkus.has(normalizedSku)) {
        invalidRecords += 1;
        rowResults.push({
          rowNumber: index + 1,
          sku: normalizedSku,
          status: 'FAILED',
          message: 'SKU not found in Product Registry.',
        });
        return;
      }

      validRecords += 1;
      rowResults.push({
        rowNumber: index + 1,
        sku: normalizedSku,
        status: rawSku !== normalizedSku ? 'CORRECTED' : 'PROCESSED',
        message: 'Validated and staged in import batch.',
      });
    });

    const job: ImportJob = {
      id: `imp-${Date.now()}`,
      companyId: input.companyId,
      jobRef,
      fileName: input.fileName,
      fileFormat: input.fileFormat,
      idempotencyHash: input.idempotencyHash,
      targetEntity: input.targetEntity,
      status: invalidRecords > 0 ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED',
      totalRecords: input.rows.length,
      validRecords,
      invalidRecords,
      skippedRecords,
      correctedRecords,
      processedRecords: validRecords,
      failedRecords: invalidRecords,
      progressPercent: 100,
      uploadedByName: input.uploadedByName,
      createdAt: now,
      completedAt: now,
      rowResults,
    };

    devState.importJobs.unshift(job);
    appendAudit(devState, {
      companyId: input.companyId,
      employeeId: 'emp-002',
      employeeName: input.uploadedByName,
      operation: `Processed data import batch (${job.fileFormat})`,
      module: 'IMPORTS',
      locationId: 'loc-cwh-01',
      transactionRef: jobRef,
      details: `${job.processedRecords}/${job.totalRecords} processed; ${job.invalidRecords} errors; ${job.skippedRecords} skipped duplicates.`,
    });
    saveDevStore(devState);
    socketService.emitLocalEvent({
      type: 'import:progress',
      reference: jobRef,
      message: `Import job ${jobRef} finished (${job.status}).`,
      timestamp: now,
    });
    return job;
  },

  async getServiceRecords(companyId: string): Promise<ServiceRecord[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<ServiceRecord[]>('/service-centre', { params: { companyId } });
      return res.data;
    }
    return devState.serviceRecords.filter((s) => s.companyId === companyId);
  },

  async registerServiceTicket(input: {
    companyId: string;
    identifier: string;
    originLocationId: string;
    serviceCentreName: string;
    reportedFault: string;
    reportedByName: string;
  }): Promise<ServiceRecord> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.post<ServiceRecord>('/service-centre', input);
      return res.data;
    }
    const norm = input.identifier.trim().toUpperCase();
    const device = devState.devices.find((d) => d.identifier.toUpperCase() === norm);
    if (!device) {
      throw new Error(`No serialized device found matching IMEI/Serial "${norm}".`);
    }
    const existingActive = devState.serviceRecords.find(
      (s) =>
        s.deviceId === device.id &&
        s.status !== 'RETURNED' &&
        s.status !== 'UNREPAIRABLE',
    );
    if (existingActive) {
      throw new Error(`Device "${norm}" already has active ticket ${existingActive.ticketRef}.`);
    }

    const now = new Date().toISOString();
    // Isolate device from normal available inventory
    if (device.status === 'IN_STOCK') {
      const bal = devState.balances.find(
        (b) => b.locationId === device.locationId && b.variantId === device.variantId,
      );
      if (bal && bal.availableQty > 0) {
        bal.availableQty -= 1;
        bal.damagedQty += 1;
        bal.updatedAt = now;
      }
    }
    device.condition = 'FAULTY';
    device.status = 'SERVICE_FAULTY';
    device.lastMovementAt = now;

    const ticketRef = `SRV-2026-${String(83 + devState.serviceRecords.length).padStart(4, '0')}`;
    const created: ServiceRecord = {
      id: `srv-${Date.now()}`,
      companyId: input.companyId,
      ticketRef,
      deviceId: device.id,
      identifier: device.identifier,
      productId: device.productId,
      variantId: device.variantId,
      sku: device.sku,
      originLocationId: input.originLocationId,
      serviceCentreName: input.serviceCentreName,
      reportedFault: input.reportedFault.trim(),
      status: 'REPORTED',
      createdAt: now,
      history: [
        {
          status: 'REPORTED',
          timestamp: now,
          updatedBy: input.reportedByName,
          note: 'Fault logged and unit isolated from available saleable stock.',
        },
      ],
    };
    devState.serviceRecords.unshift(created);
    appendAudit(devState, {
      companyId: input.companyId,
      employeeId: 'emp-006',
      employeeName: input.reportedByName,
      operation: 'Registered faulty device in Service Centre',
      module: 'SERVICE_CENTRE',
      affectedSku: device.sku,
      locationId: input.originLocationId,
      transactionRef: ticketRef,
      details: `Device ${device.identifier} quarantined from available inventory.`,
    });
    saveDevStore(devState);
    socketService.emitLocalEvent({
      type: 'service:updated',
      locationId: input.originLocationId,
      reference: ticketRef,
      message: `Fault ticket ${ticketRef} logged.`,
      timestamp: now,
    });
    return created;
  },

  async updateServiceStatus(
    ticketId: string,
    nextStatus: ServiceStatus,
    actorName: string,
    note: string,
    finalCondition?: DeviceCondition,
  ): Promise<ServiceRecord> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.patch<ServiceRecord>(`/service-centre/${ticketId}/status`, {
        status: nextStatus,
        note,
        finalCondition,
      });
      return res.data;
    }
    const ticket = devState.serviceRecords.find((s) => s.id === ticketId);
    if (!ticket) throw new Error('Service record not found.');
    const now = new Date().toISOString();
    ticket.status = nextStatus;
    if (nextStatus === 'SENT' && !ticket.dispatchDate) {
      ticket.dispatchDate = now.slice(0, 10);
    }
    if (nextStatus === 'RETURNED') {
      ticket.returnDate = now.slice(0, 10);
      ticket.finalCondition = finalCondition ?? 'OPEN_BOX';
      const device = devState.devices.find((d) => d.id === ticket.deviceId);
      if (device) {
        device.condition = ticket.finalCondition;
        device.status = ticket.finalCondition === 'FAULTY' ? 'SERVICE_FAULTY' : 'IN_STOCK';
        device.lastMovementAt = now;
      }
      const bal = devState.balances.find(
        (b) => b.locationId === ticket.originLocationId && b.variantId === ticket.variantId,
      );
      if (bal && ticket.finalCondition !== 'FAULTY') {
        bal.damagedQty = Math.max(0, bal.damagedQty - 1);
        bal.availableQty += 1;
        bal.updatedAt = now;
      }
      devState.movements.unshift({
        id: `mov-${Date.now()}`,
        companyId: ticket.companyId,
        movementRef: `LED-2026-${4416 + devState.movements.length}`,
        productId: ticket.productId,
        variantId: ticket.variantId,
        sku: ticket.sku,
        locationId: ticket.originLocationId,
        movementType: 'SERVICE_RETURN',
        quantityDelta: 1,
        referenceId: ticket.ticketRef,
        serialIdentifiers: [ticket.identifier],
        responsibleEmployeeId: 'emp-006',
        responsibleEmployeeName: actorName,
        notes: `Returned from ${ticket.serviceCentreName} as ${ticket.finalCondition}.`,
        timestamp: now,
      });
    }
    if (nextStatus === 'SENT') {
      devState.movements.unshift({
        id: `mov-${Date.now()}`,
        companyId: ticket.companyId,
        movementRef: `LED-2026-${4416 + devState.movements.length}`,
        productId: ticket.productId,
        variantId: ticket.variantId,
        sku: ticket.sku,
        locationId: ticket.originLocationId,
        movementType: 'SERVICE_DISPATCH',
        quantityDelta: -1,
        referenceId: ticket.ticketRef,
        serialIdentifiers: [ticket.identifier],
        responsibleEmployeeId: 'emp-006',
        responsibleEmployeeName: actorName,
        notes: `Dispatched to ${ticket.serviceCentreName}.`,
        timestamp: now,
      });
    }

    ticket.history.push({
      status: nextStatus,
      timestamp: now,
      updatedBy: actorName,
      note: note || `Status updated to ${nextStatus}.`,
    });
    saveDevStore(devState);
    socketService.emitLocalEvent({
      type: 'service:updated',
      locationId: ticket.originLocationId,
      reference: ticket.ticketRef,
      message: `${ticket.ticketRef} transitioned to ${nextStatus}.`,
      timestamp: now,
    });
    return { ...ticket };
  },

  async getActivities(companyId: string): Promise<AuditActivity[]> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const res = await apiClient.get<AuditActivity[]>('/audit-logs', { params: { companyId } });
      return res.data;
    }
    return devState.activities.filter((a) => a.companyId === companyId);
  },

  async getNotifications(): Promise<NotificationItem[]> {
    return [...devState.notifications];
  },

  async markNotificationRead(notificationId: string): Promise<NotificationItem[]> {
    devState.notifications = devState.notifications.map((n) =>
      n.id === notificationId ? { ...n, read: true } : n,
    );
    saveDevStore(devState);
    return [...devState.notifications];
  },

  async markAllNotificationsRead(): Promise<NotificationItem[]> {
    devState.notifications = devState.notifications.map((n) => ({ ...n, read: true }));
    saveDevStore(devState);
    return [...devState.notifications];
  },
};
