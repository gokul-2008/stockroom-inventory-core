import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, ArrowRight, CheckCircle2, Plus, Truck } from 'lucide-react';
import {
  useInventoryBalances,
  useLocations,
  useProducts,
  useTransfers,
} from '../../hooks/useInventoryData';
import { useAppContext } from '../../context/AppContext';
import { inventoryService } from '../../services/inventoryService';
import type { TransferOrder, TransferStatus } from '../../types/inventory';
import { DataTable, ColumnDef } from '../../components/common/DataTable';
import { StatusTag } from '../../components/common/StatusTag';
import { Modal } from '../../components/common/Modal';
import { PageHeader } from '../../components/common/StateViews';
import { ModuleVisualBanner } from '../../components/common/MediaAssets';
import { MEDIA_ASSETS } from '../../data/sampleData';
import { formatDateTime } from '../../utils/formatters';

const PIPELINE_STAGES: Array<{ key: TransferStatus; label: string }> = [
  { key: 'REQUESTED', label: 'Requested' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'DISPATCHED', label: 'Dispatched' },
  { key: 'IN_TRANSIT', label: 'In Transit' },
  { key: 'PARTIALLY_RECEIVED', label: 'Received' },
  { key: 'COMPLETED', label: 'Completed' },
];

export const TransfersPage: React.FC = () => {
  const { activeCompanyId, activeLocationId, session, pushToast } = useAppContext();
  const queryClient = useQueryClient();

  const { data: transfers = [], isLoading } = useTransfers();
  const { data: locations = [] } = useLocations();
  const { data: products = [] } = useProducts();
  const { data: balances = [] } = useInventoryBalances();

  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedTransfer, setSelectedTransfer] = useState<TransferOrder | null>(null);
  const [receiveTarget, setReceiveTarget] = useState<TransferOrder | null>(null);
  const [receiptInputs, setReceiptInputs] = useState<
    Record<string, { receivedQty: number; reason: string }>
  >({});

  const [newTransfer, setNewTransfer] = useState({
    sourceLocationId: 'loc-cwh-01',
    destinationLocationId: 'loc-lko-01',
    variantId: '',
    requestedQty: 2,
  });
  const [formError, setFormError] = useState<string | null>(null);

  const locationName = (id: string) =>
    locations.find((l) => l.id === id)?.name.replace(' (Sample)', '') || id;
  const getProduct = (id: string) => products.find((p) => p.id === id);

  const availableAtSource = useMemo(() => {
    return balances.filter(
      (b) => b.locationId === newTransfer.sourceLocationId && b.availableQty > 0,
    );
  }, [balances, newTransfer.sourceLocationId]);

  const filteredTransfers = useMemo(() => {
    return transfers.filter((t) => {
      if (
        activeLocationId !== 'ALL' &&
        t.sourceLocationId !== activeLocationId &&
        t.destinationLocationId !== activeLocationId
      ) {
        return false;
      }
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      return true;
    });
  }, [transfers, activeLocationId, statusFilter]);

  const transferSummary = useMemo(() => {
    const activeCount = transfers.filter(
      (t) =>
        t.status === 'REQUESTED' ||
        t.status === 'APPROVED' ||
        t.status === 'DISPATCHED' ||
        t.status === 'IN_TRANSIT',
    ).length;
    const completedCount = transfers.filter((t) => t.status === 'COMPLETED').length;
    const discrepancyCount = transfers.filter(
      (t) =>
        t.status === 'PARTIALLY_RECEIVED' ||
        t.lines.some((l) => l.discrepancyQty > 0),
    ).length;
    return { activeCount, completedCount, discrepancyCount };
  }, [transfers]);

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['transfers'] }),
      queryClient.invalidateQueries({ queryKey: ['balances'] }),
      queryClient.invalidateQueries({ queryKey: ['movements'] }),
      queryClient.invalidateQueries({ queryKey: ['activities'] }),
    ]);
  };

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const chosenBal = availableAtSource.find((b) => b.variantId === newTransfer.variantId);
    if (!chosenBal) {
      setFormError('Select a product with available stock at the source location.');
      return;
    }
    try {
      const trf = await inventoryService.createTransfer({
        companyId: activeCompanyId,
        sourceLocationId: newTransfer.sourceLocationId,
        destinationLocationId: newTransfer.destinationLocationId,
        requestedByName: session?.user.fullName || 'Operations User',
        lines: [
          {
            productId: chosenBal.productId,
            variantId: chosenBal.variantId,
            sku: chosenBal.sku,
            requestedQty: newTransfer.requestedQty,
          },
        ],
      });
      await refreshAll();
      pushToast({
        tone: 'success',
        title: 'Transfer request created',
        description: `${trf.transferRef} awaiting operational approval.`,
      });
      setCreateOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create transfer.');
    }
  };

  const handleApprove = async (trf: TransferOrder) => {
    try {
      const updated = await inventoryService.approveTransfer(
        trf.id,
        session?.user.fullName || 'Operations Admin',
      );
      await refreshAll();
      setSelectedTransfer(updated);
      pushToast({
        tone: 'success',
        title: 'Transfer approved',
        description: `${trf.transferRef} ready for warehouse dispatch.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Approval error',
        description: err instanceof Error ? err.message : 'Failed to approve transfer.',
      });
    }
  };

  const handleDispatch = async (trf: TransferOrder) => {
    try {
      const updated = await inventoryService.dispatchTransfer(
        trf.id,
        session?.user.fullName || 'Warehouse Manager',
      );
      await refreshAll();
      setSelectedTransfer(updated);
      pushToast({
        tone: 'info',
        title: 'Transfer dispatched',
        description: `${trf.transferRef} stock moved to In-Transit.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Dispatch failed',
        description: err instanceof Error ? err.message : 'Unable to dispatch transfer.',
      });
    }
  };

  const openReceiveModal = (trf: TransferOrder) => {
    const initial: Record<string, { receivedQty: number; reason: string }> = {};
    trf.lines.forEach((l) => {
      initial[l.id] = { receivedQty: l.dispatchedQty, reason: '' };
    });
    setReceiptInputs(initial);
    setReceiveTarget(trf);
  };

  const handleConfirmReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiveTarget) return;
    setFormError(null);
    try {
      const payload = receiveTarget.lines.map((l) => ({
        lineId: l.id,
        receivedQty: receiptInputs[l.id]?.receivedQty ?? l.dispatchedQty,
        discrepancyReason: receiptInputs[l.id]?.reason || undefined,
      }));
      const updated = await inventoryService.receiveTransfer(
        receiveTarget.id,
        session?.user.fullName || 'Store Receiver',
        payload,
      );
      await refreshAll();
      setReceiveTarget(null);
      setSelectedTransfer(updated);
      pushToast({
        tone: updated.status === 'PARTIALLY_RECEIVED' ? 'warning' : 'success',
        title:
          updated.status === 'PARTIALLY_RECEIVED'
            ? 'Partial receipt recorded with discrepancy'
            : 'Transfer receipt completed',
        description: `${updated.transferRef} updated at destination.`,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to confirm receipt.');
    }
  };

  const columns: ColumnDef<TransferOrder>[] = [
    {
      key: 'ref',
      header: 'Transfer Ref',
      sortValue: (t) => t.transferRef,
      render: (t) => <span className="font-mono font-semibold text-[#20232C]">{t.transferRef}</span>,
    },
    {
      key: 'route',
      header: 'Route (Source → Destination)',
      render: (t) => (
        <div className="flex items-center gap-1.5 text-xs">
          <span className="font-medium text-[#20232C]">{locationName(t.sourceLocationId)}</span>
          <ArrowRight className="h-3 w-3 shrink-0 text-[#D96B32]" />
          <span className="font-medium text-[#20232C]">{locationName(t.destinationLocationId)}</span>
        </div>
      ),
    },
    {
      key: 'items',
      header: 'Quantities',
      align: 'right',
      render: (t) => {
        const req = t.lines.reduce((s, l) => s + l.requestedQty, 0);
        const disp = t.lines.reduce((s, l) => s + l.dispatchedQty, 0);
        const recv = t.lines.reduce((s, l) => s + l.receivedQty, 0);
        const disc = t.lines.reduce((s, l) => s + l.discrepancyQty, 0);
        return (
          <div className="font-mono text-xs tabular-nums">
            <span>Req {req}</span>
            {disp > 0 && <span className="text-[#5B635E]"> · Disp {disp}</span>}
            {recv > 0 && <span className="text-[#176B52]"> · Recv {recv}</span>}
            {disc > 0 && <span className="font-semibold text-[#AD2F31]"> · Disc {disc}</span>}
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (t) => t.status,
      render: (t) => <StatusTag label={t.status} />,
    },
    {
      key: 'created',
      header: 'Created',
      sortValue: (t) => t.createdAt,
      render: (t) => (
        <span className="font-mono text-xs text-[#5B635E]">{formatDateTime(t.createdAt)}</span>
      ),
    },
    {
      key: 'actions',
      header: 'Workflow Step',
      align: 'right',
      render: (t) => (
        <div
          className="flex items-center justify-end gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          {t.status === 'REQUESTED' && (
            <button
              type="button"
              onClick={() => handleApprove(t)}
              className="rounded-md border border-[#176B52] bg-[#FCFBF8] px-2.5 py-1 text-xs font-medium text-[#176B52] hover:bg-[#176B52]/10"
            >
              Approve
            </button>
          )}
          {t.status === 'APPROVED' && (
            <button
              type="button"
              onClick={() => handleDispatch(t)}
              className="inline-flex items-center gap-1 rounded-md bg-[#D96B32] px-2.5 py-1 text-xs font-semibold text-[#FCFBF8] hover:bg-[#BF5924]"
            >
              <Truck className="h-3 w-3" />
              <span>Dispatch</span>
            </button>
          )}
          {(t.status === 'IN_TRANSIT' || t.status === 'DISPATCHED') && (
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                openReceiveModal(t);
              }}
              className="inline-flex items-center gap-1 rounded-md bg-[#20232C] px-2.5 py-1 text-xs font-semibold text-[#FCFBF8] hover:bg-[#176B52]"
            >
              <CheckCircle2 className="h-3 w-3" />
              <span>Confirm Receipt</span>
            </button>
          )}
        </div>
      ),
    },
  ];

  const getStageIndex = (status: TransferStatus) => {
    const idx = PIPELINE_STAGES.findIndex((s) => s.key === status);
    return idx === -1 ? 0 : idx;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Inter-Location Logistics"
        title="Inter-Location Stock Transfers"
        icon={<ArrowLeftRight className="h-5 w-5" aria-hidden="true" />}
        accentHex="#D96B32"
        subtitle="Strict two-step dispatch and receipt workflow: Request → Approval → Dispatch → In Transit → Receive → Complete."
        actions={
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setCreateOpen(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#D96B32] px-4 text-xs font-semibold text-[#FCFBF8] hover:bg-[#BF5924] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create Transfer</span>
          </button>
        }
      />

      <ModuleVisualBanner
        imageSrc={MEDIA_ASSETS.warehouse.logisticsDispatch}
        imageAlt="Logistics dispatch bay with boxed electronics staged for inter-branch transit"
        eyebrow="Dispatch & Transit Control"
        title="Two-Step Verified Handoff Protocol"
        description="Outbound stock is locked in transit upon dispatch and never credited to a receiving branch until exact physical quantities are verified at arrival. Short receipts automatically isolate missing units."
        accentHex="#D96B32"
        metrics={[
          {
            label: 'Pending / In-Transit',
            value: transferSummary.activeCount,
            accentClass: 'text-[#D96B32]',
          },
          {
            label: 'Completed Transfers',
            value: transferSummary.completedCount,
            accentClass: 'text-[#135944]',
          },
          {
            label: 'Discrepancies Flagged',
            value: transferSummary.discrepancyCount,
            accentClass:
              transferSummary.discrepancyCount > 0 ? 'text-[#AD2F31]' : 'text-[#20232C]',
          },
        ]}
      />

      <div className="flex items-center gap-1.5 overflow-x-auto rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-2">
        {(
          [
            'ALL',
            'REQUESTED',
            'APPROVED',
            'IN_TRANSIT',
            'PARTIALLY_RECEIVED',
            'COMPLETED',
          ] as const
        ).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`rounded-sm px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              statusFilter === st
                ? 'bg-[#D96B32] text-[#FCFBF8]'
                : 'text-[#5B635E] hover:bg-[#F5F2EA] hover:text-[#20232C]'
            }`}
          >
            {st === 'ALL' ? 'All Transfers' : st.replace(/_/g, ' ')}
          </button>
        ))}
      </div>

      <DataTable
        data={filteredTransfers}
        columns={columns}
        keyExtractor={(t) => t.id}
        onRowClick={(t) => setSelectedTransfer(t)}
        isLoading={isLoading}
      />

      {/* Create Transfer Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Request Inter-Location Transfer"
        subtitle="Unique transfer reference is assigned upon submission."
        size="md"
      >
        <form onSubmit={handleCreateTransfer} className="space-y-4">
          {formError && (
            <div className="rounded-md border border-[#D95355]/50 bg-[#D95355]/10 px-3 py-2 text-xs text-[#AD2F31]">
              {formError}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium">Source Location</label>
            <select
              value={newTransfer.sourceLocationId}
              onChange={(e) =>
                setNewTransfer({ ...newTransfer, sourceLocationId: e.target.value, variantId: '' })
              }
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs"
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code} · {l.name.replace(' (Sample)', '')}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Destination Location</label>
            <select
              value={newTransfer.destinationLocationId}
              onChange={(e) =>
                setNewTransfer({ ...newTransfer, destinationLocationId: e.target.value })
              }
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs"
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code} · {l.name.replace(' (Sample)', '')}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Product SKU (Available at Source)</label>
            <select
              required
              value={newTransfer.variantId}
              onChange={(e) => setNewTransfer({ ...newTransfer, variantId: e.target.value })}
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs"
            >
              <option value="">Select available SKU...</option>
              {availableAtSource.map((b) => (
                <option key={b.id} value={b.variantId}>
                  {getProduct(b.productId)?.name} · {b.sku} (Avail: {b.availableQty})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Requested Quantity</label>
            <input
              type="number"
              min={1}
              required
              value={newTransfer.requestedQty}
              onChange={(e) =>
                setNewTransfer({ ...newTransfer, requestedQty: Math.max(1, Number(e.target.value) || 1) })
              }
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono text-xs"
            />
          </div>

          <div className="flex justify-end gap-2.5 border-t border-[#DDDCD2] pt-4">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-md border border-[#DDDCD2] px-4 py-2 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#D96B32] px-4 py-2 text-xs font-semibold text-[#FCFBF8]"
            >
              Submit Transfer Request
            </button>
          </div>
        </form>
      </Modal>

      {/* Confirm Receipt / Discrepancy Modal */}
      <Modal
        open={Boolean(receiveTarget)}
        onClose={() => setReceiveTarget(null)}
        title={`Confirm Transfer Receipt · ${receiveTarget?.transferRef || ''}`}
        subtitle="Missing units are never silently marked as received; enter exact physical quantity received."
        size="lg"
      >
        {receiveTarget && (
          <form onSubmit={handleConfirmReceipt} className="space-y-4 text-xs">
            {formError && (
              <div className="rounded-md border border-[#D95355]/50 bg-[#D95355]/10 px-3 py-2 text-xs text-[#AD2F31]">
                {formError}
              </div>
            )}
            <div className="divide-y divide-[#DDDCD2] rounded-md border border-[#DDDCD2]">
              {receiveTarget.lines.map((line) => {
                const entry = receiptInputs[line.id] || {
                  receivedQty: line.dispatchedQty,
                  reason: '',
                };
                const discrepancy = line.dispatchedQty - entry.receivedQty;
                return (
                  <div key={line.id} className="space-y-2 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#20232C]">
                          {getProduct(line.productId)?.name}
                        </p>
                        <p className="font-mono text-xs text-[#5B635E]">{line.sku}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
                        <span>Dispatched: {line.dispatchedQty}</span>
                        <label className="flex items-center gap-1.5">
                          <span>Received:</span>
                          <input
                            type="number"
                            min={0}
                            max={line.dispatchedQty}
                            value={entry.receivedQty}
                            onChange={(e) =>
                              setReceiptInputs({
                                ...receiptInputs,
                                [line.id]: {
                                  ...entry,
                                  receivedQty: Math.max(0, Number(e.target.value) || 0),
                                },
                              })
                            }
                            className="h-8 w-20 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-2 font-mono text-xs"
                          />
                        </label>
                        <span
                          className={
                            discrepancy > 0 ? 'font-semibold text-[#AD2F31]' : 'text-[#176B52]'
                          }
                        >
                          Discrepancy: {discrepancy}
                        </span>
                      </div>
                    </div>
                    {discrepancy > 0 && (
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#AD2F31]">
                          Discrepancy Reason (Required for short receipt)
                        </label>
                        <input
                          required
                          value={entry.reason}
                          onChange={(e) =>
                            setReceiptInputs({
                              ...receiptInputs,
                              [line.id]: { ...entry, reason: e.target.value },
                            })
                          }
                          placeholder="e.g. Short shipment of 1 unit — courier seal intact / damaged."
                          className="h-8 w-full rounded-md border border-[#D95355]/50 bg-[#F5F2EA] px-2.5 text-xs"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-2.5 border-t border-[#DDDCD2] pt-4">
              <button
                type="button"
                onClick={() => setReceiveTarget(null)}
                className="rounded-md border border-[#DDDCD2] px-4 py-2 text-xs font-medium text-[#20232C]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-[#176B52] px-4 py-2 text-xs font-semibold text-[#FCFBF8]"
              >
                Confirm Receipt
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Transfer Timeline & Details Modal */}
      <Modal
        open={Boolean(selectedTransfer)}
        onClose={() => setSelectedTransfer(null)}
        title={`Transfer Record · ${selectedTransfer?.transferRef || ''}`}
        subtitle={
          selectedTransfer
            ? `${locationName(selectedTransfer.sourceLocationId)} → ${locationName(selectedTransfer.destinationLocationId)}`
            : undefined
        }
        size="lg"
      >
        {selectedTransfer && (
          <div className="space-y-5 text-xs">
            {/* 6-Stage Transfer Pipeline Bar */}
            <div className="rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-3.5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <StatusTag label={selectedTransfer.status} />
                <span className="text-xs text-[#5B635E]">
                  Requested by <strong className="text-[#20232C]">{selectedTransfer.requestedByName}</strong>
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {PIPELINE_STAGES.map((stage, idx) => {
                  const activeIdx = getStageIndex(selectedTransfer.status);
                  const reached = idx <= activeIdx;
                  return (
                    <div
                      key={stage.key}
                      className={`rounded-sm border px-2 py-1.5 text-center font-mono text-[11px] ${
                        reached
                          ? 'border-[#D96B32]/40 bg-[#D96B32]/12 font-semibold text-[#A84C1C]'
                          : 'border-[#DDDCD2] bg-[#FCFBF8] text-[#5B635E]'
                      }`}
                    >
                      {stage.label}
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <h3 className="mb-2 font-semibold text-[#20232C]">Transfer Line Items</h3>
              <div className="overflow-x-auto rounded-md border border-[#DDDCD2]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#DDDCD2] bg-[#F5F2EA] text-xs font-semibold text-[#5B635E]">
                    <tr>
                      <th className="px-3 py-2.5">SKU</th>
                      <th className="px-3 py-2.5 text-right">Requested</th>
                      <th className="px-3 py-2.5 text-right">Dispatched</th>
                      <th className="px-3 py-2.5 text-right">Received</th>
                      <th className="px-3 py-2.5 text-right">Discrepancy</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDDCD2]">
                    {selectedTransfer.lines.map((l) => (
                      <tr key={l.id}>
                        <td className="px-3 py-2.5 font-mono">
                          <span className="font-semibold text-[#20232C]">{l.sku}</span>
                          {l.discrepancyReason && (
                            <p className="mt-0.5 font-sans text-xs text-[#AD2F31]">
                              {l.discrepancyReason}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{l.requestedQty}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{l.dispatchedQty}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#176B52]">
                          {l.receivedQty}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${
                            l.discrepancyQty > 0 ? 'text-[#AD2F31]' : 'text-[#5B635E]'
                          }`}
                        >
                          {l.discrepancyQty}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3 className="mb-2 font-semibold text-[#20232C]">Transfer Timeline</h3>
              <div className="divide-y divide-[#DDDCD2] rounded-md border border-[#DDDCD2]">
                {selectedTransfer.timeline.map((step, idx) => (
                  <div key={idx} className="flex flex-wrap items-start justify-between gap-3 px-3.5 py-2.5">
                    <div>
                      <div className="flex items-center gap-2">
                        <StatusTag label={step.status} />
                        <span className="font-medium text-[#20232C]">{step.actorName}</span>
                      </div>
                      <p className="mt-1 text-xs text-[#5B635E]">{step.note}</p>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-[#5B635E]">
                      {formatDateTime(step.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
