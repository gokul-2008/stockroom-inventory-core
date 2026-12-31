import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, ClipboardCheck, Plus, X } from 'lucide-react';
import {
  useEmployees,
  useInventoryBalances,
  useLocations,
  useProducts,
  useStockCounts,
} from '../../hooks/useInventoryData';
import { useAppContext } from '../../context/AppContext';
import { inventoryService } from '../../services/inventoryService';
import { IS_MOCK_ADAPTER_ACTIVE } from '../../services/apiClient';
import { getDashboardTier, getPermittedLocations } from '../../auth/rbac';
import type { StockCount } from '../../types/inventory';
import { DataTable, ColumnDef } from '../../components/common/DataTable';
import { StatusTag } from '../../components/common/StatusTag';
import { Modal } from '../../components/common/Modal';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { PageHeader } from '../../components/common/StateViews';
import { ModuleVisualBanner } from '../../components/common/MediaAssets';
import { MEDIA_ASSETS } from '../../data/sampleData';
import { formatDateTime } from '../../utils/formatters';

export const StockCountsPage: React.FC = () => {
  const { activeCompanyId, activeLocationId, session, pushToast } = useAppContext();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const discrepanciesOnly = searchParams.get('filter') === 'discrepancies';

  const { data: counts = [], isLoading } = useStockCounts();
  const { data: allLocations = [] } = useLocations();
  const tier = getDashboardTier(session?.user.role);
  const locations = useMemo(
    () => (tier === 'ADMIN' ? allLocations : getPermittedLocations(session, allLocations)),
    [tier, allLocations, session],
  );
  const { data: employees = [] } = useEmployees();
  const { data: products = [] } = useProducts();
  const { data: balances = [] } = useInventoryBalances();

  const [createOpen, setCreateOpen] = useState(false);
  const [activeCount, setActiveCount] = useState<StockCount | null>(null);
  const [physicalDrafts, setPhysicalDrafts] = useState<
    Record<string, { qty: string; reason: string }>
  >({});
  const [confirmDecision, setConfirmDecision] = useState<{
    count: StockCount;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);

  const [newCount, setNewCount] = useState({
    locationId: 'loc-lko-01',
    assignedEmployeeId: employees[0]?.id || 'emp-005',
    scheduledDate: new Date().toISOString().slice(0, 10),
    selectedVariantIds: [] as string[],
  });

  const locationName = (id: string) =>
    locations.find((l) => l.id === id)?.name.replace(' (Sample)', '') || id;
  const getProduct = (id: string) => products.find((p) => p.id === id);

  const locationVariants = useMemo(() => {
    const locBals = balances.filter((b) => b.locationId === newCount.locationId);
    if (locBals.length > 0) return locBals;
    return balances.slice(0, 4);
  }, [balances, newCount.locationId]);

  const scopedCounts = useMemo(() => {
    const permittedIds = new Set(locations.map((l) => l.id));
    const base =
      activeLocationId === 'ALL'
        ? counts.filter((c) => tier === 'ADMIN' || permittedIds.has(c.locationId))
        : counts.filter((c) => c.locationId === activeLocationId);
    if (!discrepanciesOnly) return base;
    return base.filter((c) => c.lines.some((l) => l.differenceQty !== 0));
  }, [counts, activeLocationId, locations, tier, discrepanciesOnly]);

  const summary = useMemo(() => {
    const pending = scopedCounts.filter((c) => c.status === 'PENDING_APPROVAL').length;
    const approved = scopedCounts.filter((c) => c.status === 'APPROVED').length;
    const variances = scopedCounts.reduce(
      (sum, c) => sum + c.lines.filter((l) => l.differenceQty !== 0).length,
      0,
    );
    return { total: scopedCounts.length, pending, approved, variances };
  }, [scopedCounts]);

  const refreshCounts = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['stockCounts'] }),
      queryClient.invalidateQueries({ queryKey: ['balances'] }),
      queryClient.invalidateQueries({ queryKey: ['movements'] }),
      queryClient.invalidateQueries({ queryKey: ['activities'] }),
    ]);
  };

  const handleCreateCount = async (e: React.FormEvent) => {
    e.preventDefault();
    const variantIds =
      newCount.selectedVariantIds.length > 0
        ? newCount.selectedVariantIds
        : locationVariants.map((b) => b.variantId);
    const emp = employees.find((em) => em.id === newCount.assignedEmployeeId);
    const created = await inventoryService.createStockCount({
      companyId: activeCompanyId,
      locationId: newCount.locationId,
      assignedEmployeeId: emp?.id || 'emp-005',
      assignedEmployeeName: emp?.fullName || 'Meera Kulkarni',
      scheduledDate: newCount.scheduledDate,
      variantIds,
    });
    await refreshCounts();
    setCreateOpen(false);
    openCountEntry(created);
    pushToast({
      tone: 'success',
      title: 'Stock count sheet initialized',
      description: `${created.countRef} ready for physical quantity entry.`,
    });
  };

  const openCountEntry = (count: StockCount) => {
    const init: Record<string, { qty: string; reason: string }> = {};
    count.lines.forEach((l) => {
      init[l.id] = {
        qty: l.physicalQty !== null ? String(l.physicalQty) : String(l.systemQty),
        reason: l.reason || '',
      };
    });
    setPhysicalDrafts(init);
    setActiveCount(count);
  };

  const handleSubmitCount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCount) return;
    try {
      const entries = activeCount.lines.map((l) => ({
        lineId: l.id,
        physicalQty: Number(physicalDrafts[l.id]?.qty ?? l.systemQty),
        reason: physicalDrafts[l.id]?.reason || undefined,
      }));
      const updated = await inventoryService.submitStockCount(activeCount.id, entries);
      await refreshCounts();
      setActiveCount(updated);
      pushToast({
        tone: 'info',
        title: 'Submitted for supervisor approval',
        description: `${updated.countRef} remains unposted until approved.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Submission failed',
        description: err instanceof Error ? err.message : 'Unable to submit count.',
      });
    }
  };

  const handleDecision = async () => {
    if (!confirmDecision) return;
    const { count, decision } = confirmDecision;
    try {
      const updated = await inventoryService.approveStockCount(
        count.id,
        session?.user.fullName || 'Operations Admin',
        decision,
      );
      await refreshCounts();
      setActiveCount(updated);
      setConfirmDecision(null);
      pushToast({
        tone: decision === 'APPROVED' ? 'success' : 'warning',
        title:
          decision === 'APPROVED'
            ? 'Stock count approved & posted'
            : 'Stock count rejected',
        description:
          decision === 'APPROVED'
            ? `Adjustments from ${updated.countRef} posted to immutable ledger.`
            : `${updated.countRef} marked rejected; recount required.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Decision failed',
        description: err instanceof Error ? err.message : 'Action failed.',
      });
    }
  };

  const columns: ColumnDef<StockCount>[] = [
    {
      key: 'ref',
      header: 'Count Reference',
      sortValue: (c) => c.countRef,
      render: (c) => <span className="font-mono font-semibold text-[#5946B8]">{c.countRef}</span>,
    },
    {
      key: 'location',
      header: 'Location',
      sortValue: (c) => locationName(c.locationId),
      render: (c) => <span className="text-[#20232C]">{locationName(c.locationId)}</span>,
    },
    {
      key: 'assignee',
      header: 'Assigned Employee',
      render: (c) => <span className="text-[#20232C]">{c.assignedEmployeeName}</span>,
    },
    {
      key: 'discrepancy',
      header: 'Net Discrepancy',
      align: 'right',
      render: (c) => {
        const diff = c.lines.reduce((s, l) => s + l.differenceQty, 0);
        return (
          <span
            className={`font-mono font-semibold tabular-nums ${
              diff < 0 ? 'text-[#AD2F31]' : diff > 0 ? 'text-[#135944]' : 'text-[#5B635E]'
            }`}
          >
            {diff > 0 ? `+${diff}` : diff}
          </span>
        );
      },
    },
    {
      key: 'status',
      header: 'Approval State',
      sortValue: (c) => c.status,
      render: (c) => <StatusTag label={c.status} />,
    },
    {
      key: 'date',
      header: 'Scheduled',
      sortValue: (c) => c.scheduledDate,
      render: (c) => <span className="font-mono text-xs text-[#5B635E]">{c.scheduledDate}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Cycle Count & Audit"
        icon={<ClipboardCheck className="h-5 w-5" />}
        accentHex="#5946B8"
        title="Physical Stock Counts & Reconciliation"
        subtitle="Verify physical shelf quantities against system balances. Unapproved counts never alter posted inventory."
        actions={
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#5946B8] px-4 text-xs font-semibold text-[#FCFBF8] transition-colors hover:bg-[#453599] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Stock Count</span>
          </button>
        }
      />

      {!IS_MOCK_ADAPTER_ACTIVE && (
        <div className="flex items-start gap-3 rounded-md border border-[#3457D5]/45 bg-[#3457D5]/10 p-4 text-xs text-[#20232C]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#3457D5]" />
          <div>
            <p className="font-semibold text-[#3457D5]">Stock Count Listing Endpoint Unavailable in Backend API</p>
            <p className="mt-0.5 text-[#5B635E]">
              The backend API (<code className="font-mono text-xs">/api/counts</code>) supports creating counts, recording lines, submitting, and deciding variances, but does not provide a <code className="font-mono text-xs">GET /api/counts</code> listing endpoint. Existing count sheets are listed locally or in development adapter mode.
            </p>
          </div>
        </div>
      )}

      <ModuleVisualBanner
        imageSrc={MEDIA_ASSETS.operations.stockCountAudit}
        imageAlt="Warehouse operator scanning shelved cartons during cycle count verification"
        eyebrow="Supervisor Approval Gated"
        title="Blind Cycle Count & Variance Governance"
        description="Physical shelf counts entered by store and warehouse teams remain in pending status without modifying ledger balances until reviewed and approved by an operations supervisor."
        accentHex="#5946B8"
        metrics={[
          {
            label: 'Pending Approval',
            value: summary.pending,
            accentClass: 'text-[#5946B8]',
          },
          {
            label: 'Approved & Posted',
            value: summary.approved,
            accentClass: 'text-[#135944]',
          },
          {
            label: 'Governance Gate',
            value: 'Supervisor Required',
            accentClass: 'text-[#7A590D]',
          },
        ]}
      />

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <div className="sr-card-interactive rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-4">
          <p className="text-xs font-medium text-[#5B635E]">Count Sheets</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#20232C]">
            {summary.total}
          </p>
        </div>
        <div className="sr-card-interactive rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-4">
          <p className="text-xs font-medium text-[#5B635E]">Pending Approval</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#5946B8]">
            {summary.pending}
          </p>
        </div>
        <div className="sr-card-interactive rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-4">
          <p className="text-xs font-medium text-[#5B635E]">Approved &amp; Posted</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#135944]">
            {summary.approved}
          </p>
        </div>
        <div className="sr-card-interactive rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-4">
          <p className="text-xs font-medium text-[#5B635E]">Variance Lines Logged</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#7A590D]">
            {summary.variances}
          </p>
        </div>
      </div>

      {discrepanciesOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#E8796D]/45 bg-[#E8796D]/10 px-4 py-2.5 text-xs text-[#20232C]">
          <span>
            Showing stock count sheets with logged physical vs. system variances only.
          </span>
          <button
            type="button"
            onClick={() => setSearchParams({})}
            className="font-semibold text-[#5946B8] hover:underline"
          >
            Show All Stock Counts
          </button>
        </div>
      )}

      <DataTable
        data={scopedCounts}
        columns={columns}
        keyExtractor={(c) => c.id}
        onRowClick={(c) => openCountEntry(c)}
        isLoading={isLoading}
      />

      {/* Create Stock Count Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Initialize Physical Stock Count"
        subtitle="Select location, assigned counter, and SKUs to audit."
        size="md"
      >
        <form onSubmit={handleCreateCount} className="space-y-4 text-xs text-[#20232C]">
          <div>
            <label className="mb-1 block font-medium">Location</label>
            <select
              value={newCount.locationId}
              onChange={(e) =>
                setNewCount({ ...newCount, locationId: e.target.value, selectedVariantIds: [] })
              }
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 focus:border-[#5946B8] focus:outline-none"
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code} ┬╖ {l.name.replace(' (Sample)', '')}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">Assigned Employee</label>
              <select
                value={newCount.assignedEmployeeId}
                onChange={(e) =>
                  setNewCount({ ...newCount, assignedEmployeeId: e.target.value })
                }
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 focus:border-[#5946B8] focus:outline-none"
              >
                {employees.map((em) => (
                  <option key={em.id} value={em.id}>
                    {em.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Count Date</label>
              <input
                type="date"
                value={newCount.scheduledDate}
                onChange={(e) => setNewCount({ ...newCount, scheduledDate: e.target.value })}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 focus:border-[#5946B8] focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block font-medium">
              Products to Count (defaults to all stocked SKUs if none checked)
            </label>
            <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/60 p-2.5">
              {locationVariants.map((b) => (
                <label key={b.variantId} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={newCount.selectedVariantIds.includes(b.variantId)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...newCount.selectedVariantIds, b.variantId]
                          : newCount.selectedVariantIds.filter((id) => id !== b.variantId);
                        setNewCount({ ...newCount, selectedVariantIds: next });
                      }}
                      className="h-3.5 w-3.5 accent-[#5946B8]"
                    />
                    <span className="font-mono">{b.sku}</span>
                  </span>
                  <span className="font-mono text-[#5B635E]">System: {b.totalQty}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2.5 border-t border-[#DDDCD2] pt-4">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-md border border-[#DDDCD2] px-4 py-2 font-medium hover:bg-[#F5F2EA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#5946B8] px-4 py-2 font-semibold text-[#FCFBF8] hover:bg-[#453599]"
            >
              Create Count Sheet
            </button>
          </div>
        </form>
      </Modal>

      {/* Active Count Sheet & Approval Modal */}
      <Modal
        open={Boolean(activeCount)}
        onClose={() => setActiveCount(null)}
        title={`Stock Count ┬╖ ${activeCount?.countRef || ''}`}
        subtitle={
          activeCount
            ? `${locationName(activeCount.locationId)} ┬╖ Assigned to ${activeCount.assignedEmployeeName}`
            : undefined
        }
        size="xl"
      >
        {activeCount && (
          <form onSubmit={handleSubmitCount} className="space-y-4 text-xs text-[#20232C]">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-3.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <StatusTag label={activeCount.status} />
                {activeCount.status !== 'APPROVED' && (
                  <span className="rounded-sm bg-[#D5A52E]/16 px-2 py-0.5 text-xs font-medium text-[#7A590D]">
                    Unapproved counts do not modify inventory balances.
                  </span>
                )}
              </div>
              {activeCount.approvedByName && (
                <span className="font-mono text-xs text-[#5B635E]">
                  {activeCount.status} by {activeCount.approvedByName} ┬╖{' '}
                  {activeCount.approvedAt ? formatDateTime(activeCount.approvedAt) : ''}
                </span>
              )}
            </div>

            <div className="overflow-x-auto rounded-md border border-[#DDDCD2]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#DDDCD2] bg-[#F5F2EA] text-xs font-semibold text-[#5B635E]">
                  <tr>
                    <th className="px-3 py-2.5">Product &amp; SKU</th>
                    <th className="px-3 py-2.5 text-right">System Qty</th>
                    <th className="px-3 py-2.5 text-right">Physical Qty</th>
                    <th className="px-3 py-2.5 text-right">Difference</th>
                    <th className="px-3 py-2.5">Variance Explanation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDDCD2]">
                  {activeCount.lines.map((line) => {
                    const draft = physicalDrafts[line.id] || {
                      qty: String(line.physicalQty ?? line.systemQty),
                      reason: line.reason || '',
                    };
                    const physicalNum = Number(draft.qty || 0);
                    const diff =
                      activeCount.status === 'IN_PROGRESS'
                        ? physicalNum - line.systemQty
                        : line.differenceQty;
                    const editable = activeCount.status === 'IN_PROGRESS';

                    return (
                      <tr key={line.id} className="hover:bg-[#F5F2EA]/50">
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-[#20232C]">
                            {getProduct(line.productId)?.name || line.sku}
                          </p>
                          <p className="font-mono text-xs text-[#5B635E]">{line.sku}</p>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {line.systemQty}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {editable ? (
                            <input
                              type="number"
                              min={0}
                              value={draft.qty}
                              onChange={(e) =>
                                setPhysicalDrafts({
                                  ...physicalDrafts,
                                  [line.id]: { ...draft, qty: e.target.value },
                                })
                              }
                              className="h-8 w-20 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-2 text-right font-mono text-xs focus:border-[#5946B8] focus:outline-none"
                            />
                          ) : (
                            <span className="font-mono font-semibold tabular-nums">
                              {line.physicalQty ?? 'ΓÇö'}
                            </span>
                          )}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${
                            diff < 0
                              ? 'text-[#AD2F31]'
                              : diff > 0
                                ? 'text-[#135944]'
                                : 'text-[#5B635E]'
                          }`}
                        >
                          {diff > 0 ? `+${diff}` : diff}
                        </td>
                        <td className="px-3 py-2.5">
                          {editable ? (
                            <input
                              value={draft.reason}
                              onChange={(e) =>
                                setPhysicalDrafts({
                                  ...physicalDrafts,
                                  [line.id]: { ...draft, reason: e.target.value },
                                })
                              }
                              placeholder="Reason if variance exists..."
                              className="h-8 w-full min-w-[200px] rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-2.5 text-xs focus:border-[#5946B8] focus:outline-none"
                            />
                          ) : (
                            <span className="text-[#5B635E]">{line.reason || 'ΓÇö'}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#DDDCD2] pt-4">
              {activeCount.status === 'IN_PROGRESS' && (
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#5946B8] px-4 py-2 font-semibold text-[#FCFBF8] hover:bg-[#453599]"
                >
                  <ClipboardCheck className="h-3.5 w-3.5" />
                  <span>Submit for Supervisor Approval</span>
                </button>
              )}

              {activeCount.status === 'PENDING_APPROVAL' && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmDecision({ count: activeCount, decision: 'REJECTED' })
                    }
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#D95355] px-4 py-2 font-semibold text-[#AD2F31] hover:bg-[#D95355]/10"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Reject Count</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmDecision({ count: activeCount, decision: 'APPROVED' })
                    }
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#176B52] px-4 py-2 font-semibold text-[#FCFBF8] hover:bg-[#135944]"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Approve &amp; Post Ledger Adjustments</span>
                  </button>
                </>
              )}
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDecision)}
        onClose={() => setConfirmDecision(null)}
        onConfirm={handleDecision}
        tone={confirmDecision?.decision === 'REJECTED' ? 'danger' : 'primary'}
        title={
          confirmDecision?.decision === 'APPROVED'
            ? 'Approve Stock Count Adjustments'
            : 'Reject Stock Count Submission'
        }
        message={
          confirmDecision?.decision === 'APPROVED'
            ? `Approving ${confirmDecision.count.countRef} will post irreversible stock adjustment entries to the Stock Ledger for any physical discrepancies.`
            : `Rejecting ${confirmDecision?.count.countRef} will keep current system balances untouched and require a fresh physical recount.`
        }
        confirmLabel={
          confirmDecision?.decision === 'APPROVED' ? 'Approve & Post' : 'Reject Submission'
        }
      />
    </div>
  );
};
