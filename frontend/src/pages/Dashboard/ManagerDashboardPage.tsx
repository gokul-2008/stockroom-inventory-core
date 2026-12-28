import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  BarChart3,
  Boxes,
  ClipboardCheck,
  MapPin,
  PackageCheck,
  Send,
  Truck,
  Wrench,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import {
  useActivities,
  useInventoryBalances,
  useLocations,
  useProducts,
  usePurchaseOrders,
  useStockCounts,
  useStockMovements,
  useTransfers,
} from '../../hooks/useInventoryData';
import { getPermittedLocations } from '../../auth/rbac';
import { inventoryService } from '../../services/inventoryService';
import { StatusTag } from '../../components/common/StatusTag';
import { formatDateTime, formatNumber } from '../../utils/formatters';

const CONDITION_COLORS = ['#27845F', '#234D3A', '#E6B84F', '#E8796D', '#8C7BA6'];

export const ManagerDashboardPage: React.FC = () => {
  const { session, activeLocationId, setActiveLocationId, pushToast } = useAppContext();
  const queryClient = useQueryClient();
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);

  const { data: allLocations = [] } = useLocations();
  const { data: products = [] } = useProducts();
  const { data: balances = [] } = useInventoryBalances();
  const { data: transfers = [] } = useTransfers();
  const { data: purchaseOrders = [] } = usePurchaseOrders();
  const { data: stockCounts = [] } = useStockCounts();
  const { data: movements = [] } = useStockMovements();
  const { data: activities = [] } = useActivities();

  const permittedLocations = useMemo(
    () => getPermittedLocations(session, allLocations),
    [session, allLocations],
  );

  const activeScopeIds = useMemo(() => {
    if (activeLocationId === 'ALL') {
      return new Set(permittedLocations.map((l) => l.id));
    }
    const allowed = permittedLocations.some((l) => l.id === activeLocationId);
    if (allowed) return new Set([activeLocationId]);
    const fallbackId = permittedLocations[0]?.id || session?.user.primaryLocationId;
    return new Set(fallbackId ? [fallbackId] : []);
  }, [activeLocationId, permittedLocations, session?.user.primaryLocationId]);

  const primaryAssignedLocation =
    permittedLocations.find((l) => activeScopeIds.has(l.id)) || permittedLocations[0];

  const assignedHeadingLabel =
    activeLocationId === 'ALL' && permittedLocations.length > 1
      ? permittedLocations.map((l) => l.name.replace(' (Sample)', '')).join(' · ')
      : primaryAssignedLocation?.name || 'Assigned Location';

  const scopedBalances = useMemo(
    () => balances.filter((b) => activeScopeIds.has(b.locationId)),
    [balances, activeScopeIds],
  );

  const incomingTransfers = useMemo(
    () =>
      transfers.filter(
        (t) =>
          activeScopeIds.has(t.destinationLocationId) &&
          !['COMPLETED', 'CANCELLED'].includes(t.status),
      ),
    [transfers, activeScopeIds],
  );

  const outgoingTransfers = useMemo(
    () =>
      transfers.filter(
        (t) =>
          activeScopeIds.has(t.sourceLocationId) &&
          !['COMPLETED', 'CANCELLED'].includes(t.status),
      ),
    [transfers, activeScopeIds],
  );

  const pendingPOs = useMemo(
    () =>
      purchaseOrders.filter(
        (po) =>
          po.status !== 'COMPLETED' && activeScopeIds.has(po.destinationWarehouseId),
      ),
    [purchaseOrders, activeScopeIds],
  );

  const lowStockItems = useMemo(
    () => scopedBalances.filter((b) => b.availableQty <= b.reorderLevel),
    [scopedBalances],
  );

  const kpis = useMemo(() => {
    const totalStock = scopedBalances.reduce((s, b) => s + b.totalQty, 0);
    const availableUnits = scopedBalances.reduce((s, b) => s + b.availableQty, 0);
    const awaitingInboundReceipt = incomingTransfers.filter((t) =>
      ['DISPATCHED', 'IN_TRANSIT', 'PARTIALLY_RECEIVED'].includes(t.status),
    ).length;
    const pendingReceipts = awaitingInboundReceipt + pendingPOs.length;

    return {
      totalStock,
      availableUnits,
      incomingCount: incomingTransfers.length,
      outgoingCount: outgoingTransfers.length,
      lowStockCount: lowStockItems.length,
      pendingReceipts,
    };
  }, [
    scopedBalances,
    incomingTransfers,
    outgoingTransfers.length,
    lowStockItems.length,
    pendingPOs.length,
  ]);

  const conditionChartData = useMemo(() => {
    return [
      {
        condition: 'Available',
        units: scopedBalances.reduce((s, b) => s + b.availableQty, 0),
      },
      {
        condition: 'Reserved',
        units: scopedBalances.reduce((s, b) => s + b.reservedQty, 0),
      },
      {
        condition: 'Demo',
        units: scopedBalances.reduce((s, b) => s + b.demoQty, 0),
      },
      {
        condition: 'Damaged',
        units: scopedBalances.reduce((s, b) => s + b.damagedQty, 0),
      },
      {
        condition: 'In-Transit',
        units: scopedBalances.reduce((s, b) => s + b.inTransitQty, 0),
      },
    ];
  }, [scopedBalances]);

  const scopedCounts = useMemo(
    () => stockCounts.filter((c) => activeScopeIds.has(c.locationId)),
    [stockCounts, activeScopeIds],
  );

  const countDiscrepancies = useMemo(
    () =>
      scopedCounts.filter((c) => c.lines.some((l) => l.differenceQty !== 0)),
    [scopedCounts],
  );

  const scopedMovements = useMemo(
    () => movements.filter((m) => activeScopeIds.has(m.locationId)).slice(0, 6),
    [movements, activeScopeIds],
  );

  const scopedActivities = useMemo(
    () => activities.filter((a) => activeScopeIds.has(a.locationId)).slice(0, 5),
    [activities, activeScopeIds],
  );

  const locationCode = (id: string) =>
    allLocations.find((l) => l.id === id)?.code || id;
  const locationName = (id: string) =>
    allLocations.find((l) => l.id === id)?.name.replace(' (Sample)', '') || id;
  const productName = (id: string) =>
    products.find((p) => p.id === id)?.name || id;

  const handleDispatchTransfer = async (transferId: string, ref: string) => {
    setDispatchingId(transferId);
    try {
      await inventoryService.dispatchTransfer(
        transferId,
        session?.user.fullName || 'Branch Manager',
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['transfers'] }),
        queryClient.invalidateQueries({ queryKey: ['balances'] }),
        queryClient.invalidateQueries({ queryKey: ['movements'] }),
        queryClient.invalidateQueries({ queryKey: ['activities'] }),
      ]);
      pushToast({
        tone: 'success',
        title: 'Transfer dispatched',
        description: `${ref} stock moved to in-transit custody.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Dispatch failed',
        description: err instanceof Error ? err.message : 'Unable to dispatch transfer.',
      });
    } finally {
      setDispatchingId(null);
    }
  };

  const MANAGER_ACTIONS = [
    { label: 'Receive stock', to: '/receiving', icon: PackageCheck, bg: '#234D3A' },
    { label: 'Create transfer request', to: '/transfers', icon: ArrowLeftRight, bg: '#27845F' },
    { label: 'Dispatch approved transfers', to: '/transfers', icon: Send, bg: '#234D3A' },
    { label: 'Confirm received stock', to: '/transfers', icon: ArrowDownToLine, bg: '#27845F' },
    { label: 'Conduct stock counts', to: '/stock-counts', icon: ClipboardCheck, bg: '#49324F' },
    { label: 'Report damaged items', to: '/service-centre', icon: Wrench, bg: '#B5382C' },
    { label: 'View location reports', to: '/reports', icon: BarChart3, bg: '#234D3A' },
  ];

  return (
    <div className="space-y-6 animate-sr-enter">
      {/* Location Operations Header */}
      <section className="rounded-md border border-[#BBDAC6] bg-gradient-to-r from-[#DCEFE2]/80 via-[#FCFBF8] to-[#E7DDF2]/40 p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#234D3A] text-[#FCFBF8]">
                <MapPin className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="font-mono text-xs font-semibold tracking-[0.12em] text-[#234D3A] uppercase">
                Manager Scope · {primaryAssignedLocation?.type.replace('_', ' ') || 'Facility'}
              </span>
            </div>
            <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-[#20232C] sm:text-[26px]">
              Location Operations
            </h1>
            <p className="mt-1 text-xs font-medium text-[#234D3A] sm:text-[13px]">
              {assignedHeadingLabel}
              {primaryAssignedLocation
                ? ` · ${primaryAssignedLocation.city} (${primaryAssignedLocation.code})`
                : ''}
            </p>
          </div>

          {permittedLocations.length > 1 && (
            <select
              aria-label="Select assigned location"
              value={activeLocationId}
              onChange={(e) => setActiveLocationId(e.target.value)}
              className="h-9 rounded-md border border-[#BBDAC6] bg-[#FCFBF8] px-3 text-xs font-medium text-[#20232C] focus:border-[#234D3A] focus:outline-none"
            >
              <option value="ALL">
                All Assigned Locations ({permittedLocations.length})
              </option>
              {permittedLocations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.code} · {loc.name.replace(' (Sample)', '')}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* 7 Manager Quick Actions */}
        <div className="mt-4 flex flex-wrap gap-2 border-t border-[#C4DDD0] pt-4">
          {MANAGER_ACTIONS.map((action) => {
            const Icon = action.icon;
            return (
              <Link
                key={action.label}
                to={action.to}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#234D3A]/20 bg-[#FCFBF8] px-3 text-xs font-semibold text-[#234D3A] transition-colors hover:bg-[#234D3A] hover:text-[#FCFBF8]"
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{action.label}</span>
              </Link>
            );
          })}
        </div>
      </section>

      {/* 6 Location-Scoped KPI Cards */}
      <section className="grid grid-cols-2 gap-3.5 md:grid-cols-3 xl:grid-cols-6">
        {[
          {
            label: 'Total Location Stock',
            value: formatNumber(kpis.totalStock),
            sub: 'Assigned facility balance',
            color: '#234D3A',
          },
          {
            label: 'Available Units',
            value: formatNumber(kpis.availableUnits),
            sub: 'Sellable / dispatchable',
            color: '#27845F',
          },
          {
            label: 'Incoming Transfers',
            value: formatNumber(kpis.incomingCount),
            sub: 'Inbound branch orders',
            color: '#234D3A',
          },
          {
            label: 'Outgoing Transfers',
            value: formatNumber(kpis.outgoingCount),
            sub: 'Outbound branch orders',
            color: '#A17415',
          },
          {
            label: 'Low-Stock Products',
            value: formatNumber(kpis.lowStockCount),
            sub: 'SKUs at/below reorder',
            color: '#B5382C',
          },
          {
            label: 'Pending Receipts',
            value: formatNumber(kpis.pendingReceipts),
            sub: 'Open POs & arrived stock',
            color: '#5147A8',
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="sr-card-interactive border-[#D9D6CC] bg-[#FCFBF8] p-4"
          >
            <p className="text-xs font-medium text-[#5B635E]">{kpi.label}</p>
            <p
              className="mt-2 font-mono text-2xl font-bold tabular-nums"
              style={{ color: kpi.color }}
            >
              {kpi.value}
            </p>
            <p className="mt-1 text-[11px] text-[#5B635E]">{kpi.sub}</p>
          </div>
        ))}
      </section>

      {/* Sections 1, 2, 3: Location Stock Overview, Incoming Inventory, Outgoing Inventory */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* 1. Location stock overview */}
        <section className="rounded-md border border-[#D9D6CC] bg-[#FCFBF8] p-5 xl:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Boxes className="h-4 w-4 text-[#27845F]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Location Stock Overview
              </h2>
            </div>
            <Link to="/inventory" className="text-xs font-semibold text-[#234D3A] hover:underline">
              Full Balance
            </Link>
          </div>
          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={conditionChartData}
                margin={{ top: 6, right: 8, left: -18, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E2D8" />
                <XAxis dataKey="condition" tick={{ fontSize: 11, fill: '#5B635E' }} />
                <YAxis tick={{ fontSize: 11, fill: '#5B635E' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FCFBF8',
                    borderColor: '#D9D6CC',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="units" name="Units" radius={[3, 3, 0, 0]}>
                  {conditionChartData.map((entry, idx) => (
                    <Cell
                      key={entry.condition}
                      fill={CONDITION_COLORS[idx % CONDITION_COLORS.length]}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 divide-y divide-[#E5E2D8] border-t border-[#E5E2D8] pt-2">
            {scopedBalances.slice(0, 4).map((b) => (
              <div key={b.id} className="flex items-center justify-between py-2 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-medium text-[#20232C]">
                    {productName(b.productId)}
                  </p>
                  <p className="font-mono text-[11px] text-[#5B635E]">{b.sku}</p>
                </div>
                <div className="text-right font-mono">
                  <span className="font-semibold tabular-nums text-[#27845F]">
                    {b.availableQty} avail
                  </span>
                  <span className="block text-[10px] text-[#5B635E]">
                    {b.reservedQty} res · {b.demoQty} demo
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* 2. Incoming inventory */}
        <section className="rounded-md border border-[#D9D6CC] bg-[#FCFBF8] p-5 xl:col-span-3">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ArrowDownToLine className="h-4 w-4 text-[#27845F]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Incoming Inventory
              </h2>
            </div>
            <Link to="/transfers" className="text-xs font-semibold text-[#234D3A] hover:underline">
              Transfers
            </Link>
          </div>
          {incomingTransfers.length === 0 ? (
            <p className="rounded-md border border-[#DCEFE2] bg-[#DCEFE2]/55 px-3 py-4 text-xs text-[#234D3A]">
              No incoming branch transfers pending arrival.
            </p>
          ) : (
            <div className="divide-y divide-[#E5E2D8]">
              {incomingTransfers.map((t) => {
                const qty = t.lines.reduce((s, l) => s + l.requestedQty, 0);
                return (
                  <div key={t.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#234D3A]">
                        {t.transferRef}
                      </span>
                      <StatusTag label={t.status} />
                    </div>
                    <p className="mt-1 text-[#5B635E]">
                      From {locationCode(t.sourceLocationId)} · {qty} units
                    </p>
                    {['DISPATCHED', 'IN_TRANSIT'].includes(t.status) && (
                      <Link
                        to="/transfers"
                        className="mt-1.5 inline-block text-[11px] font-semibold text-[#27845F] hover:underline"
                      >
                        Confirm received stock →
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 3. Outgoing inventory */}
        <section className="rounded-md border border-[#D9D6CC] bg-[#FCFBF8] p-5 xl:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ArrowUpFromLine className="h-4 w-4 text-[#A17415]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Outgoing Inventory
              </h2>
            </div>
            <Link to="/transfers" className="text-xs font-semibold text-[#234D3A] hover:underline">
              Pipeline
            </Link>
          </div>
          {outgoingTransfers.length === 0 ? (
            <p className="rounded-md border border-[#E5E2D8] bg-[#F3F1EB] px-3 py-4 text-xs text-[#5B635E]">
              No active outgoing transfers from your assigned location(s).
            </p>
          ) : (
            <div className="divide-y divide-[#E5E2D8]">
              {outgoingTransfers.map((t) => {
                const qty = t.lines.reduce((s, l) => s + l.requestedQty, 0);
                return (
                  <div
                    key={t.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-[#20232C]">
                          {t.transferRef}
                        </span>
                        <StatusTag label={t.status} />
                      </div>
                      <p className="mt-1 text-[#5B635E]">
                        To {locationName(t.destinationLocationId)} · {qty} units
                      </p>
                    </div>
                    {t.status === 'APPROVED' && (
                      <button
                        type="button"
                        disabled={dispatchingId === t.id}
                        onClick={() => handleDispatchTransfer(t.id, t.transferRef)}
                        className="inline-flex h-8 items-center gap-1 rounded-md bg-[#234D3A] px-2.5 text-xs font-semibold text-[#FCFBF8] hover:bg-[#1B3C2D] disabled:opacity-55"
                      >
                        <Truck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{dispatchingId === t.id ? 'Sending...' : 'Dispatch'}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Sections 4 & 5: Pending Receiving Tasks + Transfer Status Summary */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* 4. Pending receiving tasks */}
        <section className="rounded-md border border-[#D9D6CC] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PackageCheck className="h-4 w-4 text-[#27845F]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Pending Receiving Tasks
              </h2>
            </div>
            <Link to="/receiving" className="text-xs font-semibold text-[#234D3A] hover:underline">
              Open Receiving
            </Link>
          </div>
          {pendingPOs.length === 0 && incomingTransfers.length === 0 ? (
            <p className="rounded-md border border-[#DCEFE2] bg-[#DCEFE2]/55 px-3 py-4 text-xs text-[#234D3A]">
              All scheduled supplier POs and branch receipts are complete.
            </p>
          ) : (
            <div className="divide-y divide-[#E5E2D8]">
              {pendingPOs.map((po) => {
                const ordered = po.lines.reduce((s, l) => s + l.orderedQty, 0);
                const received = po.lines.reduce((s, l) => s + l.previouslyReceivedQty, 0);
                return (
                  <div
                    key={po.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-mono font-semibold text-[#234D3A]">{po.poNumber}</p>
                      <p className="text-[#5B635E]">
                        {po.supplierName} · {received}/{ordered} received
                      </p>
                    </div>
                    <Link
                      to="/receiving"
                      className="rounded-md border border-[#234D3A]/30 px-2.5 py-1 text-xs font-semibold text-[#234D3A] hover:bg-[#DCEFE2]"
                    >
                      Receive
                    </Link>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 5. Transfer status */}
        <section className="rounded-md border border-[#D9D6CC] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="h-4 w-4 text-[#234D3A]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Location Transfer Status
              </h2>
            </div>
            <Link to="/transfers" className="text-xs font-semibold text-[#234D3A] hover:underline">
              Manage Transfers
            </Link>
          </div>
          <div className="grid grid-cols-3 gap-2.5 text-center text-xs">
            <div className="rounded-md border border-[#E5E2D8] bg-[#F3F1EB] p-3">
              <p className="text-[11px] text-[#5B635E]">Incoming Active</p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#27845F]">
                {incomingTransfers.length}
              </p>
            </div>
            <div className="rounded-md border border-[#E5E2D8] bg-[#F3F1EB] p-3">
              <p className="text-[11px] text-[#5B635E]">Outgoing Active</p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#A17415]">
                {outgoingTransfers.length}
              </p>
            </div>
            <div className="rounded-md border border-[#E5E2D8] bg-[#F3F1EB] p-3">
              <p className="text-[11px] text-[#5B635E]">Completed</p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#234D3A]">
                {
                  transfers.filter(
                    (t) =>
                      t.status === 'COMPLETED' &&
                      (activeScopeIds.has(t.sourceLocationId) ||
                        activeScopeIds.has(t.destinationLocationId)),
                  ).length
                }
              </p>
            </div>
          </div>
        </section>
      </div>

      {/* Sections 6, 7, 8: Low-Stock Alerts, Stock-Count Discrepancies, Recent Location Activity */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        {/* 6. Low-stock alerts */}
        <section className="rounded-md border border-[#D9D6CC] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-[#B5382C]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Low-Stock Alerts ({lowStockItems.length})
              </h2>
            </div>
            <Link to="/transfers" className="text-xs font-semibold text-[#234D3A] hover:underline">
              Request Stock
            </Link>
          </div>
          {lowStockItems.length === 0 ? (
            <p className="rounded-md border border-[#DCEFE2] bg-[#DCEFE2]/55 px-3 py-4 text-xs text-[#234D3A]">
              All SKUs at your location(s) are above reorder threshold.
            </p>
          ) : (
            <div className="divide-y divide-[#E5E2D8]">
              {lowStockItems.slice(0, 5).map((b) => (
                <div key={b.id} className="flex items-center justify-between py-2 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#20232C]">
                      {productName(b.productId)}
                    </p>
                    <p className="font-mono text-[11px] text-[#5B635E]">{b.sku}</p>
                  </div>
                  <span className="shrink-0 font-mono font-bold tabular-nums text-[#B5382C]">
                    {b.availableQty} / {b.reorderLevel}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 7. Stock-count discrepancies */}
        <section className="rounded-md border border-[#D9D6CC] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-[#5147A8]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Stock-Count Discrepancies
              </h2>
            </div>
            <Link
              to="/stock-counts?filter=discrepancies"
              className="text-xs font-semibold text-[#234D3A] hover:underline"
            >
              Inspect
            </Link>
          </div>
          {countDiscrepancies.length === 0 ? (
            <p className="rounded-md border border-[#DCEFE2] bg-[#DCEFE2]/55 px-3 py-4 text-xs text-[#234D3A]">
              No cycle count variances logged at your location(s).
            </p>
          ) : (
            <div className="divide-y divide-[#E5E2D8]">
              {countDiscrepancies.slice(0, 5).map((c) => {
                const net = c.lines.reduce((s, l) => s + l.differenceQty, 0);
                return (
                  <div key={c.id} className="flex items-center justify-between py-2 text-xs">
                    <div>
                      <p className="font-mono font-semibold text-[#20232C]">{c.countRef}</p>
                      <p className="text-[11px] text-[#5B635E]">
                        {c.assignedEmployeeName} · {c.scheduledDate}
                      </p>
                    </div>
                    <div className="text-right">
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          net < 0 ? 'text-[#B5382C]' : 'text-[#27845F]'
                        }`}
                      >
                        {net > 0 ? `+${net}` : net}
                      </span>
                      <div className="mt-0.5">
                        <StatusTag label={c.status} />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 8. Recent location activity */}
        <section className="rounded-md border border-[#D9D6CC] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#20232C]">
              Recent Location Activity
            </h2>
            <Link
              to="/inventory?tab=ledger"
              className="text-xs font-semibold text-[#234D3A] hover:underline"
            >
              Ledger
            </Link>
          </div>
          <div className="divide-y divide-[#E5E2D8]">
            {scopedMovements.length > 0
              ? scopedMovements.slice(0, 5).map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[#20232C]">
                        {m.movementType.replace(/_/g, ' ')}
                      </p>
                      <p className="truncate font-mono text-[11px] text-[#5B635E]">
                        {m.sku} · {m.responsibleEmployeeName}
                      </p>
                    </div>
                    <div className="text-right">
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          m.quantityDelta >= 0 ? 'text-[#27845F]' : 'text-[#B5382C]'
                        }`}
                      >
                        {m.quantityDelta >= 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                      </span>
                      <p className="font-mono text-[10px] text-[#5B635E]">
                        {formatDateTime(m.timestamp)}
                      </p>
                    </div>
                  </div>
                ))
              : scopedActivities.map((a) => (
                  <div key={a.id} className="py-2 text-xs">
                    <p className="font-medium text-[#20232C]">{a.operation}</p>
                    <p className="font-mono text-[10px] text-[#5B635E]">
                      {a.employeeName} · {formatDateTime(a.timestamp)}
                    </p>
                  </div>
                ))}
          </div>
        </section>
      </div>
    </div>
  );
};
