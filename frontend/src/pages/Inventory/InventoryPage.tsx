import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BookOpen, Boxes, Lock, Search } from 'lucide-react';
import {
  useInventoryBalances,
  useLocations,
  useProducts,
  useSerializedDevices,
  useStockMovements,
} from '../../hooks/useInventoryData';
import { useAppContext } from '../../context/AppContext';
import { getDashboardTier, getPermittedLocations } from '../../auth/rbac';
import type { InventoryBalance, StockMovement } from '../../types/inventory';
import { DataTable, ColumnDef } from '../../components/common/DataTable';
import { ModuleVisualBanner } from '../../components/common/MediaAssets';
import { ProductThumbnail } from '../../components/common/ProductThumbnail';
import { StatusTag } from '../../components/common/StatusTag';
import { Modal } from '../../components/common/Modal';
import { PageHeader } from '../../components/common/StateViews';
import { MEDIA_ASSETS } from '../../data/sampleData';
import { formatDateTime, formatNumber } from '../../utils/formatters';

interface AggregatedProductStock {
  variantId: string;
  productId: string;
  sku: string;
  totalQty: number;
  availableQty: number;
  reservedQty: number;
  damagedQty: number;
  inTransitQty: number;
  demoQty: number;
  locationsCount: number;
  hasLowStock: boolean;
}

