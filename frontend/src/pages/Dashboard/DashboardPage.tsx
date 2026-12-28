import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Boxes,
  Calendar,
  CheckCircle2,
  Clock,
  LayoutDashboard,
  Truck,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import {
  useInventoryBalances,
  useLocations,
  useProducts,
  usePurchaseOrders,
  useServiceRecords,
  useStockCounts,
  useStockMovements,
  useTransfers,
} from '../../hooks/useInventoryData';
import { PageHeader } from '../../components/common/StateViews';
import { StatusTag } from '../../components/common/StatusTag';
import { formatDateTime, formatNumber } from '../../utils/formatters';
import { IS_MOCK_ADAPTER_ACTIVE } from '../../services/apiClient';

const CATEGORY_COLORS = ['#3457D5', '#176B52', '#D96B32', '#5946B8'];

export const DashboardPage: React.FC = () => {
  const { activeLocationId, setActiveLocationId } = useAppContext();
  const [dateWindow, setDateWindow] = useState<'7D' | '30D' | 'ALL'>('30D');

  const { data: locations = [] } = useLocations();
  const { data: products = [] } = useProducts();
  const { data: balances = [] } = useInventoryBalances();
  const { data: movements = [] } = useStockMovements();
  const { data: purchaseOrders = [] } = usePurchaseOrders();
  const { data: transfers = [] } = useTransfers();
  const { data: stockCounts = [] } = useStockCounts();
  const { data: serviceRecords = [] } = useServiceRecords();

  const scopedBalances = useMemo(
    () =>
      activeLocationId === 'ALL'
        ? balances
        : balances.filter((b) => b.locationId === activeLocationId),
    [balances, activeLocationId],
  );

  const scopedMovements = useMemo(() => {
    const byLocation =
      activeLocationId === 'ALL'
        ? movements
        : movements.filter((m) => m.locationId === activeLocationId);
    if (dateWindow === 'ALL') return byLocation;
    const referenceMs = IS_MOCK_ADAPTER_ACTIVE
      ? movements.reduce((max, m) => Math.max(max, new Date(m.timestamp).getTime()), 0) || Date.now()
      : Date.now();
    const cutoff = referenceMs - (dateWindow === '7D' ? 7 : 30) * 24 * 60 * 60 * 1000;
    return byLocation.filter((m) => new Date(m.timestamp).getTime() >= cutoff);
  }, [movements, activeLocationId, dateWindow]);

  const kpis = useMemo(() => {
    const totalUnits = scopedBalances.reduce((sum, b) => sum + b.totalQty, 0);
    const availableStock = scopedBalances.reduce((sum, b) => sum + b.availableQty, 0);
    const reservedStock = scopedBalances.reduce((sum, b) => sum + b.reservedQty, 0);
    const inTransitStock = scopedBalances.reduce((sum, b) => sum + b.inTransitQty, 0);
    const lowStockItems = scopedBalances.filter(
      (b) => b.availableQty <= b.reorderLevel,
    ).length;
    const pendingTransfers = transfers.filter(
      (t) =>
        ['REQUESTED', 'APPROVED', 'DISPATCHED', 'IN_TRANSIT'].includes(t.status) &&
        (activeLocationId === 'ALL' ||
          t.sourceLocationId === activeLocationId ||
          t.destinationLocationId === activeLocationId),
    ).length;

    return {
      totalUnits,
      availableStock,
      reservedStock,
      inTransitStock,
      lowStockItems,
      pendingTransfers,
    };
  }, [scopedBalances, transfers, activeLocationId]);

  const locationDistribution = useMemo(() => {
    const sourceLocations =
      activeLocationId === 'ALL'
        ? locations
        : locations.filter((l) => l.id === activeLocationId);
    return sourceLocations
      .map((loc) => {
        const locBal = balances.filter((b) => b.locationId === loc.id);
        return {
          name: loc.code,
          fullName: loc.name.replace(' (Sample)', ''),
          available: locBal.reduce((s, b) => s + b.availableQty, 0),
          reserved: locBal.reduce((s, b) => s + b.reservedQty, 0),
          demo: locBal.reduce((s, b) => s + b.demoQty, 0),
          damaged: locBal.reduce((s, b) => s + b.damagedQty, 0),
          inTransit: locBal.reduce((s, b) => s + b.inTransitQty, 0),
        };
      })
      .filter((row) => row.available + row.reserved + row.demo + row.damaged + row.inTransit > 0);
  }, [locations, balances, activeLocationId]);

  const categoryDistribution = useMemo(() => {
    const totals: Record<string, number> = {
      Smartphones: 0,
      Laptops: 0,
      Televisions: 0,
      Accessories: 0,
    };
    scopedBalances.forEach((b) => {
      const product = products.find((p) => p.id === b.productId);
      if (product) {
        totals[product.category] = (totals[product.category] || 0) + b.totalQty;
      }
    });
    return Object.entries(totals).map(([name, value]) => ({ name, value }));
  }, [scopedBalances, products]);

  const incomingVsOutgoing = useMemo(() => {
    const map = new Map<string, { date: string; incoming: number; outgoing: number }>();
    [...scopedMovements]
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
      .forEach((m) => {
        const day = m.timestamp.slice(5, 10);
        const entry = map.get(day) || { date: day, incoming: 0, outgoing: 0 };
        if (m.quantityDelta > 0) entry.incoming += m.quantityDelta;
        else entry.outgoing += Math.abs(m.quantityDelta);
        map.set(day, entry);
      });
    return Array.from(map.values());
  }, [scopedMovements]);

  const movementTrend = useMemo(() => {
    let runningNet = 0;
    return incomingVsOutgoing.map((pt) => {
      runningNet += pt.incoming - pt.outgoing;
      return {
        date: pt.date,
        volume: pt.incoming + pt.outgoing,
        netDelta: runningNet,
      };
    });
  }, [incomingVsOutgoing]);

  const lowStockAlerts = useMemo(
    () =>
      scopedBalances
        .filter((b) => b.availableQty <= b.reorderLevel)
        .slice(0, 5),
    [scopedBalances],
  );

  const pendingReceiving = useMemo(
    () => purchaseOrders.filter((po) => po.status !== 'COMPLETED'),
    [purchaseOrders],
  );

  const transfersAwaitingReceipt = useMemo(
    () => transfers.filter((t) => t.status === 'IN_TRANSIT' || t.status === 'DISPATCHED'),
    [transfers],
  );

  const countDiscrepancies = useMemo(
    () =>
      stockCounts.filter(
        (c) =>
          c.lines.some((l) => l.differenceQty !== 0) &&
          (activeLocationId === 'ALL' || c.locationId === activeLocationId),
      ),
    [stockCounts, activeLocationId],
  );

  const faultyAwaitingService = useMemo(
    () =>
      serviceRecords.filter(
        (s) => s.status !== 'RETURNED' && s.status !== 'UNREPAIRABLE',
      ),
    [serviceRecords],
  );

  const locationName = (id: string) =>
    locations.find((l) => l.id === id)?.name.replace(' (Sample)', '') || id;

  const productName = (id: string) =>
    products.find((p) => p.id === id)?.name || id;

  const kpiCards = [
    {
      label: 'Total Units',
      value: kpis.totalUnits,
      note: 'On-hand physical total',
      valueClass: 'text-[#20232C]',
      iconBg: 'bg-[#20232C]/8 text-[#20232C]',
      icon: Boxes,
    },
    {
      label: 'Available Stock',
      value: kpis.availableStock,
      note: 'Saleable & unallocated',
      valueClass: 'text-[#176B52]',
      iconBg: 'bg-[#176B52]/12 text-[#176B52]',
      icon: CheckCircle2,
    },
    {
      label: 'Reserved Stock',
      value: kpis.reservedStock,
      note: 'Held / order-allocated',
      valueClass: 'text-[#7A590D]',
      iconBg: 'bg-[#D5A52E]/18 text-[#8A640D]',
      icon: Clock,
    },
    {
      label: 'In-Transit Stock',
      value: kpis.inTransitStock,
      note: 'Between warehouse & stores',
      valueClass: 'text-[#2442B0]',
      iconBg: 'bg-[#3457D5]/12 text-[#3457D5]',
      icon: Truck,
    },
    {
      label: 'Low-Stock Items',
      value: kpis.lowStockItems,
      note: 'At or below reorder level',
      valueClass: kpis.lowStockItems > 0 ? 'text-[#AD2F31]' : 'text-[#20232C]',
      iconBg: 'bg-[#D95355]/14 text-[#D95355]',
      icon: AlertTriangle,
    },
    {
      label: 'Pending Transfers',
      value: kpis.pendingTransfers,
      note: 'Awaiting approval or receipt',
      valueClass: kpis.pendingTransfers > 0 ? 'text-[#A84C1C]' : 'text-[#20232C]',
      iconBg: 'bg-[#D96B32]/14 text-[#D96B32]',
      icon: ArrowLeftRight,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations Command"
        title="Operations Overview"
        icon={<LayoutDashboard className="h-5 w-5" aria-hidden="true" />}
        accentHex="#3457D5"
        subtitle={
          IS_MOCK_ADAPTER_ACTIVE
            ? 'Zenmark Digital · Development Sample Dataset across Central Warehouse and 8 Retail Units'
            : 'Zenmark Digital · Live Multi-Location Inventory Control'
        }
        actions={
          <>
            <div className="flex items-center gap-1 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-1">
              {(['7D', '30D', 'ALL'] as const).map((win) => (
                <button
                  key={win}
                  type="button"
                  onClick={() => setDateWindow(win)}
                  className={`rounded-sm px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    dateWindow === win
                      ? 'bg-[#20232C] text-[#FCFBF8]'
                      : 'text-[#5B635E] hover:text-[#20232C]'
                  }`}
                >
                  {win === 'ALL' ? 'All Time' : `Last ${win}`}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-2.5 py-1.5 text-xs">
              <Calendar className="h-3.5 w-3.5 text-[#3457D5]" aria-hidden="true" />
              <select
                aria-label="Filter dashboard by location"
                value={activeLocationId}
                onChange={(e) => setActiveLocationId(e.target.value)}
                className="bg-transparent font-medium text-[#20232C] focus:outline-none"
              >
                <option value="ALL">All Locations</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} · {l.city}
                  </option>
                ))}
              </select>
            </div>
          </>
        }
      />

      {/* 6 KPI Cards — Distinct Total vs Available Stock */}
      <section aria-label="Key Inventory Metrics" className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-6">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="sr-card-interactive relative overflow-hidden p-4 shadow-[0_1px_2px_rgba(32,35,44,0.03)]"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-[#5B635E]">{card.label}</p>
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${card.iconBg}`}>
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </div>
              <p className={`mt-2.5 font-mono text-2xl font-semibold tabular-nums ${card.valueClass}`}>
                {formatNumber(card.value)}
              </p>
              <p className="mt-1 text-xs text-[#5B635E]">{card.note}</p>
            </div>
          );
        })}
      </section>

      {/* Primary Charts Grid: Location Distribution + Category Share */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="min-w-0 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5 xl:col-span-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                1. Inventory Distribution by Location
              </h2>
              <p className="text-xs text-[#5B635E]">
                Available, reserved, demo stock, damaged, and in-transit stock per facility
              </p>
            </div>
            <Link
              to="/inventory"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#3457D5] hover:underline whitespace-nowrap"
            >
              <span>Inspect Balances</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 640, height: 288 }}>
              <BarChart data={locationDistribution} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                <CartesianGrid stroke="#EAE7DD" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#5B635E', fontSize: 12 }} axisLine={{ stroke: '#DDDCD2' }} />
                <YAxis tick={{ fill: '#5B635E', fontSize: 12 }} axisLine={{ stroke: '#DDDCD2' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FCFBF8',
                    borderColor: '#DDDCD2',
                    borderRadius: '6px',
                    fontSize: '12px',
                    color: '#20232C',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                <Bar dataKey="available" name="Available" stackId="a" fill="#176B52" radius={[0, 0, 0, 0]} />
                <Bar dataKey="reserved" name="Reserved" stackId="a" fill="#D5A52E" />
                <Bar dataKey="demo" name="Demo Stock" stackId="a" fill="#A995E8" />
                <Bar dataKey="damaged" name="Damaged" stackId="a" fill="#D95355" />
                <Bar dataKey="inTransit" name="In Transit" stackId="a" fill="#3457D5" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="min-w-0 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5 xl:col-span-4">
          <div className="mb-4">
            <h2 className="font-display text-sm font-semibold text-[#20232C]">
              2. Product Category Distribution
            </h2>
            <p className="text-xs text-[#5B635E]">
              Total physical units across electronics categories
            </p>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 320, height: 208 }}>
              <PieChart>
                <Pie
                  data={categoryDistribution}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={52}
                  outerRadius={78}
                  paddingAngle={2}
                >
                  {categoryDistribution.map((entry, idx) => (
                    <Cell key={entry.name} fill={CATEGORY_COLORS[idx % CATEGORY_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FCFBF8',
                    borderColor: '#DDDCD2',
                    borderRadius: '6px',
                    fontSize: '12px',
                    color: '#20232C',
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2.5 border-t border-[#DDDCD2] pt-3 text-xs">
            {categoryDistribution.map((c, idx) => (
              <div key={c.name} className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[#5B635E]">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-xs"
                    style={{ backgroundColor: CATEGORY_COLORS[idx % CATEGORY_COLORS.length] }}
                  />
                  <span className="truncate">{c.name}</span>
                </span>
                <span className="font-mono font-medium tabular-nums text-[#20232C]">
                  {formatNumber(c.value)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Secondary Charts: Incoming vs Outgoing + Stock Movement Trends */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="min-w-0 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5">
          <div className="mb-4">
            <h2 className="font-display text-sm font-semibold text-[#20232C]">
              3. Incoming vs Outgoing Inventory
            </h2>
            <p className="text-xs text-[#5B635E]">
              Posted ledger receipts against dispatches &amp; transfer outflows
            </p>
          </div>
          <div className="h-64 w-full">
            {incomingVsOutgoing.length === 0 ? (
              <div className="flex h-full items-center justify-center rounded-md border border-dashed border-[#DDDCD2] bg-[#F5F2EA]/50 text-xs text-[#5B635E]">
                No posted stock movements in the selected location &amp; timeframe.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 480, height: 256 }}>
                <BarChart data={incomingVsOutgoing} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                  <CartesianGrid stroke="#EAE7DD" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" tick={{ fill: '#5B635E', fontSize: 12 }} />
                  <YAxis tick={{ fill: '#5B635E', fontSize: 12 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FCFBF8',
                      borderColor: '#DDDCD2',
                      borderRadius: '6px',
                      fontSize: '12px',
                      color: '#20232C',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Bar dataKey="incoming" name="Incoming Units" fill="#36A6A0" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="outgoing" name="Outgoing Units" fill="#D96B32" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="min-w-0 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5">
          <div className="mb-4">
            <h2 className="font-display text-sm font-semibold text-[#20232C]">
              4. Stock Movement Trends
            </h2>
            <p className="text-xs text-[#5B635E]">
              Cumulative transaction throughput across active scope
            </p>
          </div>
          <div className="h-64 w-full">
            {movementTrend.length === 0 ? (
              <div className="flex h-full items-center justify-center rounded-md border border-dashed border-[#DDDCD2] bg-[#F5F2EA]/50 text-xs text-[#5B635E]">
                No movement trend data in the selected location &amp; timeframe.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 480, height: 256 }}>
                <AreaChart data={movementTrend} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                  <CartesianGrid stroke="#EAE7DD" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" tick={{ fill: '#5B635E', fontSize: 12 }} />
                  <YAxis tick={{ fill: '#5B635E', fontSize: 12 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FCFBF8',
                      borderColor: '#DDDCD2',
                      borderRadius: '6px',
                      fontSize: '12px',
                      color: '#20232C',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Area
                    type="monotone"
                    dataKey="volume"
                    name="Units Moved"
                    stroke="#3457D5"
                    strokeWidth={2}
                    fill="#3457D5"
                    fillOpacity={0.14}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </section>

      {/* Operational Action Queues: 5–9 */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {/* 5. Low-stock alerts */}
        <div className="min-w-0 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[#20232C]">
              5. Low-Stock Alerts
            </h2>
            <Link to="/inventory" className="text-xs font-medium text-[#3457D5] hover:underline whitespace-nowrap">
              View all
            </Link>
          </div>
          <div className="divide-y divide-[#DDDCD2]">
            {lowStockAlerts.length === 0 ? (
              <p className="py-6 text-xs text-[#5B635E]">All SKUs are above reorder minimums.</p>
            ) : (
              lowStockAlerts.map((b) => (
                <div key={b.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#20232C]">{productName(b.productId)}</p>
                    <p className="font-mono text-xs text-[#5B635E]">
                      {b.sku} · {locationName(b.locationId)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="font-mono font-semibold tabular-nums text-[#AD2F31]">
                      {b.availableQty}
                    </span>
                    <span className="font-mono text-xs text-[#5B635E]"> / min {b.reorderLevel}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* 6. Pending receiving */}
        <div className="min-w-0 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[#20232C]">
              6. Pending Receiving
            </h2>
            <Link to="/receiving" className="text-xs font-medium text-[#176B52] hover:underline whitespace-nowrap">
              Open Receiving
            </Link>
          </div>
          <div className="divide-y divide-[#DDDCD2]">
            {pendingReceiving.length === 0 ? (
              <p className="py-6 text-xs text-[#5B635E]">No open purchase orders awaiting receipt.</p>
            ) : (
              pendingReceiving.map((po) => {
                const ordered = po.lines.reduce((s, l) => s + l.orderedQty, 0);
                const received = po.lines.reduce((s, l) => s + l.previouslyReceivedQty, 0);
                return (
                  <div key={po.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-[#20232C]">{po.poNumber}</p>
                      <p className="truncate text-xs text-[#5B635E]">{po.supplierName}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <StatusTag label={po.status} />
                      <p className="mt-1 font-mono text-xs tabular-nums text-[#5B635E]">
                        {ordered - received} units pending
                      </p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* 7. Transfers awaiting receipt */}
        <div className="min-w-0 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[#20232C]">
              7. Transfers Awaiting Receipt
            </h2>
            <Link to="/transfers" className="text-xs font-medium text-[#C45821] hover:underline whitespace-nowrap">
              Open Transfers
            </Link>
          </div>
          <div className="divide-y divide-[#DDDCD2]">
            {transfersAwaitingReceipt.length === 0 ? (
              <p className="py-6 text-xs text-[#5B635E]">No in-transit transfers pending receipt.</p>
            ) : (
              transfersAwaitingReceipt.map((trf) => (
                <div key={trf.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="font-mono font-semibold text-[#20232C]">{trf.transferRef}</p>
                    <p className="truncate text-xs text-[#5B635E]">
                      To {locationName(trf.destinationLocationId)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <StatusTag label={trf.status} />
                    <p className="mt-1 font-mono text-xs tabular-nums text-[#5B635E]">
                      {trf.lines.reduce((s, l) => s + l.dispatchedQty, 0)} units in transit
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* 8. Stock count discrepancies */}
        <div className="min-w-0 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[#20232C]">
              8. Stock Count Discrepancies
            </h2>
            <Link to="/stock-counts" className="text-xs font-medium text-[#5946B8] hover:underline whitespace-nowrap">
              Review Counts
            </Link>
          </div>
          <div className="divide-y divide-[#DDDCD2]">
            {countDiscrepancies.length === 0 ? (
              <p className="py-6 text-xs text-[#5B635E]">No stock count variances reported.</p>
            ) : (
              countDiscrepancies.map((cnt) => {
                const netDiff = cnt.lines.reduce((s, l) => s + l.differenceQty, 0);
                return (
                  <div key={cnt.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-[#20232C]">{cnt.countRef}</p>
                      <p className="truncate text-xs text-[#5B635E]">
                        {locationName(cnt.locationId)} · {cnt.assignedEmployeeName}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <StatusTag label={cnt.status} />
                      <p className="mt-1 font-mono text-xs font-semibold tabular-nums text-[#AD2F31]">
                        Diff: {netDiff > 0 ? `+${netDiff}` : netDiff}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* 9. Faulty devices awaiting service updates */}
        <div className="min-w-0 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5 md:col-span-2 xl:col-span-2">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[#20232C]">
              9. Faulty Devices Awaiting Service Updates
            </h2>
            <Link to="/service-centre" className="text-xs font-medium text-[#B83F78] hover:underline whitespace-nowrap">
              Service Centre
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#DDDCD2] text-xs text-[#5B635E]">
                  <th className="py-2.5 pr-3 font-semibold">Ticket</th>
                  <th className="py-2.5 pr-3 font-semibold">IMEI / Serial</th>
                  <th className="py-2.5 pr-3 font-semibold">Origin</th>
                  <th className="py-2.5 pr-3 font-semibold">Service Centre</th>
                  <th className="py-2.5 text-right font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDDCD2]">
                {faultyAwaitingService.map((srv) => (
                  <tr key={srv.id} className="hover:bg-[#F5F2EA]/60">
                    <td className="py-3 pr-3 font-mono text-xs font-medium text-[#20232C]">{srv.ticketRef}</td>
                    <td className="py-3 pr-3 font-mono text-xs text-[#5B635E]">{srv.identifier}</td>
                    <td className="py-3 pr-3 text-[#20232C]">{locationName(srv.originLocationId)}</td>
                    <td className="py-3 pr-3 text-[#5B635E]">{srv.serviceCentreName}</td>
                    <td className="py-3 text-right">
                      <StatusTag label={srv.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 10. Recent Operational Transactions */}
      <section className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#20232C]">
              10. Recent Operational Transactions
            </h2>
            <p className="text-xs text-[#5B635E]">
              Immutable stock ledger entries across authorized facilities
            </p>
          </div>
          <Link
            to="/inventory?tab=ledger"
            className="inline-flex items-center gap-1 text-xs font-medium text-[#3457D5] hover:underline whitespace-nowrap"
          >
            <span>Open Full Ledger</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#DDDCD2] bg-[#F5F2EA] text-xs font-semibold text-[#5B635E]">
                <th className="px-3.5 py-2.5">Movement ID</th>
                <th className="px-3.5 py-2.5">Product &amp; SKU</th>
                <th className="px-3.5 py-2.5">Location</th>
                <th className="px-3.5 py-2.5">Type</th>
                <th className="px-3.5 py-2.5 text-right">Qty</th>
                <th className="px-3.5 py-2.5">Reference</th>
                <th className="px-3.5 py-2.5">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDDCD2]">
              {scopedMovements.slice(0, 6).map((mov) => (
                <tr key={mov.id} className="hover:bg-[#3457D5]/[0.04]">
                  <td className="px-3.5 py-3 font-mono text-xs font-medium text-[#20232C] whitespace-nowrap">
                    {mov.movementRef}
                  </td>
                  <td className="px-3.5 py-3">
                    <span className="font-medium text-[#20232C]">{productName(mov.productId)}</span>
                    <span className="ml-2 font-mono text-xs text-[#5B635E]">{mov.sku}</span>
                  </td>
                  <td className="px-3.5 py-3 text-[#5B635E] whitespace-nowrap">{locationName(mov.locationId)}</td>
                  <td className="px-3.5 py-3">
                    <StatusTag label={mov.movementType} />
                  </td>
                  <td
                    className={`px-3.5 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                      mov.quantityDelta >= 0 ? 'text-[#176B52]' : 'text-[#AD2F31]'
                    }`}
                  >
                    {mov.quantityDelta > 0 ? `+${mov.quantityDelta}` : mov.quantityDelta}
                  </td>
                  <td className="px-3.5 py-3 font-mono text-xs text-[#5B635E] whitespace-nowrap">{mov.referenceId}</td>
                  <td className="px-3.5 py-3 font-mono text-xs text-[#5B635E] whitespace-nowrap">
                    {formatDateTime(mov.timestamp)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
