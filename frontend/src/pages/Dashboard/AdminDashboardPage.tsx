import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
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
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Boxes,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCheck,
  LayoutDashboard,
  PackageCheck,
  Truck,
  Wrench,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import {
  useActivities,
  useInventoryBalances,
  useLocations,
  useProducts,
  useReceivingRecords,
  useServiceRecords,
  useStockCounts,
  useStockMovements,
  useTransfers,
} from '../../hooks/useInventoryData';
import { inventoryService } from '../../services/inventoryService';
import { IS_MOCK_ADAPTER_ACTIVE } from '../../services/apiClient';
import { StatusTag } from '../../components/common/StatusTag';
import { formatDateTime, formatNumber } from '../../utils/formatters';

const POOL_COLORS = ['#398F88', '#49324F', '#E6B84F', '#E8796D', '#8C7BA6'];

export const AdminDashboardPage: React.FC = () => {
  const { activeLocationId, setActiveLocationId, session, pushToast } = useAppContext();
  const queryClient = useQueryClient();
  const [dateWindow, setDateWindow] = useState<'7D' | '30D' | 'ALL'>('30D');
  const [approvingId, setApprovingId] = useState<string | null>(null);

  const { data: locations = [] } = useLocations();
  const { data: products = [] } = useProducts();
  const { data: balances = [] } = useInventoryBalances();
  const { data: movements = [] } = useStockMovements();
  const { data: receivingRecords = [] } = useReceivingRecords();
  const { data: transfers = [] } = useTransfers();
  const { data: stockCounts = [] } = useStockCounts();
  const { data: serviceRecords = [] } = useServiceRecords();
  const { data: activities = [] } = useActivities();

  const scopedBalances = useMemo(
    () =>
      activeLocationId === 'ALL'
        ? balances
        : balances.filter((b) => b.locationId === activeLocationId),
    [balances, activeLocationId],
  );

  const scopedMovements = useMemo(() => {
    const byLoc =
      activeLocationId === 'ALL'
        ? movements
        : movements.filter((m) => m.locationId === activeLocationId);
    if (dateWindow === 'ALL') return byLoc;
    const referenceMs = IS_MOCK_ADAPTER_ACTIVE
      ? movements.reduce((max, m) => Math.max(max, new Date(m.timestamp).getTime()), 0) ||
        Date.now()
      : Date.now();
    const cutoff = referenceMs - (dateWindow === '7D' ? 7 : 30) * 24 * 60 * 60 * 1000;
    return byLoc.filter((m) => new Date(m.timestamp).getTime() >= cutoff);
  }, [movements, activeLocationId, dateWindow]);

  const pendingTransferApprovals = useMemo(
    () =>
      transfers.filter(
        (t) =>
          t.status === 'REQUESTED' &&
          (activeLocationId === 'ALL' ||
            t.sourceLocationId === activeLocationId ||
            t.destinationLocationId === activeLocationId),
      ),
    [transfers, activeLocationId],
  );

  const pendingCountApprovals = useMemo(
    () =>
      stockCounts.filter(
        (c) =>
          c.status === 'PENDING_APPROVAL' &&
          (activeLocationId === 'ALL' || c.locationId === activeLocationId),
      ),
    [stockCounts, activeLocationId],
  );

  const kpis = useMemo(() => {
    const totalUnits = scopedBalances.reduce((s, b) => s + b.totalQty, 0);
    const availableStock = scopedBalances.reduce((s, b) => s + b.availableQty, 0);
    const reservedStock = scopedBalances.reduce((s, b) => s + b.reservedQty, 0);
    const inTransitStock = scopedBalances.reduce((s, b) => s + b.inTransitQty, 0);
    const lowStockProducts = scopedBalances.filter(
      (b) => b.availableQty <= b.reorderLevel,
    ).length;
    const pendingApprovals = pendingTransferApprovals.length + pendingCountApprovals.length;

    return {
      totalUnits,
      availableStock,
      reservedStock,
      inTransitStock,
      lowStockProducts,
      pendingApprovals,
    };
  }, [scopedBalances, pendingTransferApprovals.length, pendingCountApprovals.length]);

  const poolDistribution = useMemo(() => {
    const available = scopedBalances.reduce((s, b) => s + b.availableQty, 0);
    const reserved = scopedBalances.reduce((s, b) => s + b.reservedQty, 0);
    const demo = scopedBalances.reduce((s, b) => s + b.demoQty, 0);
    const damaged = scopedBalances.reduce((s, b) => s + b.damagedQty, 0);
    const transit = scopedBalances.reduce((s, b) => s + b.inTransitQty, 0);
    return [
      { name: 'Available', value: available },
      { name: 'Reserved', value: reserved },
      { name: 'Demo', value: demo },
      { name: 'Damaged', value: damaged },
      { name: 'In-Transit', value: transit },
    ].filter((d) => d.value > 0);
  }, [scopedBalances]);

  const locationComparison = useMemo(() => {
    const targetLocs =
      activeLocationId === 'ALL'
        ? locations
        : locations.filter((l) => l.id === activeLocationId);
    return targetLocs.map((loc) => {
      const locBals = balances.filter((b) => b.locationId === loc.id);
      const total = locBals.reduce((s, b) => s + b.totalQty, 0);
      const available = locBals.reduce((s, b) => s + b.availableQty, 0);
      const reserved = locBals.reduce((s, b) => s + b.reservedQty, 0);
      const utilizationPct =
        loc.capacityUnits > 0 ? Math.min(100, Math.round((total / loc.capacityUnits) * 100)) : 0;
      return {
        id: loc.id,
        code: loc.code,
        name: loc.name.replace(' (Sample)', ''),
        city: loc.city,
        type: loc.type,
        available,
        reserved,
        total,
        capacity: loc.capacityUnits,
        utilizationPct,
      };
    });
  }, [locations, balances, activeLocationId]);

  const movementTrend = useMemo(() => {
    const byDate = new Map<string, { date: string; inbound: number; outbound: number }>();
    [...scopedMovements]
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
      .forEach((m) => {
        const key = m.timestamp.slice(5, 10);
        const existing = byDate.get(key) || { date: key, inbound: 0, outbound: 0 };
        if (m.quantityDelta >= 0) existing.inbound += m.quantityDelta;
        else existing.outbound += Math.abs(m.quantityDelta);
        byDate.set(key, existing);
      });
    return Array.from(byDate.values()).slice(-10);
  }, [scopedMovements]);

  const discrepancies = useMemo(() => {
    const items: Array<{
      id: string;
      source: 'Transfer' | 'Stock Count';
      ref: string;
      location: string;
      variance: number;
      status: string;
      route: string;
    }> = [];

    transfers.forEach((t) => {
      const shortQty = t.lines.reduce((s, l) => s + l.discrepancyQty, 0);
      if (shortQty > 0 || t.status === 'PARTIALLY_RECEIVED') {
        if (
          activeLocationId === 'ALL' ||
          t.sourceLocationId === activeLocationId ||
          t.destinationLocationId === activeLocationId
        ) {
          const destName =
            locations.find((l) => l.id === t.destinationLocationId)?.code ||
            t.destinationLocationId;
          items.push({
            id: `trf-${t.id}`,
            source: 'Transfer',
            ref: t.transferRef,
            location: destName,
            variance: -shortQty,
            status: t.status,
            route: '/transfers',
          });
        }
      }
    });

    stockCounts.forEach((c) => {
      const diff = c.lines.reduce((s, l) => s + l.differenceQty, 0);
      if (diff !== 0 && (activeLocationId === 'ALL' || c.locationId === activeLocationId)) {
        const locCode = locations.find((l) => l.id === c.locationId)?.code || c.locationId;
        items.push({
          id: `cnt-${c.id}`,
          source: 'Stock Count',
          ref: c.countRef,
          location: locCode,
          variance: diff,
          status: c.status,
          route: '/stock-counts',
        });
      }
    });

    return items;
  }, [transfers, stockCounts, locations, activeLocationId]);

  const serviceSummary = useMemo(() => {
    const scoped =
      activeLocationId === 'ALL'
        ? serviceRecords
        : serviceRecords.filter((r) => r.originLocationId === activeLocationId);
    const openCount = scoped.filter((r) =>
      ['REPORTED', 'APPROVED', 'SENT', 'UNDER_REPAIR'].includes(r.status),
    ).length;
    const repairedCount = scoped.filter((r) =>
      ['REPAIRED', 'RETURNED'].includes(r.status),
    ).length;
    return { items: scoped.slice(0, 4), total: scoped.length, openCount, repairedCount };
  }, [serviceRecords, activeLocationId]);

  const locationLabel = (id: string) =>
    locations.find((l) => l.id === id)?.name.replace(' (Sample)', '') || id;
  const productName = (id: string) =>
    products.find((p) => p.id === id)?.name || id;

  const handleQuickApproveTransfer = async (transferId: string, transferRef: string) => {
    setApprovingId(transferId);
    try {
      await inventoryService.approveTransfer(
        transferId,
        session?.user.fullName || 'Administrator',
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['transfers'] }),
        queryClient.invalidateQueries({ queryKey: ['activities'] }),
      ]);
      pushToast({
        tone: 'success',
        title: 'Transfer approved',
        description: `${transferRef} approved for dispatch.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Approval failed',
        description: err instanceof Error ? err.message : 'Unable to approve transfer.',
      });
    } finally {
      setApprovingId(null);
    }
  };

  return (
    <div className="space-y-6 animate-sr-enter">
      {/* Executive Header Banner (Soft Sand & Deep Plum) */}
      <section className="rounded-md border border-[#DFC798] bg-gradient-to-r from-[#F1DEB9]/70 via-[#FCFBF8] to-[#E7DDF2]/55 p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#49324F] text-[#FCFBF8]">
                <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="font-mono text-xs font-semibold tracking-[0.12em] text-[#49324F] uppercase">
                Administrator · Executive Control
              </span>
            </div>
            <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-[#20232C] sm:text-[26px]">
              Company Overview
            </h1>
            <p className="mt-1 text-xs text-[#4C524E] sm:text-[13px]">
              Monitor inventory operations across your entire organisation.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by warehouse or store"
              value={activeLocationId}
              onChange={(e) => setActiveLocationId(e.target.value)}
              className="h-9 rounded-md border border-[#D4C29F] bg-[#FCFBF8] px-3 text-xs font-medium text-[#20232C] focus:border-[#49324F] focus:outline-none"
            >
              <option value="ALL">All Locations ({locations.length})</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.code} · {loc.name.replace(' (Sample)', '')}
                </option>
              ))}
            </select>

            <div className="flex items-center rounded-md border border-[#D4C29F] bg-[#FCFBF8] p-0.5">
              <Calendar className="mx-2 h-3.5 w-3.5 text-[#49324F]" aria-hidden="true" />
              {(['7D', '30D', 'ALL'] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setDateWindow(w)}
                  className={`rounded-sm px-2.5 py-1 text-xs font-semibold transition-colors ${
                    dateWindow === w
                      ? 'bg-[#49324F] text-[#FCFBF8]'
                      : 'text-[#5B635E] hover:text-[#20232C]'
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 6 Executive KPI Cards */}
      <section className="grid grid-cols-2 gap-3.5 md:grid-cols-3 xl:grid-cols-6">
        {[
          {
            label: 'Total Inventory Units',
            value: formatNumber(kpis.totalUnits),
            sub: 'Across scoped facilities',
            accent: '#49324F',
            tint: '#E7DDF2',
          },
          {
            label: 'Available Stock',
            value: formatNumber(kpis.availableStock),
            sub: 'Ready for sale & transfer',
            accent: '#398F88',
            tint: '#A9C8B5',
          },
          {
            label: 'Reserved Stock',
            value: formatNumber(kpis.reservedStock),
            sub: 'Committed orders',
            accent: '#49324F',
            tint: '#E7DDF2',
          },
          {
            label: 'In-Transit Stock',
            value: formatNumber(kpis.inTransitStock),
            sub: 'Active branch dispatches',
            accent: '#A17415',
            tint: '#E6B84F',
          },
          {
            label: 'Low-Stock Products',
            value: formatNumber(kpis.lowStockProducts),
            sub: 'At or below reorder threshold',
            accent: '#B5382C',
            tint: '#E8796D',
          },
          {
            label: 'Pending Approvals',
            value: formatNumber(kpis.pendingApprovals),
            sub: `${pendingTransferApprovals.length} transfers · ${pendingCountApprovals.length} counts`,
            accent: '#49324F',
            tint: '#F1DEB9',
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="sr-card-interactive border-[#E2D8C7] bg-[#FCFBF8] p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-[#5B635E]">{kpi.label}</p>
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: kpi.accent }}
                aria-hidden="true"
              />
            </div>
            <p
              className="mt-2 font-mono text-2xl font-bold tabular-nums"
              style={{ color: kpi.accent }}
            >
              {kpi.value}
            </p>
            <p className="mt-1 text-[11px] text-[#5B635E]">{kpi.sub}</p>
          </div>
        ))}
      </section>

      {/* Sections 1, 2, 3: Company-Wide Distribution, Facility Comparison & Movement Trends */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* 1. Company-wide stock distribution */}
        <section className="rounded-md border border-[#E2D8C7] bg-[#FCFBF8] p-5 xl:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Company-Wide Stock Distribution
              </h2>
              <p className="text-xs text-[#5B635E]">Inventory pools by operational status</p>
            </div>
            <Boxes className="h-4 w-4 text-[#49324F]" aria-hidden="true" />
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={poolDistribution}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={48}
                  outerRadius={78}
                  paddingAngle={2}
                >
                  {poolDistribution.map((entry, idx) => (
                    <Cell key={entry.name} fill={POOL_COLORS[idx % POOL_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FCFBF8',
                    borderColor: '#E2D8C7',
                    fontSize: '12px',
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 border-t border-[#E2D8C7] pt-3">
            {poolDistribution.map((item, idx) => (
              <div key={item.name} className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-[#5B635E]">
                  <span
                    className="h-2.5 w-2.5 rounded-sm"
                    style={{ backgroundColor: POOL_COLORS[idx % POOL_COLORS.length] }}
                  />
                  {item.name}
                </span>
                <span className="font-mono font-semibold tabular-nums text-[#20232C]">
                  {formatNumber(item.value)}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* 2. Warehouse and store comparison */}
        <section className="rounded-md border border-[#E2D8C7] bg-[#FCFBF8] p-5 xl:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Warehouse &amp; Store Comparison
              </h2>
              <p className="text-xs text-[#5B635E]">Available vs. Reserved units per branch</p>
            </div>
            <Link
              to="/organisations?tab=LOCATIONS"
              className="text-xs font-semibold text-[#49324F] hover:underline"
            >
              All facilities
            </Link>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={locationComparison}
                margin={{ top: 6, right: 8, left: -16, bottom: 20 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E8E1D3" />
                <XAxis
                  dataKey="code"
                  tick={{ fontSize: 10, fill: '#5B635E' }}
                  angle={-25}
                  textAnchor="end"
                  height={44}
                />
                <YAxis tick={{ fontSize: 11, fill: '#5B635E' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FCFBF8',
                    borderColor: '#E2D8C7',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="available" name="Available" stackId="a" fill="#398F88" />
                <Bar dataKey="reserved" name="Reserved" stackId="a" fill="#49324F" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* 3. Inventory movement trends */}
        <section className="rounded-md border border-[#E2D8C7] bg-[#FCFBF8] p-5 xl:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Inventory Movement Trends
              </h2>
              <p className="text-xs text-[#5B635E]">Inbound vs. Outbound units ({dateWindow})</p>
            </div>
            <Link
              to="/inventory?tab=ledger"
              className="text-xs font-semibold text-[#398F88] hover:underline"
            >
              Ledger
            </Link>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={movementTrend} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E8E1D3" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#5B635E' }} />
                <YAxis tick={{ fontSize: 11, fill: '#5B635E' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FCFBF8',
                    borderColor: '#E2D8C7',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Area
                  type="monotone"
                  dataKey="inbound"
                  name="Inbound"
                  stroke="#398F88"
                  fill="#A9C8B5"
                  fillOpacity={0.55}
                />
                <Area
                  type="monotone"
                  dataKey="outbound"
                  name="Outbound"
                  stroke="#E8796D"
                  fill="#E8796D"
                  fillOpacity={0.25}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Sections 4 & 5: Recent Receiving Activity + Pending Transfer Approvals */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* 4. Recent receiving activity */}
        <section className="rounded-md border border-[#E2D8C7] bg-[#FCFBF8] p-5">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PackageCheck className="h-4 w-4 text-[#398F88]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Recent Receiving Activity
              </h2>
            </div>
            <Link
              to="/receiving"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#49324F] hover:underline"
            >
              <span>Receiving</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2D8C7] text-[11px] font-semibold text-[#5B635E]">
                <tr>
                  <th className="pb-2">GRN Ref</th>
                  <th className="pb-2">PO Number</th>
                  <th className="pb-2">Warehouse</th>
                  <th className="pb-2 text-right">Units</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2D8C7]">
                {receivingRecords.slice(0, 5).map((rec) => {
                  const units = rec.lines.reduce(
                    (s, l) => s + l.receivedQty + l.damagedQty,
                    0,
                  );
                  return (
                    <tr key={rec.id} className="hover:bg-[#F7F0E6]/60">
                      <td className="py-2.5 font-mono font-semibold text-[#398F88]">
                        {rec.grnReference}
                      </td>
                      <td className="py-2.5 font-mono text-[#20232C]">{rec.poNumber}</td>
                      <td className="py-2.5 text-[#5B635E]">{locationLabel(rec.warehouseId)}</td>
                      <td className="py-2.5 text-right font-mono font-semibold tabular-nums text-[#20232C]">
                        +{units}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* 5. Pending transfer approvals */}
        <section className="rounded-md border border-[#E2D8C7] bg-[#FCFBF8] p-5">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="h-4 w-4 text-[#49324F]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Pending Transfer Approvals ({pendingTransferApprovals.length})
              </h2>
            </div>
            <Link
              to="/transfers"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#49324F] hover:underline"
            >
              <span>All Transfers</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
          {pendingTransferApprovals.length === 0 ? (
            <div className="flex items-center gap-2 rounded-md border border-[#A9C8B5] bg-[#A9C8B5]/18 px-3.5 py-4 text-xs text-[#234D3A]">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>All requested inter-location transfers have been reviewed.</span>
            </div>
          ) : (
            <div className="divide-y divide-[#E2D8C7]">
              {pendingTransferApprovals.map((trf) => {
                const qty = trf.lines.reduce((s, l) => s + l.requestedQty, 0);
                return (
                  <div
                    key={trf.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-[#49324F]">
                          {trf.transferRef}
                        </span>
                        <StatusTag label={trf.status} />
                      </div>
                      <p className="mt-1 text-[#5B635E]">
                        {locationLabel(trf.sourceLocationId)} →{' '}
                        {locationLabel(trf.destinationLocationId)} · {qty} units
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={approvingId === trf.id}
                      onClick={() => handleQuickApproveTransfer(trf.id, trf.transferRef)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#49324F] px-3 text-xs font-semibold text-[#FCFBF8] transition-colors hover:bg-[#3A273F] disabled:opacity-55"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{approvingId === trf.id ? 'Approving...' : 'Approve'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Sections 6, 7, 8: Discrepancies, Service-Centre Overview & Recent System Activity */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        {/* 6. Stock discrepancies requiring attention */}
        <section className="rounded-md border border-[#E2D8C7] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-[#B5382C]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Stock Discrepancies ({discrepancies.length})
              </h2>
            </div>
            <Link
              to="/stock-counts"
              className="text-xs font-semibold text-[#49324F] hover:underline"
            >
              Review
            </Link>
          </div>
          {discrepancies.length === 0 ? (
            <p className="rounded-md border border-[#A9C8B5] bg-[#A9C8B5]/15 px-3 py-4 text-xs text-[#234D3A]">
              No unresolved transfer shortages or cycle count variances.
            </p>
          ) : (
            <div className="divide-y divide-[#E2D8C7]">
              {discrepancies.slice(0, 5).map((item) => (
                <Link
                  key={item.id}
                  to={item.route}
                  className="flex items-center justify-between gap-2 py-2.5 text-xs hover:bg-[#F7F0E6]/60"
                >
                  <div>
                    <p className="font-mono font-semibold text-[#20232C]">{item.ref}</p>
                    <p className="text-[11px] text-[#5B635E]">
                      {item.source} · {item.location}
                    </p>
                  </div>
                  <div className="text-right">
                    <span
                      className={`font-mono font-bold tabular-nums ${
                        item.variance < 0 ? 'text-[#B5382C]' : 'text-[#398F88]'
                      }`}
                    >
                      {item.variance > 0 ? `+${item.variance}` : item.variance}
                    </span>
                    <p className="text-[10px] text-[#5B635E]">{item.status.replace(/_/g, ' ')}</p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* 7. Service-centre overview */}
        <section className="rounded-md border border-[#E2D8C7] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-[#B83F78]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Service-Centre Overview
              </h2>
            </div>
            <Link
              to="/service-centre"
              className="text-xs font-semibold text-[#49324F] hover:underline"
            >
              Service Queue
            </Link>
          </div>
          <div className="mb-3 grid grid-cols-3 gap-2 rounded-md border border-[#E2D8C7] bg-[#F7F0E6]/65 p-2.5 text-center text-xs">
            <div>
              <p className="text-[11px] text-[#5B635E]">Total RMA</p>
              <p className="font-mono text-base font-bold tabular-nums text-[#20232C]">
                {serviceSummary.total}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#5B635E]">In Repair</p>
              <p className="font-mono text-base font-bold tabular-nums text-[#E8796D]">
                {serviceSummary.openCount}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#5B635E]">Returned</p>
              <p className="font-mono text-base font-bold tabular-nums text-[#398F88]">
                {serviceSummary.repairedCount}
              </p>
            </div>
          </div>
          <div className="divide-y divide-[#E2D8C7]">
            {serviceSummary.items.map((rec) => (
              <div key={rec.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-medium text-[#20232C]">
                    {productName(rec.productId)}
                  </p>
                  <p className="truncate font-mono text-[11px] text-[#5B635E]">
                    {rec.ticketRef} · {rec.identifier}
                  </p>
                </div>
                <StatusTag label={rec.status} />
              </div>
            ))}
          </div>
        </section>

        {/* 8. Recent system activity */}
        <section className="rounded-md border border-[#E2D8C7] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#398F88]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Recent System Activity
              </h2>
            </div>
            <Link
              to="/activity-log"
              className="text-xs font-semibold text-[#49324F] hover:underline"
            >
              Audit Log
            </Link>
          </div>
          <div className="divide-y divide-[#E2D8C7]">
            {activities.slice(0, 5).map((act) => (
              <div key={act.id} className="py-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#20232C]">{act.employeeName}</span>
                  <span className="font-mono text-[10px] text-[#5B635E]">
                    {formatDateTime(act.timestamp)}
                  </span>
                </div>
                <p className="mt-0.5 text-[#5B635E]">{act.operation}</p>
                <p className="mt-0.5 font-mono text-[10px] text-[#49324F]">
                  {act.module} · {act.transactionRef}
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Pending Stock Count Approval Callout if any */}
      {pendingCountApprovals.length > 0 && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#E6B84F]/65 bg-[#F1DEB9]/45 px-5 py-3.5 text-xs">
          <div className="flex items-center gap-2.5 text-[#20232C]">
            <ClipboardCheck className="h-4 w-4 text-[#49324F]" aria-hidden="true" />
            <span>
              <strong>{pendingCountApprovals.length}</strong> stock count sheet(s) pending supervisor
              approval before ledger adjustment posting.
            </span>
          </div>
          <Link
            to="/stock-counts"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#49324F] px-3 font-semibold text-[#FCFBF8] hover:bg-[#3A273F]"
          >
            <Truck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Review Stock Counts</span>
          </Link>
        </section>
      )}
    </div>
  );
};