export const InventoryPage: React.FC = () => {
  const { activeLocationId, session } = useAppContext();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');

  const { data: products = [] } = useProducts();
  const { data: allLocations = [] } = useLocations();
  const tier = getDashboardTier(session?.user.role);
  const locations = useMemo(
    () => (tier === 'ADMIN' ? allLocations : getPermittedLocations(session, allLocations)),
    [tier, allLocations, session],
  );
  const permittedLocationIds = useMemo(
    () => new Set(locations.map((l) => l.id)),
    [locations],
  );
  const [locationFilter, setLocationFilter] = useState<string>(
    activeLocationId === 'ALL' ? 'ALL' : activeLocationId,
  );
  const { data: allBalances = [], isLoading: loadingBalances } = useInventoryBalances(locationFilter);
  const { data: allMovements = [], isLoading: loadingMovements } = useStockMovements();
  const { data: devices = [] } = useSerializedDevices();

  const balances = useMemo(
    () =>
      tier === 'ADMIN'
        ? allBalances
        : allBalances.filter((b) => permittedLocationIds.has(b.locationId)),
    [tier, allBalances, permittedLocationIds],
  );
  const movements = useMemo(
    () =>
      tier === 'ADMIN'
        ? allMovements
        : allMovements.filter((m) => permittedLocationIds.has(m.locationId)),
    [tier, allMovements, permittedLocationIds],
  );

  const [viewMode, setViewMode] = useState<'PRODUCT' | 'LOCATION' | 'LEDGER'>(
    tabParam === 'ledger' ? 'LEDGER' : 'PRODUCT',
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [movementTypeFilter, setMovementTypeFilter] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [inspectedVariantId, setInspectedVariantId] = useState<string | null>(null);
  const [inspectedMovement, setInspectedMovement] = useState<StockMovement | null>(null);

  useEffect(() => {
    setLocationFilter(activeLocationId);
  }, [activeLocationId]);

  useEffect(() => {
    if (tabParam === 'ledger') {
      setViewMode('LEDGER');
    } else if (viewMode === 'LEDGER' && !tabParam) {
      setViewMode('PRODUCT');
    }
  }, [tabParam]);

  const effectiveLocation = locationFilter;

  const getProduct = (id: string) => products.find((p) => p.id === id);
  const locationName = (id: string) =>
    locations.find((l) => l.id === id)?.name.replace(' (Sample)', '') || id;

  // Match IMEI search to variant IDs
  const imeiMatchedVariantIds = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return new Set<string>();
    return new Set(
      devices
        .filter((d) => d.identifier.toLowerCase().includes(q))
        .map((d) => d.variantId),
    );
  }, [devices, searchTerm]);

  const filteredLocationBalances = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return balances.filter((b) => {
      if (effectiveLocation !== 'ALL' && b.locationId !== effectiveLocation) return false;
      const prod = getProduct(b.productId);
      if (categoryFilter !== 'ALL' && prod?.category !== categoryFilter) return false;
      if (statusFilter === 'LOW_STOCK' && b.availableQty > b.reorderLevel) return false;
      if (statusFilter === 'HAS_DAMAGED' && b.damagedQty === 0) return false;
      if (statusFilter === 'IN_TRANSIT' && b.inTransitQty === 0) return false;
      if (!q) return true;
      return (
        b.sku.toLowerCase().includes(q) ||
        (prod?.name.toLowerCase().includes(q) ?? false) ||
        imeiMatchedVariantIds.has(b.variantId)
      );
    });
  }, [balances, effectiveLocation, categoryFilter, statusFilter, searchTerm, products, imeiMatchedVariantIds]);

  const summaryStats = useMemo(() => {
    return {
      total: filteredLocationBalances.reduce((s, b) => s + b.totalQty, 0),
      available: filteredLocationBalances.reduce((s, b) => s + b.availableQty, 0),
      reserved: filteredLocationBalances.reduce((s, b) => s + b.reservedQty, 0),
      demo: filteredLocationBalances.reduce((s, b) => s + b.demoQty, 0),
      inTransit: filteredLocationBalances.reduce((s, b) => s + b.inTransitQty, 0),
      damaged: filteredLocationBalances.reduce((s, b) => s + b.damagedQty, 0),
    };
  }, [filteredLocationBalances]);

  const aggregatedProducts = useMemo<AggregatedProductStock[]>(() => {
    const map = new Map<string, AggregatedProductStock>();
    filteredLocationBalances.forEach((b) => {
      const existing = map.get(b.variantId) || {
        variantId: b.variantId,
        productId: b.productId,
        sku: b.sku,
        totalQty: 0,
        availableQty: 0,
        reservedQty: 0,
        damagedQty: 0,
        inTransitQty: 0,
        demoQty: 0,
        locationsCount: 0,
        hasLowStock: false,
      };
      existing.totalQty += b.totalQty;
      existing.availableQty += b.availableQty;
      existing.reservedQty += b.reservedQty;
      existing.damagedQty += b.damagedQty;
      existing.inTransitQty += b.inTransitQty;
      existing.demoQty += b.demoQty;
      existing.locationsCount += 1;
      if (b.availableQty <= b.reorderLevel) existing.hasLowStock = true;
      map.set(b.variantId, existing);
    });
    return Array.from(map.values());
  }, [filteredLocationBalances]);

  const filteredMovements = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return movements.filter((m) => {
      if (effectiveLocation !== 'ALL' && m.locationId !== effectiveLocation) return false;
      if (movementTypeFilter !== 'ALL' && m.movementType !== movementTypeFilter) return false;
      if (dateFrom && m.timestamp.slice(0, 10) < dateFrom) return false;
      if (dateTo && m.timestamp.slice(0, 10) > dateTo) return false;
      const prod = getProduct(m.productId);
      if (categoryFilter !== 'ALL' && prod?.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        m.movementRef.toLowerCase().includes(q) ||
        m.referenceId.toLowerCase().includes(q) ||
        m.sku.toLowerCase().includes(q) ||
        (prod?.name.toLowerCase().includes(q) ?? false) ||
        (m.serialIdentifiers?.some((s) => s.toLowerCase().includes(q)) ?? false)
      );
    });
  }, [movements, effectiveLocation, movementTypeFilter, dateFrom, dateTo, categoryFilter, searchTerm, products]);

  const switchMode = (next: 'PRODUCT' | 'LOCATION' | 'LEDGER') => {
    setViewMode(next);
    if (next === 'LEDGER') {
      setSearchParams({ tab: 'ledger' });
    } else {
      setSearchParams({});
    }
  };

  const productColumns: ColumnDef<AggregatedProductStock>[] = [
    {
      key: 'product',
      header: 'Product & SKU',
      sortValue: (r) => getProduct(r.productId)?.name || r.sku,
      render: (r) => {
        const p = getProduct(r.productId);
        return (
          <div className="flex items-center gap-3">
            <ProductThumbnail
              src={p?.imageUrl}
              alt={p?.name || r.sku}
              category={p?.category || 'Accessories'}
              size="sm"
            />
            <div className="min-w-0">
              <p className="truncate font-semibold text-[#20232C]">{p?.name || r.productId}</p>
              <p className="font-mono text-xs text-[#5B635E]">{r.sku}</p>
            </div>
          </div>
        );
      },
    },
    {
      key: 'locations',
      header: 'Locations',
      align: 'right',
      sortValue: (r) => r.locationsCount,
      render: (r) => <span className="font-mono tabular-nums">{r.locationsCount}</span>,
    },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      sortValue: (r) => r.totalQty,
      render: (r) => <span className="font-mono font-semibold tabular-nums">{formatNumber(r.totalQty)}</span>,
    },
    {
      key: 'available',
      header: 'Available',
      align: 'right',
      sortValue: (r) => r.availableQty,
      render: (r) => (
        <span className="font-mono font-semibold tabular-nums text-[#176B52]">
          {formatNumber(r.availableQty)}
        </span>
      ),
    },
    {
      key: 'reserved',
      header: 'Reserved',
      align: 'right',
      sortValue: (r) => r.reservedQty,
      render: (r) => <span className="font-mono tabular-nums">{formatNumber(r.reservedQty)}</span>,
    },
    {
      key: 'demo',
      header: 'Demo Stock',
      align: 'right',
      sortValue: (r) => r.demoQty,
      render: (r) => <span className="font-mono tabular-nums text-[#5946B8]">{formatNumber(r.demoQty)}</span>,
    },
    {
      key: 'damaged',
      header: 'Damaged',
      align: 'right',
      sortValue: (r) => r.damagedQty,
      render: (r) => (
        <span className={`font-mono tabular-nums ${r.damagedQty > 0 ? 'font-semibold text-[#AD2F31]' : 'text-[#5B635E]'}`}>
          {formatNumber(r.damagedQty)}
        </span>
      ),
    },
    {
      key: 'transit',
      header: 'In Transit',
      align: 'right',
      sortValue: (r) => r.inTransitQty,
      render: (r) => <span className="font-mono tabular-nums text-[#2442B0]">{formatNumber(r.inTransitQty)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusTag label={r.hasLowStock ? 'LOW_STOCK' : 'IN_STOCK'} />,
    },
  ];

  const locationColumns: ColumnDef<InventoryBalance>[] = [
    {
      key: 'location',
      header: 'Location',
      sortValue: (b) => locationName(b.locationId),
      render: (b) => (
        <div>
          <p className="font-medium text-[#20232C]">{locationName(b.locationId)}</p>
          <p className="font-mono text-xs text-[#5B635E]">
            {locations.find((l) => l.id === b.locationId)?.code}
          </p>
        </div>
      ),
    },
    {
      key: 'product',
      header: 'Product & SKU',
      sortValue: (b) => b.sku,
      render: (b) => (
        <div>
          <p className="font-medium text-[#20232C]">{getProduct(b.productId)?.name || b.productId}</p>
          <p className="font-mono text-xs text-[#5B635E]">{b.sku}</p>
        </div>
      ),
    },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      sortValue: (b) => b.totalQty,
      render: (b) => <span className="font-mono font-semibold tabular-nums">{b.totalQty}</span>,
    },
    {
      key: 'available',
      header: 'Available',
      align: 'right',
      sortValue: (b) => b.availableQty,
      render: (b) => <span className="font-mono font-semibold tabular-nums text-[#176B52]">{b.availableQty}</span>,
    },
    {
      key: 'reserved',
      header: 'Reserved',
      align: 'right',
      sortValue: (b) => b.reservedQty,
      render: (b) => <span className="font-mono tabular-nums">{b.reservedQty}</span>,
    },
    {
      key: 'demo',
      header: 'Demo Stock',
      align: 'right',
      sortValue: (b) => b.demoQty,
      render: (b) => <span className="font-mono tabular-nums text-[#5946B8]">{b.demoQty}</span>,
    },
    {
      key: 'damaged',
      header: 'Damaged',
      align: 'right',
      sortValue: (b) => b.damagedQty,
      render: (b) => (
        <span className={`font-mono tabular-nums ${b.damagedQty > 0 ? 'font-semibold text-[#AD2F31]' : ''}`}>
          {b.damagedQty}
        </span>
      ),
    },
    {
      key: 'transit',
      header: 'In Transit',
      align: 'right',
      sortValue: (b) => b.inTransitQty,
      render: (b) => <span className="font-mono tabular-nums text-[#2442B0]">{b.inTransitQty}</span>,
    },
    {
      key: 'health',
      header: 'Threshold',
      render: (b) => (
        <StatusTag label={b.availableQty <= b.reorderLevel ? 'LOW_STOCK' : 'IN_STOCK'} />
      ),
    },
  ];

  const ledgerColumns: ColumnDef<StockMovement>[] = [
    {
      key: 'ref',
      header: 'Transaction ID',
      sortValue: (m) => m.movementRef,
      render: (m) => <span className="font-mono font-semibold text-[#20232C]">{m.movementRef}</span>,
    },
    {
      key: 'product',
      header: 'Product & SKU',
      sortValue: (m) => m.sku,
      render: (m) => (
        <div>
          <p className="font-medium text-[#20232C]">{getProduct(m.productId)?.name || m.productId}</p>
          <p className="font-mono text-xs text-[#5B635E]">{m.sku}</p>
        </div>
      ),
    },
    {
      key: 'location',
      header: 'Facility & Context',
      sortValue: (m) => locationName(m.locationId),
      render: (m) => (
        <div>
          <p className="font-medium text-[#20232C]">{locationName(m.locationId)}</p>
          {m.notes && (
            <p className="max-w-[220px] truncate text-xs text-[#5B635E]" title={m.notes}>
              {m.notes}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Movement Type',
      sortValue: (m) => m.movementType,
      render: (m) => <StatusTag label={m.movementType} />,
    },
    {
      key: 'qty',
      header: 'Quantity',
      align: 'right',
      sortValue: (m) => m.quantityDelta,
      render: (m) => (
        <span
          className={`font-mono font-semibold tabular-nums ${
            m.quantityDelta >= 0 ? 'text-[#176B52]' : 'text-[#AD2F31]'
          }`}
        >
          {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
        </span>
      ),
    },
    {
      key: 'txRef',
      header: 'Reference ID',
      sortValue: (m) => m.referenceId,
      render: (m) => <span className="font-mono text-[#3457D5]">{m.referenceId}</span>,
    },
    {
      key: 'employee',
      header: 'Responsible Employee',
      sortValue: (m) => m.responsibleEmployeeName,
      render: (m) => <span>{m.responsibleEmployeeName}</span>,
    },
    {
      key: 'timestamp',
      header: 'Timestamp',
      sortValue: (m) => m.timestamp,
      render: (m) => (
        <span className="font-mono text-xs text-[#5B635E]">
          {formatDateTime(m.timestamp)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={viewMode === 'LEDGER' ? 'Immutable Audit Ledger' : 'Inventory Control'}
        title={viewMode === 'LEDGER' ? 'Stock Movement Ledger' : 'Inventory Control & Stock Ledger'}
        icon={
          viewMode === 'LEDGER' ? (
            <BookOpen className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Boxes className="h-5 w-5" aria-hidden="true" />
          )
        }
        accentHex={viewMode === 'LEDGER' ? '#5946B8' : '#3457D5'}
        subtitle="Transaction-derived balances across all locations. Direct stock editing is disabled; use Receiving, Transfers, or Approved Stock Counts."
        actions={
          <div className="inline-flex items-center gap-1.5 rounded-md border border-[#3457D5]/30 bg-[#3457D5]/8 px-3 py-1.5 text-xs font-medium text-[#2442B0]">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Ledger Immutable</span>
          </div>
        }
      />

      <ModuleVisualBanner
        imageSrc={MEDIA_ASSETS.warehouse.shelvingRacks}
        imageAlt="Organized high-density electronics stockroom shelving racks"
        eyebrow={viewMode === 'LEDGER' ? 'Immutable Ledger' : 'Bin & Facility Storage'}
        title={
          viewMode === 'LEDGER'
            ? 'Transaction-Driven Stock Ledger Accounting'
            : 'Organized Warehouse Shelves & Branch Stock Pools'
        }
        description="Every physical unit across Zenmark DigitalΓÇÖs central hub and eight retail branches is segmented into Available Saleable, Reserved, Demo Stock, In-Transit, and Damaged custody pools."
        accentHex={viewMode === 'LEDGER' ? '#5946B8' : '#3457D5'}
        metrics={[
          { label: 'Active SKU-Location Rows', value: formatNumber(filteredLocationBalances.length), accentClass: 'text-[#3457D5]' },
          { label: 'Unique SKUs in Scope', value: formatNumber(aggregatedProducts.length), accentClass: 'text-[#5946B8]' },
          { label: 'Ledger Postings', value: formatNumber(filteredMovements.length), accentClass: 'text-[#20232C]' },
        ]}
      />

      {/* Scoped Summary Strip (6 Distinct Stock States) */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 py-3">
          <p className="text-xs text-[#5B635E]">Physical On-Hand</p>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#20232C]">
            {formatNumber(summaryStats.total)}
          </p>
        </div>
        <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 py-3">
          <p className="text-xs text-[#5B635E]">Available Saleable</p>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#176B52]">
            {formatNumber(summaryStats.available)}
          </p>
        </div>
        <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 py-3">
          <p className="text-xs text-[#5B635E]">Reserved</p>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#7A590D]">
            {formatNumber(summaryStats.reserved)}
          </p>
        </div>
        <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 py-3">
          <p className="text-xs text-[#5B635E]">Demo Stock</p>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#5946B8]">
            {formatNumber(summaryStats.demo)}
          </p>
        </div>
        <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 py-3">
          <p className="text-xs text-[#5B635E]">In-Transit Stock</p>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#3457D5]">
            {formatNumber(summaryStats.inTransit)}
          </p>
        </div>
        <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 py-3">
          <p className="text-xs text-[#5B635E]">Damaged / Faulty</p>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#AD2F31]">
            {formatNumber(summaryStats.damaged)}
          </p>
        </div>
      </section>

      {/* View Toggle & Filters */}
      <div className="flex flex-col gap-3 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-md border border-[#DDDCD2] bg-[#F5F2EA] p-1">
            {(
              [
                { id: 'PRODUCT', label: 'A. Product View' },
                { id: 'LOCATION', label: 'B. Location View' },
                { id: 'LEDGER', label: 'Stock Ledger' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => switchMode(tab.id)}
                className={`rounded-sm px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === tab.id
                    ? 'bg-[#3457D5] text-[#FCFBF8]'
                    : 'text-[#5B635E] hover:text-[#20232C]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-auto">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#69716B]" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search product, SKU, IMEI, ref..."
                className="h-9 w-full sm:w-56 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] pr-3 pl-8 text-xs text-[#20232C] placeholder:text-[#69716B] focus:border-[#3457D5] focus:bg-[#FCFBF8] focus:outline-none"
              />
            </div>

            {locations.length > 1 || tier === 'ADMIN' ? (
              <select
                aria-label="Filter by location"
                value={locationFilter}
                onChange={(e) => setLocationFilter(e.target.value)}
                className="h-9 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#3457D5] focus:outline-none"
              >
                <option value="ALL">
                  {tier === 'ADMIN' ? 'All Locations' : `All Assigned (${locations.length})`}
                </option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} ┬╖ {l.name.replace(' (Sample)', '')}
                  </option>
                ))}
              </select>
            ) : null}

            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="h-9 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#3457D5] focus:outline-none"
            >
              <option value="ALL">All Categories</option>
              <option value="Smartphones">Smartphones</option>
              <option value="Laptops">Laptops</option>
              <option value="Televisions">Televisions</option>
              <option value="Accessories">Accessories</option>
            </select>

            {viewMode !== 'LEDGER' ? (
              <select
                aria-label="Filter by stock status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-9 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#3457D5] focus:outline-none"
              >
                <option value="ALL">All Stock States</option>
                <option value="LOW_STOCK">Low Stock Only</option>
                <option value="HAS_DAMAGED">Has Damaged Units</option>
                <option value="IN_TRANSIT">Has In-Transit Stock</option>
              </select>
            ) : (
              <>
                <select
                  aria-label="Filter by movement type"
                  value={movementTypeFilter}
                  onChange={(e) => setMovementTypeFilter(e.target.value)}
                  className="h-9 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#3457D5] focus:outline-none"
                >
                  <option value="ALL">All Movement Types</option>
                  <option value="GOODS_RECEIVED">Goods Received</option>
                  <option value="GOODS_DISPATCHED">Goods Dispatched</option>
                  <option value="TRANSFER">Transfer</option>
                  <option value="STOCK_ADJUSTMENT">Stock Adjustment</option>
                  <option value="RETURN">Return</option>
                  <option value="SERVICE_DISPATCH">Service Dispatch</option>
                  <option value="SERVICE_RETURN">Service Return</option>
                </select>
                <input
                  type="date"
                  aria-label="Filter movements from date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="h-9 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-2.5 font-mono text-xs text-[#20232C] focus:border-[#3457D5] focus:outline-none"
                />
                <input
                  type="date"
                  aria-label="Filter movements to date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="h-9 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-2.5 font-mono text-xs text-[#20232C] focus:border-[#3457D5] focus:outline-none"
                />
              </>
            )}

            {(searchTerm ||
              locationFilter !== 'ALL' ||
              categoryFilter !== 'ALL' ||
              statusFilter !== 'ALL' ||
              movementTypeFilter !== 'ALL' ||
              dateFrom ||
              dateTo) && (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setLocationFilter('ALL');
                  setCategoryFilter('ALL');
                  setStatusFilter('ALL');
                  setMovementTypeFilter('ALL');
                  setDateFrom('');
                  setDateTo('');
                }}
                className="h-9 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-3 text-xs font-medium text-[#5B635E] hover:bg-[#F5F2EA] hover:text-[#20232C]"
              >
                Reset Filters
              </button>
            )}
          </div>
        </div>
      </div>

      {viewMode === 'PRODUCT' && (
        <DataTable
          data={aggregatedProducts}
          columns={productColumns}
          keyExtractor={(r) => r.variantId}
          onRowClick={(r) => setInspectedVariantId(r.variantId)}
          isLoading={loadingBalances}
          emptyTitle="No inventory records match filter"
          emptyDescription="Adjust location or stock state filters to view product balances."
        />
      )}

      {viewMode === 'LOCATION' && (
        <DataTable
          data={filteredLocationBalances}
          columns={locationColumns}
          keyExtractor={(b) => b.id}
          onRowClick={(b) => setInspectedVariantId(b.variantId)}
          isLoading={loadingBalances}
          emptyTitle="No location balances match filter"
          emptyDescription="Adjust location or category filters to view facility stock."
        />
      )}

      {viewMode === 'LEDGER' && (
        <DataTable
          data={filteredMovements}
          columns={ledgerColumns}
          keyExtractor={(m) => m.id}
          onRowClick={(m) => setInspectedMovement(m)}
          isLoading={loadingMovements}
          emptyTitle="No stock ledger entries found"
          emptyDescription="Transactions from Receiving, Transfers, Approved Counts, and Service Centre appear here immutably."
        />
      )}

      {/* Location-wise Balance & Movement Modal */}
      <Modal
        open={Boolean(inspectedVariantId)}
        onClose={() => setInspectedVariantId(null)}
        title="Location-Wise Balances & Movement History"
        subtitle={
          inspectedVariantId
            ? `${
                balances.find((b) => b.variantId === inspectedVariantId)?.sku || ''
              } ┬╖ Read-only operational snapshot`
            : undefined
        }
        size="xl"
      >
        {inspectedVariantId && (
          <div className="space-y-5 text-xs">
            <div>
              <h3 className="mb-2 font-semibold text-[#20232C]">Facility Breakdown</h3>
              <div className="overflow-x-auto rounded-md border border-[#DDDCD2]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#DDDCD2] bg-[#F5F2EA] text-xs font-semibold text-[#5B635E]">
                    <tr>
                      <th className="px-3 py-2.5">Location</th>
                      <th className="px-3 py-2.5 text-right">Total</th>
                      <th className="px-3 py-2.5 text-right">Available</th>
                      <th className="px-3 py-2.5 text-right">Reserved</th>
                      <th className="px-3 py-2.5 text-right">Demo Stock</th>
                      <th className="px-3 py-2.5 text-right">Damaged</th>
                      <th className="px-3 py-2.5 text-right">In Transit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDDCD2]">
                    {balances
                      .filter((b) => b.variantId === inspectedVariantId)
                      .map((b) => (
                        <tr key={b.id} className="hover:bg-[#F5F2EA]/60">
                          <td className="px-3 py-2.5 font-medium text-[#20232C]">{locationName(b.locationId)}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{b.totalQty}</td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#176B52]">
                            {b.availableQty}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{b.reservedQty}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{b.demoQty}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#AD2F31]">
                            {b.damagedQty}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#3457D5]">
                            {b.inTransitQty}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3 className="mb-2 font-semibold text-[#20232C]">Recent Ledger Movements</h3>
              <div className="divide-y divide-[#DDDCD2] rounded-md border border-[#DDDCD2]">
                {movements
                  .filter((m) => m.variantId === inspectedVariantId)
                  .slice(0, 8)
                  .map((m) => (
                    <div key={m.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <div>
                        <p className="font-mono font-medium text-[#20232C]">
                          {m.movementRef} ┬╖ {m.referenceId} ({locationName(m.locationId)})
                        </p>
                        <p className="text-xs text-[#5B635E]">
                          {m.notes} ┬╖ {m.responsibleEmployeeName}
                        </p>
                      </div>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          m.quantityDelta >= 0 ? 'text-[#176B52]' : 'text-[#AD2F31]'
                        }`}
                      >
                        {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Immutable Ledger Transaction Inspection Modal */}
      <Modal
        open={Boolean(inspectedMovement)}
        onClose={() => setInspectedMovement(null)}
        title={`Ledger Entry ┬╖ ${inspectedMovement?.movementRef || ''}`}
        subtitle="Posted stock ledger entries are immutable audit records."
        size="md"
      >
        {inspectedMovement && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-3.5">
              <div>
                <p className="text-xs text-[#5B635E]">Movement Type</p>
                <div className="mt-1">
                  <StatusTag label={inspectedMovement.movementType} />
                </div>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Quantity Delta</p>
                <p
                  className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                    inspectedMovement.quantityDelta >= 0 ? 'text-[#176B52]' : 'text-[#AD2F31]'
                  }`}
                >
                  {inspectedMovement.quantityDelta > 0
                    ? `+${inspectedMovement.quantityDelta}`
                    : inspectedMovement.quantityDelta}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">SKU</p>
                <p className="mt-1 font-mono text-[#20232C]">{inspectedMovement.sku}</p>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Transaction Reference</p>
                <p className="mt-1 font-mono text-[#3457D5]">{inspectedMovement.referenceId}</p>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Location</p>
                <p className="mt-1 text-[#20232C]">{locationName(inspectedMovement.locationId)}</p>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Responsible Employee</p>
                <p className="mt-1 text-[#20232C]">{inspectedMovement.responsibleEmployeeName}</p>
              </div>
            </div>
            {inspectedMovement.notes && (
              <div className="rounded-md border border-[#DDDCD2] p-3">
                <p className="text-xs text-[#5B635E]">Operational Remarks</p>
                <p className="mt-1 text-[#20232C]">{inspectedMovement.notes}</p>
              </div>
            )}
            {inspectedMovement.serialIdentifiers &&
              inspectedMovement.serialIdentifiers.length > 0 && (
                <div className="rounded-md border border-[#DDDCD2] p-3">
                  <p className="text-xs text-[#5B635E]">Linked IMEI / Serial Identifiers</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {inspectedMovement.serialIdentifiers.map((id) => (
                      <span
                        key={id}
                        className="rounded-sm border border-[#DDDCD2] bg-[#F5F2EA] px-2 py-0.5 font-mono text-xs text-[#20232C]"
                      >
                        {id}
                      </span>
                    ))}
                  </div>
                </div>
              )}
          </div>
        )}
      </Modal>
    </div>
  );
};
