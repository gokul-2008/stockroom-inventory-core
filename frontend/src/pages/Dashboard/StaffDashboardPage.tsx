import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowLeftRight,
  CheckCircle2,
  ClipboardCheck,
  PackageCheck,
  Search,
  Wrench,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import {
  useInventoryBalances,
  useLocations,
  useProducts,
  usePurchaseOrders,
  useSerializedDevices,
  useServiceRecords,
  useStockCounts,
  useStockMovements,
  useTransfers,
} from '../../hooks/useInventoryData';
import { getPermittedLocations } from '../../auth/rbac';
import { StatusTag } from '../../components/common/StatusTag';
import { formatDateTime, formatNumber } from '../../utils/formatters';

export const StaffDashboardPage: React.FC = () => {
  const { session, activeLocationId, pushToast } = useAppContext();

  const { data: allLocations = [] } = useLocations();
  const { data: products = [] } = useProducts();
  const { data: balances = [] } = useInventoryBalances();
  const { data: devices = [] } = useSerializedDevices();
  const { data: purchaseOrders = [] } = usePurchaseOrders();
  const { data: stockCounts = [] } = useStockCounts();
  const { data: transfers = [] } = useTransfers();
  const { data: serviceRecords = [] } = useServiceRecords();
  const { data: movements = [] } = useStockMovements();

  const [quickQuery, setQuickQuery] = useState('');
  const [completedTaskIds, setCompletedTaskIds] = useState<string[]>([]);

  const permittedLocations = useMemo(
    () => getPermittedLocations(session, allLocations),
    [session, allLocations],
  );

  const scopeLocationIds = useMemo(() => {
    if (activeLocationId !== 'ALL' && permittedLocations.some((l) => l.id === activeLocationId)) {
      return new Set([activeLocationId]);
    }
    return new Set(permittedLocations.map((l) => l.id));
  }, [activeLocationId, permittedLocations]);

  const activeBranchName =
    permittedLocations.find((l) => scopeLocationIds.has(l.id))?.name.replace(' (Sample)', '') ||
    'Assigned Branch';

  const pendingReceivingPOs = useMemo(
    () =>
      purchaseOrders.filter(
        (po) =>
          po.status !== 'COMPLETED' &&
          (scopeLocationIds.has(po.destinationWarehouseId) ||
            session?.user.role === 'INVENTORY_ANALYST'),
      ),
    [purchaseOrders, scopeLocationIds, session?.user.role],
  );

  const staffStockCounts = useMemo(
    () =>
      stockCounts.filter(
        (c) =>
          scopeLocationIds.has(c.locationId) || c.assignedEmployeeId === session?.user.id,
      ),
    [stockCounts, scopeLocationIds, session?.user.id],
  );

  const pendingCounts = useMemo(
    () =>
      staffStockCounts.filter((c) =>
        ['DRAFT', 'IN_PROGRESS', 'PENDING_APPROVAL'].includes(c.status),
      ),
    [staffStockCounts],
  );

  const transferTasks = useMemo(
    () =>
      transfers.filter(
        (t) =>
          !['COMPLETED', 'CANCELLED'].includes(t.status) &&
          (scopeLocationIds.has(t.sourceLocationId) ||
            scopeLocationIds.has(t.destinationLocationId)),
      ),
    [transfers, scopeLocationIds],
  );

  const damagedReports = useMemo(
    () =>
      serviceRecords.filter(
        (r) =>
          scopeLocationIds.has(r.originLocationId) ||
          session?.user.role === 'SERVICE_COORDINATOR',
      ),
    [serviceRecords, scopeLocationIds, session?.user.role],
  );

  const pendingTasks = useMemo(() => {
    const list: Array<{
      id: string;
      category: string;
      title: string;
      meta: string;
      route: string;
      accent: string;
    }> = [];

    pendingReceivingPOs.forEach((po) => {
      list.push({
        id: `po-${po.id}`,
        category: 'Receiving',
        title: `Receive shipment ${po.poNumber}`,
        meta: `${po.supplierName} · ${po.lines.length} line(s)`,
        route: '/receiving',
        accent: '#398F88',
      });
    });

    pendingCounts.forEach((c) => {
      list.push({
        id: `cnt-${c.id}`,
        category: 'Stock Count',
        title: `Physical count ${c.countRef}`,
        meta: `${c.status.replace(/_/g, ' ')} · Scheduled ${c.scheduledDate}`,
        route: '/stock-counts',
        accent: '#5147A8',
      });
    });

    transferTasks.slice(0, 3).forEach((t) => {
      list.push({
        id: `trf-${t.id}`,
        category: 'Transfer',
        title: `Handle transfer ${t.transferRef}`,
        meta: `${t.status.replace(/_/g, ' ')} · ${t.lines.length} SKU(s)`,
        route: '/transfers',
        accent: '#E99548',
      });
    });

    damagedReports
      .filter((r) => ['REPORTED', 'APPROVED'].includes(r.status))
      .slice(0, 2)
      .forEach((r) => {
        list.push({
          id: `rma-${r.id}`,
          category: 'Damaged Item',
          title: `Process faulty unit ${r.ticketRef}`,
          meta: `${r.identifier} · ${r.reportedFault}`,
          route: '/service-centre',
          accent: '#E8796D',
        });
      });

    return list;
  }, [pendingReceivingPOs, pendingCounts, transferTasks, damagedReports]);

  const completedCount = useMemo(() => {
    const approvedCounts = staffStockCounts.filter((c) => c.status === 'APPROVED').length;
    return approvedCounts + completedTaskIds.length;
  }, [staffStockCounts, completedTaskIds.length]);

  const quickSearchMatches = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    const scopedBals = balances.filter((b) => scopeLocationIds.has(b.locationId));

    if (!q) {
      return scopedBals.slice(0, 5).map((b) => {
        const prod = products.find((p) => p.id === b.productId);
        return {
          id: b.id,
          title: prod?.name || b.sku,
          sku: b.sku,
          available: b.availableQty,
          reserved: b.reservedQty,
          type: 'SKU' as const,
        };
      });
    }

    const results: Array<{
      id: string;
      title: string;
      sku: string;
      available: number;
      reserved: number;
      type: 'SKU' | 'SERIAL';
    }> = [];

    scopedBals.forEach((b) => {
      const prod = products.find((p) => p.id === b.productId);
      if (
        b.sku.toLowerCase().includes(q) ||
        (prod?.name.toLowerCase().includes(q) ?? false) ||
        (prod?.brand.toLowerCase().includes(q) ?? false)
      ) {
        results.push({
          id: b.id,
          title: prod?.name || b.sku,
          sku: b.sku,
          available: b.availableQty,
          reserved: b.reservedQty,
          type: 'SKU',
        });
      }
    });

    devices.forEach((d) => {
      if (
        scopeLocationIds.has(d.locationId) &&
        (d.identifier.toLowerCase().includes(q) || d.sku.toLowerCase().includes(q))
      ) {
        const prod = products.find((p) => p.id === d.productId);
        results.push({
          id: d.id,
          title: `${d.identifier} (${prod?.name || d.sku})`,
          sku: `${d.sku} · ${d.status.replace(/_/g, ' ')}`,
          available: d.status === 'IN_STOCK' ? 1 : 0,
          reserved: d.status === 'RESERVED' ? 1 : 0,
          type: 'SERIAL',
        });
      }
    });

    return results.slice(0, 6);
  }, [quickQuery, balances, products, devices, scopeLocationIds]);

  const recentMovements = useMemo(
    () =>
      movements
        .filter((m) => scopeLocationIds.has(m.locationId))
        .slice(0, 6),
    [movements, scopeLocationIds],
  );

  const toggleTaskCheck = (id: string, title: string) => {
    setCompletedTaskIds((prev) => {
      const exists = prev.includes(id);
      if (!exists) {
        pushToast({
          tone: 'success',
          title: 'Shift task checked',
          description: `${title} marked verified on your daily checklist.`,
        });
        return [...prev, id];
      }
      return prev.filter((item) => item !== id);
    });
  };

  const productName = (id: string) => products.find((p) => p.id === id)?.name || id;

  const STAFF_QUICK_ACTIONS = [
    { label: 'Search Product', to: '/products', icon: Search, accent: '#5147A8' },
    { label: 'Record Receiving', to: '/receiving', icon: PackageCheck, accent: '#398F88' },
    { label: 'Start Stock Count', to: '/stock-counts', icon: ClipboardCheck, accent: '#5147A8' },
    { label: 'Report Damaged Item', to: '/service-centre', icon: Wrench, accent: '#E8796D' },
    { label: 'View Transfer Status', to: '/transfers', icon: ArrowLeftRight, accent: '#E99548' },
  ];

  return (
    <div className="space-y-6 animate-sr-enter">
      {/* Daily Operations Header Banner (Midnight Navy, Indigo, Soft Lavender & Pale Blue) */}
      <section className="rounded-md border border-[#CED6EC] bg-gradient-to-r from-[#EEE9F8] via-[#FCFBF8] to-[#DFEAF8] p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#18233D] text-[#FCFBF8]">
                <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="font-mono text-xs font-semibold tracking-[0.12em] text-[#5147A8] uppercase">
                Inventory Staff · {activeBranchName}
              </span>
            </div>
            <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-[#18233D] sm:text-[26px]">
              Daily Operations
            </h1>
            <p className="mt-1 text-xs text-[#4A5368] sm:text-[13px]">
              Manage your assigned inventory tasks and keep stock records accurate.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {STAFF_QUICK_ACTIONS.map((action) => {
              const Icon = action.icon;
              return (
                <Link
                  key={action.label}
                  to={action.to}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#C6CCE4] bg-[#FCFBF8] px-3 text-xs font-semibold text-[#18233D] transition-colors hover:border-[#5147A8] hover:bg-[#5147A8] hover:text-[#FCFBF8]"
                >
                  <Icon className="h-3.5 w-3.5" style={{ color: action.accent }} aria-hidden="true" />
                  <span>{action.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5 Task-Focused KPI Cards */}
      <section className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
        {[
          {
            label: 'Assigned Tasks',
            value: formatNumber(Math.max(0, pendingTasks.length - completedTaskIds.length)),
            sub: 'Active shift checklist',
            color: '#5147A8',
          },
          {
            label: 'Pending Receiving',
            value: formatNumber(pendingReceivingPOs.length),
            sub: 'Open dock deliveries',
            color: '#398F88',
          },
          {
            label: 'Pending Stock Counts',
            value: formatNumber(pendingCounts.length),
            sub: 'Count sheets to submit',
            color: '#18233D',
          },
          {
            label: 'Transfer Requests',
            value: formatNumber(transferTasks.length),
            sub: 'Branch handoffs active',
            color: '#D17422',
          },
          {
            label: 'Completed Tasks',
            value: formatNumber(completedCount),
            sub: 'Verified & approved',
            color: '#234D3A',
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="sr-card-interactive border-[#DADDF0] bg-[#FCFBF8] p-4"
          >
            <p className="text-xs font-medium text-[#545D73]">{kpi.label}</p>
            <p
              className="mt-2 font-mono text-2xl font-bold tabular-nums"
              style={{ color: kpi.color }}
            >
              {kpi.value}
            </p>
            <p className="mt-1 text-[11px] text-[#545D73]">{kpi.sub}</p>
          </div>
        ))}
      </section>

      {/* Sections 1 & 2: My Pending Tasks + Quick Inventory Search */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* 1. My pending tasks */}
        <section
          id="tasks"
          className="rounded-md border border-[#DADDF0] bg-[#FCFBF8] p-5 lg:col-span-6"
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#18233D]">
              My Pending Tasks
            </h2>
            <span className="font-mono text-xs font-semibold text-[#5147A8]">
              {pendingTasks.length} queued
            </span>
          </div>
          {pendingTasks.length === 0 ? (
            <div className="flex items-center gap-2 rounded-md border border-[#A9C8B5] bg-[#DCEFE2]/60 px-3.5 py-4 text-xs text-[#234D3A]">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>All assigned floor tasks are complete.</span>
            </div>
          ) : (
            <div className="divide-y divide-[#E4E7F4]">
              {pendingTasks.map((task) => {
                const done = completedTaskIds.includes(task.id);
                return (
                  <div
                    key={task.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={done}
                        onChange={() => toggleTaskCheck(task.id, task.title)}
                        className="mt-0.5 h-4 w-4 shrink-0 rounded-sm accent-[#5147A8]"
                      />
                      <div className="min-w-0">
                        <p
                          className={`truncate font-semibold ${
                            done ? 'text-[#737B91] line-through' : 'text-[#18233D]'
                          }`}
                        >
                          {task.title}
                        </p>
                        <p className="truncate text-[11px] text-[#545D73]">
                          <span className="font-semibold" style={{ color: task.accent }}>
                            {task.category}
                          </span>{' '}
                          · {task.meta}
                        </p>
                      </div>
                    </label>
                    <Link
                      to={task.route}
                      className="shrink-0 rounded-md border border-[#DADDF0] bg-[#EEE9F8]/60 px-2.5 py-1 text-[11px] font-semibold text-[#5147A8] hover:bg-[#5147A8] hover:text-[#FCFBF8]"
                    >
                      Open
                    </Link>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 2. Quick inventory search */}
        <section className="rounded-md border border-[#DADDF0] bg-[#FCFBF8] p-5 lg:col-span-6">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#18233D]">
              Quick Inventory Search
            </h2>
            <Link to="/inventory" className="text-xs font-semibold text-[#5147A8] hover:underline">
              View All Stock
            </Link>
          </div>
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#545D73]" />
            <input
              type="search"
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
              placeholder="Search SKU, product name, or IMEI / serial number..."
              aria-label="Quick inventory search"
              className="h-9 w-full rounded-md border border-[#CED6EC] bg-[#F4F4FA] pr-3 pl-9 text-xs text-[#18233D] placeholder:text-[#6B748C] focus:border-[#5147A8] focus:bg-[#FCFBF8] focus:outline-none"
            />
          </div>
          <div className="divide-y divide-[#E4E7F4]">
            {quickSearchMatches.length === 0 ? (
              <p className="py-4 text-center text-xs text-[#545D73]">
                No matching products or serialized items found at your location.
              </p>
            ) : (
              quickSearchMatches.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#18233D]">{item.title}</p>
                    <p className="truncate font-mono text-[11px] text-[#545D73]">{item.sku}</p>
                  </div>
                  <div className="shrink-0 text-right font-mono">
                    <span className="font-semibold tabular-nums text-[#398F88]">
                      {item.available} avail
                    </span>
                    {item.reserved > 0 && (
                      <span className="block text-[10px] text-[#545D73]">
                        {item.reserved} reserved
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Sections 3, 4, 5, 6: Recent Stock Activity, Assigned Receiving, Stock-Count Tasks, Damaged Product Reports */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {/* 3. Recent stock activity */}
        <section className="rounded-md border border-[#DADDF0] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#5147A8]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#18233D]">
                Recent Stock Activity
              </h2>
            </div>
            <Link
              to="/activity-log"
              className="text-xs font-semibold text-[#5147A8] hover:underline"
            >
              History
            </Link>
          </div>
          <div className="divide-y divide-[#E4E7F4]">
            {recentMovements.slice(0, 5).map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-medium text-[#18233D]">
                    {m.movementType.replace(/_/g, ' ')} · {m.sku}
                  </p>
                  <p className="truncate font-mono text-[11px] text-[#545D73]">
                    {m.referenceId} · {formatDateTime(m.timestamp)}
                  </p>
                </div>
                <span
                  className={`shrink-0 font-mono font-bold tabular-nums ${
                    m.quantityDelta >= 0 ? 'text-[#398F88]' : 'text-[#E8796D]'
                  }`}
                >
                  {m.quantityDelta >= 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* 4. Assigned receiving operations */}
        <section className="rounded-md border border-[#DADDF0] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PackageCheck className="h-4 w-4 text-[#398F88]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#18233D]">
                Assigned Receiving Operations
              </h2>
            </div>
            <Link to="/receiving" className="text-xs font-semibold text-[#398F88] hover:underline">
              Record Receipt
            </Link>
          </div>
          {pendingReceivingPOs.length === 0 ? (
            <p className="rounded-md border border-[#DCEFE2] bg-[#DCEFE2]/60 px-3 py-4 text-xs text-[#234D3A]">
              No open purchase orders waiting for dock intake.
            </p>
          ) : (
            <div className="divide-y divide-[#E4E7F4]">
              {pendingReceivingPOs.map((po) => {
                const ordered = po.lines.reduce((s, l) => s + l.orderedQty, 0);
                const prev = po.lines.reduce((s, l) => s + l.previouslyReceivedQty, 0);
                return (
                  <div
                    key={po.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-mono font-semibold text-[#18233D]">{po.poNumber}</p>
                      <p className="text-[11px] text-[#545D73]">
                        {po.supplierName} · {prev}/{ordered} received
                      </p>
                    </div>
                    <StatusTag label={po.status} />
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 5. Stock-count tasks */}
        <section className="rounded-md border border-[#DADDF0] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-[#5147A8]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#18233D]">
                Stock-Count Tasks
              </h2>
            </div>
            <Link
              to="/stock-counts"
              className="text-xs font-semibold text-[#5147A8] hover:underline"
            >
              Start Count
            </Link>
          </div>
          {staffStockCounts.length === 0 ? (
            <p className="rounded-md border border-[#EEE9F8] bg-[#EEE9F8]/60 px-3 py-4 text-xs text-[#5147A8]">
              No physical stock count sheets assigned to your queue.
            </p>
          ) : (
            <div className="divide-y divide-[#E4E7F4]">
              {staffStockCounts.slice(0, 4).map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-mono font-semibold text-[#5147A8]">{c.countRef}</p>
                    <p className="text-[11px] text-[#545D73]">
                      {c.lines.length} SKU(s) · Due {c.scheduledDate}
                    </p>
                  </div>
                  <StatusTag label={c.status} />
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 6. Damaged product reports */}
        <section className="rounded-md border border-[#DADDF0] bg-[#FCFBF8] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-[#E8796D]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-[#18233D]">
                Damaged Product Reports
              </h2>
            </div>
            <Link
              to="/service-centre"
              className="text-xs font-semibold text-[#B83F78] hover:underline"
            >
              Report Item
            </Link>
          </div>
          {damagedReports.length === 0 ? (
            <p className="rounded-md border border-[#DCEFE2] bg-[#DCEFE2]/60 px-3 py-4 text-xs text-[#234D3A]">
              No faulty or damaged items reported at your branch.
            </p>
          ) : (
            <div className="divide-y divide-[#E4E7F4]">
              {damagedReports.slice(0, 4).map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#18233D]">
                      {productName(r.productId)}
                    </p>
                    <p className="truncate font-mono text-[11px] text-[#545D73]">
                      {r.ticketRef} · {r.identifier}
                    </p>
                  </div>
                  <StatusTag label={r.status} />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
