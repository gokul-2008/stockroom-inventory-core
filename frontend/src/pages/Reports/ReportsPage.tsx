import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Download, FileSpreadsheet } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  useInventoryBalances,
  useLocations,
  useProducts,
  useReceivingRecords,
  useServiceRecords,
  useStockCounts,
  useStockMovements,
  useTransfers,
} from '../../hooks/useInventoryData';
import { useAppContext } from '../../context/AppContext';
import { getDashboardTier, getPermittedLocations } from '../../auth/rbac';
import { PageHeader } from '../../components/common/StateViews';
import { ProductCategory } from '../../types/inventory';
import { exportRowsToCsv, exportRowsToXlsx, formatCurrencyInr } from '../../utils/formatters';

type ReportKey =
  | 'STOCK_SUMMARY'
  | 'LOCATION_STOCK'
  | 'PRODUCT_STOCK'
  | 'MOVEMENT'
  | 'RECEIVING'
  | 'TRANSFER'
  | 'DISCREPANCY'
  | 'LOW_STOCK'
  | 'SERVICE_CENTRE';

const CATEGORY_OPTIONS: Array<'ALL' | ProductCategory> = [
  'ALL',
  'Smartphones',
  'Laptops',
  'Televisions',
  'Accessories',
];

const REPORT_CATALOG: Array<{ key: ReportKey; label: string; description: string }> = [
  { key: 'STOCK_SUMMARY', label: 'Stock Summary', description: 'Consolidated on-hand, available, reserved, demo, and in-transit totals.' },
  { key: 'LOCATION_STOCK', label: 'Location-wise Stock', description: 'Facility-level inventory breakdown across Lucknow & Kanpur.' },
  { key: 'PRODUCT_STOCK', label: 'Product-wise Stock', description: 'SKU valuation and quantity totals across all locations.' },
  { key: 'MOVEMENT', label: 'Stock Movement Report', description: 'Immutable ledger entries filtered by facility, category & date.' },
  { key: 'RECEIVING', label: 'Receiving Report', description: 'Goods Receipt Notes and PO fulfillment summary.' },
  { key: 'TRANSFER', label: 'Transfer Report', description: 'Inter-location dispatch, receipt, and variance report.' },
  { key: 'DISCREPANCY', label: 'Stock Discrepancy Report', description: 'Combined transfer shortages and physical count variances.' },
  { key: 'LOW_STOCK', label: 'Low-Stock Report', description: 'SKUs at or below configured reorder minimum thresholds.' },
  { key: 'SERVICE_CENTRE', label: 'Service-Centre Report', description: 'Quarantined faulty units and warranty repair statuses.' },
];

interface ChartSpec {
  title: string;
  subtitle: string;
  primaryKey: string;
  primaryLabel: string;
  secondaryKey?: string;
  secondaryLabel?: string;
  data: Array<Record<string, string | number>>;
}

