import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, PackageCheck } from 'lucide-react';
import {
  useLocations,
  useProducts,
  usePurchaseOrders,
  useReceivingRecords,
} from '../../hooks/useInventoryData';
import { useAppContext } from '../../context/AppContext';
import { inventoryService } from '../../services/inventoryService';
import { IS_MOCK_ADAPTER_ACTIVE } from '../../services/apiClient';
import { MEDIA_ASSETS } from '../../data/sampleData';
import type { DeviceCondition, ReceivingLineInput } from '../../types/inventory';
import { StatusTag } from '../../components/common/StatusTag';
import { DataTable, ColumnDef } from '../../components/common/DataTable';
import { ModuleVisualBanner } from '../../components/common/MediaAssets';
import { Modal } from '../../components/common/Modal';
import { PageHeader } from '../../components/common/StateViews';
import { formatDateTime } from '../../utils/formatters';

interface LineDraft {
  poLineId: string;
  productId: string;
  variantId: string;
  sku: string;
  receivedQty: number;
  damagedQty: number;
  condition: DeviceCondition;
  serialRaw: string;
}

export const ReceivingPage: React.FC = () => {
  const { activeCompanyId, session, pushToast } = useAppContext();
  const queryClient = useQueryClient();

  const { data: purchaseOrders = [] } = usePurchaseOrders();
  const { data: receivingRecords = [], isLoading } = useReceivingRecords();
  const { data: locations = [] } = useLocations();
  const { data: products = [] } = useProducts();

  const warehouses = useMemo(
    () => locations.filter((l) => l.type === 'WAREHOUSE'),
    [locations],
  );

  const openPOs = useMemo(
    () => purchaseOrders.filter((po) => po.status !== 'COMPLETED'),
    [purchaseOrders],
  );

  const [selectedPoId, setSelectedPoId] = useState<string>(openPOs[0]?.id || '');
  const [warehouseId, setWarehouseId] = useState<string>(warehouses[0]?.id || 'loc-cwh-01');
  const [notes, setNotes] = useState('');
  const [reviewStep, setReviewStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, LineDraft>>({});
  const [selectedGrn, setSelectedGrn] = useState<(typeof receivingRecords)[number] | null>(null);

  const activePo = purchaseOrders.find((p) => p.id === (selectedPoId || openPOs[0]?.id));

  const getProduct = (id: string) => products.find((p) => p.id === id);
  const locationName = (id: string) =>
    locations.find((l) => l.id === id)?.name.replace(' (Sample)', '') || id;

  const getDraft = (poLineId: string, productId: string, variantId: string, sku: string): LineDraft =>
    drafts[poLineId] || {
      poLineId,
      productId,
      variantId,
      sku,
      receivedQty: 0,
      damagedQty: 0,
      condition: 'NEW',
      serialRaw: '',
    };

  const updateDraft = (poLineId: string, patch: Partial<LineDraft>, base: LineDraft) => {
    setValidationError(null);
    setDrafts((prev) => ({
      ...prev,
      [poLineId]: { ...base, ...patch },
    }));
  };

  const poProgress = useMemo(() => {
    if (!activePo) return { ordered: 0, prev: 0, pct: 0 };
    const ordered = activePo.lines.reduce((s, l) => s + l.orderedQty, 0);
    const prev = activePo.lines.reduce((s, l) => s + l.previouslyReceivedQty, 0);
    const pct = ordered > 0 ? Math.round((prev / ordered) * 100) : 0;
    return { ordered, prev, pct };
  }, [activePo]);

  const handleReviewValidate = () => {
    if (!activePo) return;
    setValidationError(null);

    let totalEntered = 0;
    for (const poLine of activePo.lines) {
      const draft = getDraft(poLine.id, poLine.productId, poLine.variantId, poLine.sku);
      const remaining = poLine.orderedQty - poLine.previouslyReceivedQty;
      const sum = draft.receivedQty + draft.damagedQty;
      if (draft.receivedQty < 0 || draft.damagedQty < 0) {
        setValidationError(`Quantities cannot be negative for ${poLine.sku}.`);
        return;
      }
      if (sum > remaining) {
        setValidationError(
          `Over-receiving blocked for ${poLine.sku}: entered ${sum} units, remaining PO quantity is ${remaining}.`,
        );
        return;
      }
      totalEntered += sum;
    }

    if (totalEntered === 0) {
      setValidationError('Enter received or damaged quantities for at least one PO line.');
      return;
    }
    setReviewStep(true);
  };

  const handleSubmitReceiving = async () => {
    if (!activePo || !session) return;
    setSubmitting(true);
    setValidationError(null);
    try {
      const lines: ReceivingLineInput[] = activePo.lines.map((poLine) => {
        const draft = getDraft(poLine.id, poLine.productId, poLine.variantId, poLine.sku);
        const serialNumbers = draft.serialRaw
          .split(/[\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        return {
          poLineId: poLine.id,
          productId: poLine.productId,
          variantId: poLine.variantId,
          sku: poLine.sku,
          receivedQty: draft.receivedQty,
          damagedQty: draft.damagedQty,
          condition: draft.condition,
          serialNumbers,
        };
      });

      const rec = await inventoryService.submitReceiving({
        companyId: activeCompanyId,
        poId: activePo.id,
        warehouseId,
        receivedByEmployeeId: session.user.id,
        receivedByEmployeeName: session.user.fullName,
        lines,
        notes: notes.trim() || undefined,
      });

      await queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] });
      await queryClient.invalidateQueries({ queryKey: ['receiving'] });
      await queryClient.invalidateQueries({ queryKey: ['balances'] });
      await queryClient.invalidateQueries({ queryKey: ['movements'] });
      await queryClient.invalidateQueries({ queryKey: ['devices'] });

      pushToast({
        tone: 'success',
        title: 'Receiving posted to stock ledger',
        description: `${rec.grnReference} confirmed against ${rec.poNumber}.`,
      });
      setDrafts({});
      setNotes('');
      setReviewStep(false);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Unable to post receiving transaction.');
      setReviewStep(false);
    } finally {
      setSubmitting(false);
    }
  };

  const historyColumns: ColumnDef<(typeof receivingRecords)[number]>[] = [
    {
      key: 'grn',
      header: 'GRN Reference',
      sortValue: (r) => r.grnReference,
      render: (r) => <span className="font-mono font-semibold text-[#20232C]">{r.grnReference}</span>,
    },
    {
      key: 'po',
      header: 'Purchase Order',
      sortValue: (r) => r.poNumber,
      render: (r) => <span className="font-mono text-[#5B635E]">{r.poNumber}</span>,
    },
    {
      key: 'warehouse',
      header: 'Destination Warehouse',
      render: (r) => <span>{locationName(r.warehouseId)}</span>,
    },
    {
      key: 'qty',
      header: 'Total Received',
      align: 'right',
      render: (r) => (
        <span className="font-mono font-semibold tabular-nums text-[#176B52]">
          {r.lines.reduce((s, l) => s + l.receivedQty + l.damagedQty, 0)}
        </span>
      ),
    },
    {
      key: 'by',
      header: 'Received By',
      render: (r) => <span>{r.receivedByEmployeeName}</span>,
    },
    {
      key: 'at',
      header: 'Timestamp',
      sortValue: (r) => r.receivedAt,
      render: (r) => (
        <span className="font-mono text-xs text-[#5B635E]">{formatDateTime(r.receivedAt)}</span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Inbound Warehouse Dock"
        title="Inbound Inventory Receiving"
        icon={<PackageCheck className="h-5 w-5" aria-hidden="true" />}
        accentHex="#176B52"
        subtitle="Verify purchase orders, register IMEI/Serial identifiers, capture unit condition, and post partial or full receipts."
      />

      <ModuleVisualBanner
        imageSrc={MEDIA_ASSETS.warehouse.logisticsDispatch}
        imageAlt="Central warehouse inbound receiving and pallet inspection dock"
        eyebrow="Inbound Dock Control"
        title="PO Verification & Condition Inspection"
        description="Partial deliveries keep open purchase orders active. Over-receiving beyond remaining ordered units is blocked automatically, and damaged receipts are isolated from saleable stock."
        accentHex="#176B52"
        metrics={[
          { label: 'Open Purchase Orders', value: openPOs.length, accentClass: 'text-[#176B52]' },
          { label: 'Active PO Progress', value: `${poProgress.pct}%`, accentClass: 'text-[#36A6A0]' },
          { label: 'Posted GRNs', value: receivingRecords.length, accentClass: 'text-[#7A590D]' },
        ]}
      />

      {!IS_MOCK_ADAPTER_ACTIVE && (
        <div className="flex items-start gap-3 rounded-md border border-[#D5A52E]/45 bg-[#D5A52E]/12 p-4 text-xs text-[#20232C]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#7A590D]" />
          <div>
            <p className="font-semibold text-[#7A590D]">Backend Integration Pending</p>
            <p className="mt-0.5 text-[#5B635E]">
              Receiving API endpoints are not currently registered in the backend server (<code className="font-mono text-xs">gokul-2008/stockroom-inventory-core</code>). Inbound receiving workflows remain isolated pending backend deployment. Switch to development adapter mode (<code className="font-mono text-xs">VITE_USE_MOCK_ADAPTER=true</code>) to simulate dock operations offline.
            </p>
          </div>
        </div>
      )}

      {/* PO Selection & Receiving Workbench */}
      <section className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5">
        <div className="mb-5 grid grid-cols-1 gap-2 rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-2.5 sm:grid-cols-3">
          <div className={`rounded-sm px-3 py-2 text-xs ${!reviewStep ? 'bg-[#176B52] text-[#FCFBF8] font-semibold' : 'text-[#176B52] font-medium'}`}>
            1. Select Purchase Order &amp; Dock
          </div>
          <div className={`rounded-sm px-3 py-2 text-xs ${!reviewStep ? 'bg-[#36A6A0]/18 text-[#135944] font-semibold' : 'text-[#176B52] font-medium'}`}>
            2. Inspect Qty, Condition &amp; Serials
          </div>
          <div className={`rounded-sm px-3 py-2 text-xs ${reviewStep ? 'bg-[#D5A52E] text-[#20232C] font-semibold' : 'text-[#5B635E]'}`}>
            3. Review &amp; Post GRN to Ledger
          </div>
        </div>

        <div className="mb-5 grid grid-cols-1 gap-4 border-b border-[#DDDCD2] pb-5 md:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#20232C]">
              1. Select Purchase Order
            </label>
            <select
              value={activePo?.id || ''}
              onChange={(e) => {
                setSelectedPoId(e.target.value);
                setDrafts({});
                setReviewStep(false);
                setValidationError(null);
              }}
              className="h-10 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs font-medium text-[#20232C] focus:border-[#176B52] focus:outline-none"
            >
              {purchaseOrders.map((po) => (
                <option key={po.id} value={po.id}>
                  {po.poNumber} ┬╖ {po.supplierName} ({po.status.replace(/_/g, ' ')})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#20232C]">
              2. Destination Warehouse
            </label>
            <select
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              className="h-10 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs font-medium text-[#20232C] focus:border-[#176B52] focus:outline-none"
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} ┬╖ {w.name.replace(' (Sample)', '')}
                </option>
              ))}
            </select>
          </div>

          {activePo && (
            <div className="rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 px-3.5 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-[#20232C]">{activePo.poNumber}</span>
                <StatusTag label={activePo.status} />
              </div>
              <p className="mt-1 truncate text-xs text-[#5B635E]">
                Supplier: {activePo.supplierName}
              </p>
              <div className="mt-2 flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#DDDCD2]">
                  <div
                    className="h-full rounded-full bg-[#176B52] transition-all"
                    style={{ width: `${poProgress.pct}%` }}
                  />
                </div>
                <span className="font-mono text-[11px] font-medium tabular-nums text-[#176B52]">
                  {poProgress.prev}/{poProgress.ordered} ({poProgress.pct}%)
                </span>
              </div>
            </div>
          )}
        </div>

        {validationError && (
          <div
            role="alert"
            className="mb-4 rounded-md border border-[#D95355]/50 bg-[#D95355]/10 px-3.5 py-2.5 text-xs font-medium text-[#AD2F31]"
          >
            {validationError}
          </div>
        )}

        {activePo && activePo.status === 'COMPLETED' ? (
          <div className="rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/60 p-6 text-center text-xs text-[#5B635E]">
            Purchase Order <span className="font-mono font-semibold text-[#20232C]">{activePo.poNumber}</span> is fully received and closed. Select another open PO above.
          </div>
        ) : activePo ? (
          <>
            {!reviewStep ? (
              <div className="space-y-4">
                <div className="overflow-x-auto rounded-md border border-[#DDDCD2]">
                  <table className="w-full text-left text-[13px]">
                    <thead className="border-b border-[#DDDCD2] bg-[#F5F2EA] text-xs font-semibold text-[#5B635E]">
                      <tr>
                        <th className="px-3.5 py-2.5">Product &amp; SKU</th>
                        <th className="px-3.5 py-2.5 text-right">Ordered</th>
                        <th className="px-3.5 py-2.5 text-right">Prev. Recv</th>
                        <th className="px-3.5 py-2.5 text-right">Remaining</th>
                        <th className="px-3.5 py-2.5">Current Recv</th>
                        <th className="px-3.5 py-2.5">Damaged</th>
                        <th className="px-3.5 py-2.5 text-right">Pending After</th>
                        <th className="px-3.5 py-2.5">Condition</th>
                        <th className="px-3.5 py-2.5">IMEI / Serials (comma or line)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DDDCD2]">
                      {activePo.lines.map((line) => {
                        const prod = getProduct(line.productId);
                        const remaining = line.orderedQty - line.previouslyReceivedQty;
                        const draft = getDraft(line.id, line.productId, line.variantId, line.sku);
                        const pendingAfter = Math.max(
                          0,
                          remaining - (draft.receivedQty + draft.damagedQty),
                        );

                        return (
                          <tr key={line.id} className="align-top hover:bg-[#F5F2EA]/50">
                            <td className="px-3.5 py-3">
                              <p className="font-semibold text-[#20232C]">{prod?.name}</p>
                              <p className="font-mono text-xs text-[#5B635E]">{line.sku}</p>
                            </td>
                            <td className="px-3.5 py-3 text-right font-mono tabular-nums">
                              {line.orderedQty}
                            </td>
                            <td className="px-3.5 py-3 text-right font-mono tabular-nums text-[#5B635E]">
                              {line.previouslyReceivedQty}
                            </td>
                            <td className="px-3.5 py-3 text-right font-mono font-semibold tabular-nums text-[#196B67]">
                              {remaining}
                            </td>
                            <td className="px-3.5 py-3">
                              <input
                                type="number"
                                min={0}
                                max={remaining}
                                aria-label={`Current received quantity for ${line.sku}`}
                                value={draft.receivedQty}
                                onChange={(e) =>
                                  updateDraft(
                                    line.id,
                                    { receivedQty: Math.max(0, Number(e.target.value) || 0) },
                                    draft,
                                  )
                                }
                                className="h-8 w-20 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-2 font-mono text-xs tabular-nums focus:border-[#176B52] focus:outline-none"
                              />
                            </td>
                            <td className="px-3.5 py-3">
                              <input
                                type="number"
                                min={0}
                                max={remaining}
                                aria-label={`Damaged quantity for ${line.sku}`}
                                value={draft.damagedQty}
                                onChange={(e) =>
                                  updateDraft(
                                    line.id,
                                    { damagedQty: Math.max(0, Number(e.target.value) || 0) },
                                    draft,
                                  )
                                }
                                className="h-8 w-20 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-2 font-mono text-xs tabular-nums focus:border-[#176B52] focus:outline-none"
                              />
                            </td>
                            <td className="px-3.5 py-3 text-right font-mono tabular-nums text-[#7A590D]">
                              {pendingAfter}
                            </td>
                            <td className="px-3.5 py-3">
                              <select
                                aria-label={`Unit condition for ${line.sku}`}
                                value={draft.condition}
                                onChange={(e) =>
                                  updateDraft(
                                    line.id,
                                    { condition: e.target.value as DeviceCondition },
                                    draft,
                                  )
                                }
                                className="h-8 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-2 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
                              >
                                <option value="NEW">New</option>
                                <option value="OPEN_BOX">Open Box</option>
                                <option value="DEMO">Demo Stock (Non-Saleable)</option>
                                <option value="DAMAGED">Damaged</option>
                              </select>
                            </td>
                            <td className="px-3.5 py-3">
                              {prod?.trackingRequirement === 'BATCH_QUANTITY' ? (
                                <span className="text-xs text-[#5B635E]">Batch quantity tracked</span>
                              ) : (
                                <textarea
                                  rows={2}
                                  value={draft.serialRaw}
                                  onChange={(e) =>
                                    updateDraft(line.id, { serialRaw: e.target.value }, draft)
                                  }
                                  placeholder="Enter IMEI / SN..."
                                  className="w-48 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] p-1.5 font-mono text-xs focus:border-[#176B52] focus:outline-none"
                                />
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <div className="flex-1">
                    <label className="mb-1 block text-xs font-medium text-[#20232C]">
                      Receiving Notes / Dock Remarks
                    </label>
                    <input
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Optional carrier waybill or dock inspection note..."
                      className="h-9 w-full max-w-lg rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleReviewValidate}
                    className="inline-flex h-9 items-center gap-2 rounded-md bg-[#176B52] px-5 text-xs font-semibold text-[#FCFBF8] hover:bg-[#125642] whitespace-nowrap"
                  >
                    <PackageCheck className="h-4 w-4" />
                    <span>Review Receiving Summary</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 rounded-md border border-[#176B52]/35 bg-[#36A6A0]/8 p-4 text-xs">
                <h3 className="font-display text-sm font-semibold text-[#20232C]">
                  Receiving Summary Confirmation ┬╖ {activePo.poNumber}
                </h3>
                <p className="text-[#5B635E]">
                  Destination: <span className="font-medium text-[#20232C]">{locationName(warehouseId)}</span>
                </p>
                <div className="divide-y divide-[#DDDCD2] rounded-md border border-[#DDDCD2] bg-[#FCFBF8]">
                  {activePo.lines.map((line) => {
                    const draft = getDraft(line.id, line.productId, line.variantId, line.sku);
                    if (draft.receivedQty + draft.damagedQty === 0) return null;
                    return (
                      <div key={line.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                        <div>
                          <span className="font-mono font-semibold text-[#20232C]">{line.sku}</span>
                          <span className="ml-2 text-[#5B635E]">
                            Condition: {draft.condition === 'DEMO' ? 'Demo Stock' : draft.condition.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <div className="font-mono tabular-nums">
                          Received: <strong className="text-[#176B52]">{draft.receivedQty}</strong> ┬╖ Damaged:{' '}
                          <strong className="text-[#AD2F31]">{draft.damagedQty}</strong>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setReviewStep(false)}
                    disabled={submitting}
                    className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 py-2 text-xs font-medium text-[#20232C]"
                  >
                    Back to Edit
                  </button>
                  <button
                    type="button"
                    onClick={handleSubmitReceiving}
                    disabled={submitting}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#176B52] px-5 py-2 text-xs font-semibold text-[#FCFBF8] hover:bg-[#125642] disabled:opacity-60"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{submitting ? 'Posting GRN...' : 'Confirm & Post Receiving'}</span>
                  </button>
                </div>
              </div>
            )}
          </>
        ) : null}
      </section>

      {/* Receiving History */}
      <section className="space-y-3">
        <h2 className="font-display text-sm font-semibold text-[#20232C]">
          Posted Goods Receipt History
        </h2>
        <DataTable
          data={receivingRecords}
          columns={historyColumns}
          keyExtractor={(r) => r.id}
          onRowClick={(r) => setSelectedGrn(r)}
          isLoading={isLoading}
          pageSize={6}
        />
      </section>

      <Modal
        open={Boolean(selectedGrn)}
        onClose={() => setSelectedGrn(null)}
        title={`Goods Receipt Note ┬╖ ${selectedGrn?.grnReference || ''}`}
        subtitle={
          selectedGrn
            ? `${selectedGrn.poNumber} ┬╖ ${locationName(selectedGrn.warehouseId)} ┬╖ Received by ${selectedGrn.receivedByEmployeeName}`
            : undefined
        }
        size="lg"
      >
        {selectedGrn && (
          <div className="space-y-4 text-xs text-[#20232C]">
            <div className="overflow-x-auto rounded-md border border-[#DDDCD2]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#DDDCD2] bg-[#F5F2EA] font-semibold text-[#5B635E]">
                  <tr>
                    <th className="px-3.5 py-2.5">Product &amp; SKU</th>
                    <th className="px-3.5 py-2.5">Condition</th>
                    <th className="px-3.5 py-2.5 text-right">Received</th>
                    <th className="px-3.5 py-2.5 text-right">Damaged</th>
                    <th className="px-3.5 py-2.5">IMEI / Serials</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDDCD2]">
                  {selectedGrn.lines.map((l) => (
                    <tr key={l.poLineId}>
                      <td className="px-3.5 py-2.5">
                        <p className="font-medium text-[#20232C]">
                          {getProduct(l.productId)?.name || l.sku}
                        </p>
                        <p className="font-mono text-[#5B635E]">{l.sku}</p>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <StatusTag label={l.condition} />
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono font-semibold tabular-nums text-[#176B52]">
                        {l.receivedQty}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-[#AD2F31]">
                        {l.damagedQty}
                      </td>
                      <td className="px-3.5 py-2.5 font-mono text-[#5B635E]">
                        {l.serialNumbers.length > 0 ? l.serialNumbers.join(', ') : 'Batch'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {selectedGrn.notes && (
              <div className="rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-3 text-[#20232C]">
                <span className="font-semibold">Dock Remarks:</span> {selectedGrn.notes}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