export const ReportsPage: React.FC = () => {
  const { activeLocationId, session, pushToast } = useAppContext();
  const [selectedReport, setSelectedReport] = useState<ReportKey>('STOCK_SUMMARY');
  const [locationFilter, setLocationFilter] = useState<string>(activeLocationId);
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | ProductCategory>('ALL');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  useEffect(() => {
    setLocationFilter(activeLocationId);
  }, [activeLocationId]);

  const { data: products = [] } = useProducts();
  const { data: allLocations = [] } = useLocations();
  const tier = getDashboardTier(session?.user.role);
  const locations = useMemo(
    () => (tier === 'ADMIN' ? allLocations : getPermittedLocations(session, allLocations)),
    [tier, allLocations, session],
  );
  const permittedIds = useMemo(() => new Set(locations.map((l) => l.id)), [locations]);

  const { data: allBalances = [] } = useInventoryBalances();
  const { data: allMovements = [] } = useStockMovements();
  const { data: allReceiving = [] } = useReceivingRecords();
  const { data: allTransfers = [] } = useTransfers();
  const { data: allCounts = [] } = useStockCounts();
  const { data: allService = [] } = useServiceRecords();

  const balances = useMemo(
    () => (tier === 'ADMIN' ? allBalances : allBalances.filter((b) => permittedIds.has(b.locationId))),
    [tier, allBalances, permittedIds],
  );
  const movements = useMemo(
    () => (tier === 'ADMIN' ? allMovements : allMovements.filter((m) => permittedIds.has(m.locationId))),
    [tier, allMovements, permittedIds],
  );
  const receiving = useMemo(
    () => (tier === 'ADMIN' ? allReceiving : allReceiving.filter((r) => permittedIds.has(r.warehouseId))),
    [tier, allReceiving, permittedIds],
  );
  const transfers = useMemo(
    () =>
      tier === 'ADMIN'
        ? allTransfers
        : allTransfers.filter(
            (t) => permittedIds.has(t.sourceLocationId) || permittedIds.has(t.destinationLocationId),
          ),
    [tier, allTransfers, permittedIds],
  );
  const counts = useMemo(
    () => (tier === 'ADMIN' ? allCounts : allCounts.filter((c) => permittedIds.has(c.locationId))),
    [tier, allCounts, permittedIds],
  );
  const service = useMemo(
    () => (tier === 'ADMIN' ? allService : allService.filter((s) => permittedIds.has(s.originLocationId))),
    [tier, allService, permittedIds],
  );

  const locationName = (id: string) =>
    locations.find((l) => l.id === id)?.name.replace(' (Sample)', '') || id;
  const productName = (id: string) =>
    products.find((p) => p.id === id)?.name || id;
  const productCategory = (id: string) =>
    products.find((p) => p.id === id)?.category;
  const skuCategory = (sku: string) =>
    products.find((p) => p.variants.some((v) => v.sku === sku))?.category;

  const matchesCategory = (category?: ProductCategory) =>
    categoryFilter === 'ALL' || category === categoryFilter;

  const withinDateRange = (isoDate?: string) => {
    if (!dateFrom && !dateTo) return true;
    if (!isoDate) return false;
    const day = isoDate.slice(0, 10);
    if (dateFrom && day < dateFrom) return false;
    if (dateTo && day > dateTo) return false;
    return true;
  };

  const scopedBalances = useMemo(
    () =>
      balances.filter(
        (b) =>
          (locationFilter === 'ALL' || b.locationId === locationFilter) &&
          matchesCategory(productCategory(b.productId)),
      ),
    [balances, locationFilter, categoryFilter, products],
  );

  const reportRows = useMemo<Array<Record<string, string | number>>>(() => {
    switch (selectedReport) {
      case 'STOCK_SUMMARY':
        return scopedBalances.map((b) => ({
          SKU: b.sku,
          Product: productName(b.productId),
          Location: locationName(b.locationId),
          TotalQty: b.totalQty,
          AvailableQty: b.availableQty,
          ReservedQty: b.reservedQty,
          DemoQty: b.demoQty,
          InTransitQty: b.inTransitQty,
          DamagedQty: b.damagedQty,
        }));
      case 'LOCATION_STOCK':
        return locations
          .filter((l) => locationFilter === 'ALL' || l.id === locationFilter)
          .map((loc) => {
            const locBals = balances.filter(
              (b) =>
                b.locationId === loc.id &&
                matchesCategory(productCategory(b.productId)),
            );
            return {
              LocationCode: loc.code,
              Facility: loc.name.replace(' (Sample)', ''),
              City: loc.city,
              TotalUnits: locBals.reduce((s, b) => s + b.totalQty, 0),
              AvailableUnits: locBals.reduce((s, b) => s + b.availableQty, 0),
              DemoUnits: locBals.reduce((s, b) => s + b.demoQty, 0),
              InTransitUnits: locBals.reduce((s, b) => s + b.inTransitQty, 0),
              DamagedUnits: locBals.reduce((s, b) => s + b.damagedQty, 0),
            };
          });
      case 'PRODUCT_STOCK':
        return products
          .filter((p) => matchesCategory(p.category))
          .flatMap((p) =>
            p.variants.map((v) => {
              const vBals = scopedBalances.filter((b) => b.variantId === v.id);
              const total = vBals.reduce((s, b) => s + b.totalQty, 0);
              return {
                SKU: v.sku,
                Product: p.name,
                Category: p.category,
                TotalUnits: total,
                AvailableUnits: vBals.reduce((s, b) => s + b.availableQty, 0),
                UnitCost: formatCurrencyInr(v.unitCostInr),
                TotalValue: formatCurrencyInr(total * v.unitCostInr),
              };
            }),
          );
      case 'MOVEMENT':
        return movements
          .filter(
            (m) =>
              (locationFilter === 'ALL' || m.locationId === locationFilter) &&
              matchesCategory(productCategory(m.productId)) &&
              withinDateRange(m.timestamp),
          )
          .map((m) => ({
            MovementRef: m.movementRef,
            Type: m.movementType,
            SKU: m.sku,
            Location: locationName(m.locationId),
            QtyDelta: m.quantityDelta,
            Reference: m.referenceId,
            Employee: m.responsibleEmployeeName,
            Timestamp: m.timestamp,
          }));
      case 'RECEIVING':
        return receiving
          .filter(
            (r) =>
              (locationFilter === 'ALL' || r.warehouseId === locationFilter) &&
              withinDateRange(r.receivedAt),
          )
          .flatMap((r) => {
            const matchedLines = r.lines.filter((l) =>
              matchesCategory(productCategory(l.productId)),
            );
            if (categoryFilter !== 'ALL' && matchedLines.length === 0) return [];
            const linesToSum = categoryFilter === 'ALL' ? r.lines : matchedLines;
            return [
              {
                GRN: r.grnReference,
                PONumber: r.poNumber,
                Warehouse: locationName(r.warehouseId),
                UnitsReceived: linesToSum.reduce((s, l) => s + l.receivedQty, 0),
                DamagedUnits: linesToSum.reduce((s, l) => s + l.damagedQty, 0),
                ReceivedBy: r.receivedByEmployeeName,
                Timestamp: r.receivedAt,
              },
            ];
          });
      case 'TRANSFER':
        return transfers
          .filter(
            (t) =>
              (locationFilter === 'ALL' ||
                t.sourceLocationId === locationFilter ||
                t.destinationLocationId === locationFilter) &&
              withinDateRange(t.createdAt),
          )
          .flatMap((t) => {
            const matchedLines = t.lines.filter((l) =>
              matchesCategory(productCategory(l.productId)),
            );
            if (categoryFilter !== 'ALL' && matchedLines.length === 0) return [];
            const linesToSum = categoryFilter === 'ALL' ? t.lines : matchedLines;
            return [
              {
                TransferRef: t.transferRef,
                Source: locationName(t.sourceLocationId),
                Destination: locationName(t.destinationLocationId),
                Status: t.status,
                DispatchedQty: linesToSum.reduce((s, l) => s + l.dispatchedQty, 0),
                ReceivedQty: linesToSum.reduce((s, l) => s + l.receivedQty, 0),
                DiscrepancyQty: linesToSum.reduce((s, l) => s + l.discrepancyQty, 0),
              },
            ];
          });
      case 'DISCREPANCY': {
        const trfRows = transfers
          .filter(
            (t) =>
              (locationFilter === 'ALL' ||
                t.sourceLocationId === locationFilter ||
                t.destinationLocationId === locationFilter) &&
              withinDateRange(t.createdAt),
          )
          .flatMap((t) =>
            t.lines
              .filter(
                (l) =>
                  l.discrepancyQty > 0 &&
                  matchesCategory(productCategory(l.productId)),
              )
              .map((l) => ({
                SourceType: 'Transfer',
                Reference: t.transferRef,
                Location: locationName(t.destinationLocationId),
                SKU: l.sku,
                ExpectedQty: l.dispatchedQty,
                ActualQty: l.receivedQty,
                Variance: -l.discrepancyQty,
                Status: t.status,
              })),
          );
        const countRows = counts
          .filter(
            (c) =>
              (locationFilter === 'ALL' || c.locationId === locationFilter) &&
              withinDateRange(c.approvedAt || c.submittedAt || c.scheduledDate),
          )
          .flatMap((c) =>
            c.lines
              .filter(
                (l) =>
                  l.differenceQty !== 0 &&
                  matchesCategory(skuCategory(l.sku)),
              )
              .map((l) => ({
                SourceType: 'Stock Count',
                Reference: c.countRef,
                Location: locationName(c.locationId),
                SKU: l.sku,
                ExpectedQty: l.systemQty,
                ActualQty: l.physicalQty ?? 0,
                Variance: l.differenceQty,
                Status: c.status,
              })),
          );
        return [...trfRows, ...countRows];
      }
      case 'LOW_STOCK':
        return scopedBalances
          .filter((b) => b.availableQty <= b.reorderLevel)
          .map((b) => ({
            SKU: b.sku,
            Product: productName(b.productId),
            Location: locationName(b.locationId),
            AvailableQty: b.availableQty,
            ReorderMinimum: b.reorderLevel,
            Shortfall: b.reorderLevel - b.availableQty,
          }));
      case 'SERVICE_CENTRE':
        return service
          .filter(
            (s) =>
              (locationFilter === 'ALL' || s.originLocationId === locationFilter) &&
              matchesCategory(skuCategory(s.sku)) &&
              withinDateRange(s.dispatchDate || s.history[0]?.timestamp),
          )
          .map((s) => ({
            Ticket: s.ticketRef,
            Identifier: s.identifier,
            SKU: s.sku,
            Origin: locationName(s.originLocationId),
            ServiceCentre: s.serviceCentreName,
            Status: s.status,
            DispatchDate: s.dispatchDate || 'Pending',
            ReturnDate: s.returnDate || 'Active',
          }));
    }
  }, [
    selectedReport,
    scopedBalances,
    locations,
    balances,
    products,
    movements,
    receiving,
    transfers,
    counts,
    service,
    locationFilter,
    categoryFilter,
    dateFrom,
    dateTo,
  ]);

  const chartSpec = useMemo<ChartSpec | null>(() => {
    if (reportRows.length === 0) return null;

    switch (selectedReport) {
      case 'STOCK_SUMMARY':
        return {
          title: 'Top SKU-Location Balances',
          subtitle: 'Available vs. physical total units across top 8 active rows',
          primaryKey: 'AvailableQty',
          primaryLabel: 'Available',
          secondaryKey: 'TotalQty',
          secondaryLabel: 'Total On-Hand',
          data: [...reportRows]
            .sort((a, b) => Number(b.TotalQty) - Number(a.TotalQty))
            .slice(0, 8)
            .map((r) => ({
              label: `${String(r.SKU).slice(0, 11)} · ${String(r.Location).split(' ')[0]}`,
              AvailableQty: Number(r.AvailableQty),
              TotalQty: Number(r.TotalQty),
            })),
        };
      case 'LOCATION_STOCK':
        return {
          title: 'Facility Stock Distribution',
          subtitle: 'Saleable vs. physical on-hand inventory by branch',
          primaryKey: 'AvailableUnits',
          primaryLabel: 'Available',
          secondaryKey: 'TotalUnits',
          secondaryLabel: 'Total On-Hand',
          data: reportRows.map((r) => ({
            label: String(r.LocationCode),
            AvailableUnits: Number(r.AvailableUnits),
            TotalUnits: Number(r.TotalUnits),
          })),
        };
      case 'PRODUCT_STOCK':
        return {
          title: 'SKU Stock Snapshot',
          subtitle: 'Top 8 SKUs by total units across selected scope',
          primaryKey: 'AvailableUnits',
          primaryLabel: 'Available',
          secondaryKey: 'TotalUnits',
          secondaryLabel: 'Total Units',
          data: [...reportRows]
            .sort((a, b) => Number(b.TotalUnits) - Number(a.TotalUnits))
            .slice(0, 8)
            .map((r) => ({
              label: String(r.SKU),
              AvailableUnits: Number(r.AvailableUnits),
              TotalUnits: Number(r.TotalUnits),
            })),
        };
      case 'MOVEMENT': {
        const grouped = new Map<string, { inflow: number; outflow: number }>();
        reportRows.forEach((r) => {
          const type = String(r.Type).replace(/_/g, ' ');
          const delta = Number(r.QtyDelta);
          const entry = grouped.get(type) ?? { inflow: 0, outflow: 0 };
          if (delta >= 0) entry.inflow += delta;
          else entry.outflow += Math.abs(delta);
          grouped.set(type, entry);
        });
        return {
          title: 'Ledger Volume by Movement Type',
          subtitle: 'Inbound vs. outbound unit throughput within active filters',
          primaryKey: 'Inflow',
          primaryLabel: 'Inbound Units',
          secondaryKey: 'Outflow',
          secondaryLabel: 'Outbound Units',
          data: Array.from(grouped.entries()).map(([label, v]) => ({
            label,
            Inflow: v.inflow,
            Outflow: v.outflow,
          })),
        };
      }
      case 'RECEIVING':
        return {
          title: 'Goods Receipt Fulfillment',
          subtitle: 'Received vs. damaged units across matching GRNs',
          primaryKey: 'UnitsReceived',
          primaryLabel: 'Units Received',
          secondaryKey: 'DamagedUnits',
          secondaryLabel: 'Damaged Units',
          data: reportRows.slice(0, 8).map((r) => ({
            label: String(r.GRN),
            UnitsReceived: Number(r.UnitsReceived),
            DamagedUnits: Number(r.DamagedUnits),
          })),
        };
      case 'TRANSFER':
        return {
          title: 'Transfer Dispatch vs. Receipt',
          subtitle: 'Dispatched and confirmed quantities by transfer reference',
          primaryKey: 'DispatchedQty',
          primaryLabel: 'Dispatched',
          secondaryKey: 'ReceivedQty',
          secondaryLabel: 'Received',
          data: reportRows.slice(0, 8).map((r) => ({
            label: String(r.TransferRef),
            DispatchedQty: Number(r.DispatchedQty),
            ReceivedQty: Number(r.ReceivedQty),
          })),
        };
      case 'DISCREPANCY':
        return {
          title: 'Expected vs. Actual Variance',
          subtitle: 'Unit comparison for flagged transfers and cycle counts',
          primaryKey: 'ExpectedQty',
          primaryLabel: 'Expected',
          secondaryKey: 'ActualQty',
          secondaryLabel: 'Actual',
          data: reportRows.slice(0, 8).map((r) => ({
            label: `${String(r.Reference)} · ${String(r.SKU).slice(0, 8)}`,
            ExpectedQty: Number(r.ExpectedQty),
            ActualQty: Number(r.ActualQty),
          })),
        };
      case 'LOW_STOCK':
        return {
          title: 'Reorder Threshold Shortfalls',
          subtitle: 'Current available stock vs. minimum reorder threshold',
          primaryKey: 'AvailableQty',
          primaryLabel: 'Available',
          secondaryKey: 'ReorderMinimum',
          secondaryLabel: 'Reorder Min',
          data: reportRows.slice(0, 8).map((r) => ({
            label: `${String(r.SKU).slice(0, 11)} · ${String(r.Location).split(' ')[0]}`,
            AvailableQty: Number(r.AvailableQty),
            ReorderMinimum: Number(r.ReorderMinimum),
          })),
        };
      case 'SERVICE_CENTRE': {
        const grouped = new Map<string, number>();
        reportRows.forEach((r) => {
          const status = String(r.Status).replace(/_/g, ' ');
          grouped.set(status, (grouped.get(status) ?? 0) + 1);
        });
        return {
          title: 'Service Tickets by Stage',
          subtitle: 'Active RMA and warranty dispatch status breakdown',
          primaryKey: 'Tickets',
          primaryLabel: 'Tickets',
          data: Array.from(grouped.entries()).map(([label, Tickets]) => ({
            label,
            Tickets,
          })),
        };
      }
    }
  }, [reportRows, selectedReport]);

  const headers = reportRows.length > 0 ? Object.keys(reportRows[0]) : [];
  const activeMeta = REPORT_CATALOG.find((r) => r.key === selectedReport)!;
  const hasActiveFilters =
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    categoryFilter !== 'ALL' ||
    locationFilter !== 'ALL';

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Executive Analytics & Exports"
        icon={<BarChart3 className="h-5 w-5" />}
        accentHex="#5946B8"
        title="Operational Reporting Centre"
        subtitle="Generate audit-ready inventory reports across all nine modules with instant CSV and XLSX export."
        actions={
          <>
            <button
              type="button"
              disabled={reportRows.length === 0}
              onClick={() => {
                exportRowsToCsv(`stockroom_${selectedReport.toLowerCase()}.csv`, reportRows);
                pushToast({
                  tone: 'success',
                  title: 'CSV export downloaded',
                  description: `${activeMeta.label} exported (${reportRows.length} rows).`,
                });
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-3.5 text-xs font-medium text-[#20232C] hover:bg-[#F5F2EA] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              disabled={reportRows.length === 0}
              onClick={() => {
                exportRowsToXlsx(
                  `stockroom_${selectedReport.toLowerCase()}.xlsx`,
                  activeMeta.label,
                  reportRows,
                );
                pushToast({
                  tone: 'success',
                  title: 'XLSX workbook downloaded',
                  description: `${activeMeta.label} exported (${reportRows.length} rows).`,
                });
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#5946B8] px-4 text-xs font-semibold text-[#FCFBF8] transition-colors hover:bg-[#453599] disabled:opacity-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export XLSX</span>
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Report Selector Sidebar */}
        <aside className="space-y-1 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-2.5 lg:col-span-3">
          {REPORT_CATALOG.map((rep) => (
            <button
              key={rep.key}
              type="button"
              onClick={() => setSelectedReport(rep.key)}
              className={`flex w-full flex-col rounded-sm px-3 py-2.5 text-left transition-colors ${
                selectedReport === rep.key
                  ? 'bg-[#5946B8] text-[#FCFBF8]'
                  : 'text-[#20232C] hover:bg-[#F5F2EA]'
              }`}
            >
              <span className="text-xs font-semibold">{rep.label}</span>
              <span
                className={`mt-0.5 text-xs leading-snug ${
                  selectedReport === rep.key ? 'text-[#E4E0FA]' : 'text-[#5B635E]'
                }`}
              >
                {rep.description}
              </span>
            </button>
          ))}
        </aside>

        {/* Report Preview & Chart */}
        <div className="min-w-0 space-y-4 lg:col-span-9">
          <div className="flex flex-col gap-3 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-base font-semibold text-[#20232C]">
                    {activeMeta.label}
                  </h2>
                  <span className="rounded-sm bg-[#D9F3F1] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#166661]">
                    {reportRows.length} rows
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[#5B635E]">{activeMeta.description}</p>
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom('');
                    setDateTo('');
                    setCategoryFilter('ALL');
                    setLocationFilter('ALL');
                  }}
                  className="h-8 self-start rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-2.5 text-xs font-medium text-[#20232C] hover:bg-[#ECE8DC] sm:self-auto"
                >
                  Clear Filters
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter report by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | ProductCategory)}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#5946B8] focus:outline-none sm:w-auto"
              >
                {CATEGORY_OPTIONS.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === 'ALL' ? 'All Product Categories' : cat}
                  </option>
                ))}
              </select>

              {locations.length > 1 || tier === 'ADMIN' ? (
                <select
                  aria-label="Filter report by location"
                  value={locationFilter}
                  onChange={(e) => setLocationFilter(e.target.value)}
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#5946B8] focus:outline-none sm:w-auto"
                >
                  <option value="ALL">All Authorized Locations</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.code} · {l.name.replace(' (Sample)', '')}
                    </option>
                  ))}
                </select>
              ) : null}

              <input
                type="date"
                aria-label="Filter from date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="h-9 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-2.5 font-mono text-xs text-[#20232C] focus:border-[#5946B8] focus:outline-none"
              />
              <input
                type="date"
                aria-label="Filter to date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="h-9 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-2.5 font-mono text-xs text-[#20232C] focus:border-[#5946B8] focus:outline-none"
              />
            </div>
          </div>

          {chartSpec && (
            <section className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-4">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-[#20232C]">
                    {chartSpec.title}
                  </h3>
                  <p className="text-xs text-[#5B635E]">{chartSpec.subtitle}</p>
                </div>
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartSpec.data} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E8E5DC" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#5B635E' }}
                      axisLine={{ stroke: '#DDDCD2' }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#5B635E' }}
                      axisLine={false}
                      tickLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FCFBF8',
                        borderColor: '#DDDCD2',
                        borderRadius: '6px',
                        fontSize: '12px',
                        color: '#20232C',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar
                      dataKey={chartSpec.primaryKey}
                      name={chartSpec.primaryLabel}
                      fill="#5946B8"
                      radius={[3, 3, 0, 0]}
                    />
                    {chartSpec.secondaryKey && (
                      <Bar
                        dataKey={chartSpec.secondaryKey}
                        name={chartSpec.secondaryLabel}
                        fill="#36A6A0"
                        radius={[3, 3, 0, 0]}
                      />
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          <div className="overflow-hidden rounded-md border border-[#DDDCD2] bg-[#FCFBF8]">
            {reportRows.length === 0 ? (
              <div className="p-10 text-center text-xs text-[#5B635E]">
                No records match this report scope, category, and date range.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px] text-[#20232C]">
                  <thead className="border-b border-[#DDDCD2] bg-[#F5F2EA] text-xs font-semibold tracking-wide text-[#5B635E]">
                    <tr>
                      {headers.map((h) => {
                        const isNumCol = typeof reportRows[0]?.[h] === 'number';
                        return (
                          <th
                            key={h}
                            className={`px-4 py-3 whitespace-nowrap ${isNumCol ? 'text-right' : ''}`}
                          >
                            {h}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDDCD2]">
                    {reportRows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-[#F5F2EA]/60">
                        {headers.map((h) => {
                          const isNum = typeof row[h] === 'number';
                          return (
                            <td
                              key={h}
                              className={`px-4 py-3 whitespace-nowrap ${
                                isNum ? 'text-right font-mono tabular-nums text-[#20232C]' : 'text-[#20232C]'
                              }`}
                            >
                              {row[h]}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
