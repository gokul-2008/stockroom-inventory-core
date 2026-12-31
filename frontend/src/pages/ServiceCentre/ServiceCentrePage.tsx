import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Wrench } from 'lucide-react';
import {
  useLocations,
  useProducts,
  useSerializedDevices,
  useServiceRecords,
} from '../../hooks/useInventoryData';
import { useAppContext } from '../../context/AppContext';
import { inventoryService } from '../../services/inventoryService';
import { MEDIA_ASSETS } from '../../data/sampleData';
import type { DeviceCondition, ServiceRecord, ServiceStatus } from '../../types/inventory';
import { DataTable, ColumnDef } from '../../components/common/DataTable';
import { StatusTag } from '../../components/common/StatusTag';
import { Modal } from '../../components/common/Modal';
import { PageHeader } from '../../components/common/StateViews';
import { ModuleVisualBanner } from '../../components/common/MediaAssets';
import { formatDateTime } from '../../utils/formatters';

const NEXT_STATUS_OPTIONS: Record<ServiceStatus, ServiceStatus[]> = {
  REPORTED: ['APPROVED', 'UNREPAIRABLE'],
  APPROVED: ['SENT', 'UNREPAIRABLE'],
  SENT: ['UNDER_REPAIR'],
  UNDER_REPAIR: ['REPAIRED', 'UNREPAIRABLE'],
  REPAIRED: ['RETURNED'],
  RETURNED: [],
  UNREPAIRABLE: [],
};

const RMA_PIPELINE: ServiceStatus[] = [
  'REPORTED',
  'APPROVED',
  'SENT',
  'UNDER_REPAIR',
  'REPAIRED',
  'RETURNED',
];

export const ServiceCentrePage: React.FC = () => {
  const { activeCompanyId, session, pushToast } = useAppContext();
  const queryClient = useQueryClient();

  const { data: records = [], isLoading } = useServiceRecords();
  const { data: devices = [] } = useSerializedDevices();
  const { data: locations = [] } = useLocations();
  const { data: products = [] } = useProducts();

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [registerOpen, setRegisterOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<ServiceRecord | null>(null);

  const [newTicket, setNewTicket] = useState({
    identifier: '',
    originLocationId: 'loc-lko-01',
    serviceCentreName: 'Aether Authorized Care ΓÇö Lucknow Hub',
    reportedFault: '',
  });
  const [statusNote, setStatusNote] = useState('');
  const [returnCondition, setReturnCondition] = useState<DeviceCondition>('OPEN_BOX');
  const [formError, setFormError] = useState<string | null>(null);

  const locationName = (id: string) =>
    locations.find((l) => l.id === id)?.name.replace(' (Sample)', '') || id;
  const getProduct = (id: string) => products.find((p) => p.id === id);

  const filteredRecords = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return records.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.identifier.toLowerCase().includes(q) ||
        r.ticketRef.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        r.serviceCentreName.toLowerCase().includes(q)
      );
    });
  }, [records, searchTerm, statusFilter]);

  const refreshService = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['serviceRecords'] }),
      queryClient.invalidateQueries({ queryKey: ['devices'] }),
      queryClient.invalidateQueries({ queryKey: ['balances'] }),
      queryClient.invalidateQueries({ queryKey: ['movements'] }),
      queryClient.invalidateQueries({ queryKey: ['activities'] }),
    ]);
  };

  const handleRegisterFaulty = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      const created = await inventoryService.registerServiceTicket({
        companyId: activeCompanyId,
        identifier: newTicket.identifier,
        originLocationId: newTicket.originLocationId,
        serviceCentreName: newTicket.serviceCentreName,
        reportedFault: newTicket.reportedFault,
        reportedByName: session?.user.fullName || 'Service Coordinator',
      });
      await refreshService();
      setRegisterOpen(false);
      setNewTicket({
        identifier: '',
        originLocationId: 'loc-lko-01',
        serviceCentreName: 'Aether Authorized Care ΓÇö Lucknow Hub',
        reportedFault: '',
      });
      pushToast({
        tone: 'warning',
        title: 'Faulty device quarantined',
        description: `${created.ticketRef} logged; IMEI/Serial isolated from available stock.`,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to register service ticket.');
    }
  };

  const handleAdvanceStatus = async (nextStatus: ServiceStatus) => {
    if (!selectedRecord) return;
    try {
      const updated = await inventoryService.updateServiceStatus(
        selectedRecord.id,
        nextStatus,
        session?.user.fullName || 'Service Coordinator',
        statusNote.trim() || `Status updated to ${nextStatus}`,
        nextStatus === 'RETURNED' ? returnCondition : undefined,
      );
      await refreshService();
      setSelectedRecord(updated);
      setStatusNote('');
      pushToast({
        tone: 'success',
        title: 'Service ticket updated',
        description: `${updated.ticketRef} transitioned to ${nextStatus.replace(/_/g, ' ')}.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Status update failed',
        description: err instanceof Error ? err.message : 'Unable to update service status.',
      });
    }
  };

  const columns: ColumnDef<ServiceRecord>[] = [
    {
      key: 'ticket',
      header: 'Ticket Ref',
      sortValue: (r) => r.ticketRef,
      render: (r) => <span className="font-mono font-semibold text-[#B83F78]">{r.ticketRef}</span>,
    },
    {
      key: 'imei',
      header: 'IMEI / Serial',
      sortValue: (r) => r.identifier,
      render: (r) => (
        <div>
          <p className="font-mono font-medium text-[#20232C]">{r.identifier}</p>
          <p className="text-xs text-[#5B635E]">{getProduct(r.productId)?.name || r.sku}</p>
        </div>
      ),
    },
    {
      key: 'origin',
      header: 'Origin Location',
      render: (r) => <span className="text-[#20232C]">{locationName(r.originLocationId)}</span>,
    },
    {
      key: 'centre',
      header: 'Service Centre',
      render: (r) => <span className="text-[#20232C]">{r.serviceCentreName}</span>,
    },
    {
      key: 'dispatch',
      header: 'Dispatch / Return',
      render: (r) => (
        <span className="font-mono text-xs text-[#5B635E]">
          {r.dispatchDate || 'Pending'} ΓåÆ {r.returnDate || 'Active'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Repair Status',
      sortValue: (r) => r.status,
      render: (r) => <StatusTag label={r.status} />,
    },
  ];

  const eligibleDevices = devices.filter(
    (d) => d.status === 'IN_STOCK' || d.status === 'RESERVED',
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="RMA & Diagnostics"
        icon={<Wrench className="h-5 w-5" />}
        accentHex="#B83F78"
        title="Service & Warranty Operations"
        subtitle="Quarantine faulty serialized hardware separately from saleable stock and track RMA repair lifecycles."
        actions={
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setRegisterOpen(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#B83F78] px-4 text-xs font-semibold text-[#FCFBF8] transition-colors hover:bg-[#962D5F] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Register Faulty Device</span>
          </button>
        }
      />

      {/* Editorial Diagnostics Banner */}
      <ModuleVisualBanner
        imageSrc={MEDIA_ASSETS.operations.serviceBench}
        imageAlt="Electronics calibration and warranty repair workbench"
        eyebrow="Quarantine & Warranty Bench"
        title="Faulty Hardware Isolation Policy"
        description="Every device logged in the Service Centre module is immediately removed from normal available inventory and tracked under serialized service custody until returned with a verified post-repair condition or retired as unrepairable."
        accentHex="#B83F78"
        metrics={[
          {
            label: 'Active Service Tickets',
            value: records.filter((r) => r.status !== 'RETURNED' && r.status !== 'UNREPAIRABLE').length,
            accentClass: 'text-[#B83F78]',
          },
          {
            label: 'In Repair / Sent',
            value: records.filter((r) => r.status === 'SENT' || r.status === 'UNDER_REPAIR').length,
            accentClass: 'text-[#7A590D]',
          },
          {
            label: 'Ready for Return',
            value: records.filter((r) => r.status === 'REPAIRED').length,
            accentClass: 'text-[#135944]',
          },
        ]}
      />

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-3.5">
        <div className="relative w-full sm:w-auto">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#69716B]" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search IMEI, serial, ticket ref, service centre..."
            className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] pr-3 pl-8 text-xs text-[#20232C] placeholder:text-[#69716B] focus:border-[#B83F78] focus:outline-none sm:w-72"
          />
        </div>
        <select
          aria-label="Filter by service status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#B83F78] focus:outline-none"
        >
          <option value="ALL">All Service Statuses</option>
          <option value="REPORTED">Reported</option>
          <option value="APPROVED">Approved</option>
          <option value="SENT">Sent</option>
          <option value="UNDER_REPAIR">Under Repair</option>
          <option value="REPAIRED">Repaired</option>
          <option value="RETURNED">Returned</option>
          <option value="UNREPAIRABLE">Unrepairable</option>
        </select>
      </div>

      <DataTable
        data={filteredRecords}
        columns={columns}
        keyExtractor={(r) => r.id}
        onRowClick={(r) => setSelectedRecord(r)}
        isLoading={isLoading}
      />

      {/* Register Faulty Device Modal */}
      <Modal
        open={registerOpen}
        onClose={() => setRegisterOpen(false)}
        title="Register Faulty Serialized Device"
        subtitle="Quarantines the IMEI/Serial from saleable stock immediately."
        size="md"
      >
        <form onSubmit={handleRegisterFaulty} className="space-y-4 text-xs text-[#20232C]">
          {formError && (
            <div className="rounded-md border border-[#D95355]/50 bg-[#D95355]/10 px-3 py-2 text-[#AD2F31]">
              {formError}
            </div>
          )}
          <div>
            <label className="mb-1 block font-medium">IMEI / Serial Number</label>
            <input
              required
              list="eligible-devices-list"
              value={newTicket.identifier}
              onChange={(e) => setNewTicket({ ...newTicket, identifier: e.target.value })}
              placeholder="Enter or select IMEI / Serial Number"
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono text-xs uppercase focus:border-[#B83F78] focus:outline-none"
            />
            <datalist id="eligible-devices-list">
              {eligibleDevices.map((d) => (
                <option key={d.id} value={d.identifier}>
                  {d.sku} ({locationName(d.locationId)})
                </option>
              ))}
            </datalist>
          </div>
          <div>
            <label className="mb-1 block font-medium">Origin Location</label>
            <select
              value={newTicket.originLocationId}
              onChange={(e) =>
                setNewTicket({ ...newTicket, originLocationId: e.target.value })
              }
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 focus:border-[#B83F78] focus:outline-none"
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code} ┬╖ {l.name.replace(' (Sample)', '')}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-medium">Assigned Service Centre</label>
            <input
              required
              value={newTicket.serviceCentreName}
              onChange={(e) =>
                setNewTicket({ ...newTicket, serviceCentreName: e.target.value })
              }
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 focus:border-[#B83F78] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">Reported Fault Description</label>
            <textarea
              required
              rows={3}
              value={newTicket.reportedFault}
              onChange={(e) =>
                setNewTicket({ ...newTicket, reportedFault: e.target.value })
              }
              placeholder="Describe hardware symptom, diagnostic error code, or physical issue..."
              className="w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] p-2.5 focus:border-[#B83F78] focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2.5 border-t border-[#DDDCD2] pt-4">
            <button
              type="button"
              onClick={() => setRegisterOpen(false)}
              className="rounded-md border border-[#DDDCD2] px-4 py-2 font-medium hover:bg-[#F5F2EA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#B83F78] px-4 py-2 font-semibold text-[#FCFBF8] hover:bg-[#962D5F]"
            >
              Log Fault Ticket
            </button>
          </div>
        </form>
      </Modal>

      {/* Ticket Detail & Progression Modal */}
      <Modal
        open={Boolean(selectedRecord)}
        onClose={() => setSelectedRecord(null)}
        title={`Service Ticket ┬╖ ${selectedRecord?.ticketRef || ''}`}
        subtitle={
          selectedRecord
            ? `${selectedRecord.identifier} ┬╖ ${selectedRecord.sku} ┬╖ ${selectedRecord.serviceCentreName}`
            : undefined
        }
        size="lg"
      >
        {selectedRecord && (
          <div className="space-y-5 text-xs">
            {/* RMA Lifecycle Progress */}
            <div className="rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-3.5">
              <p className="mb-2 text-[11px] font-semibold tracking-wider text-[#5B635E] uppercase">
                RMA Lifecycle Stage
              </p>
              {selectedRecord.status === 'UNREPAIRABLE' ? (
                <div className="flex items-center gap-2">
                  <StatusTag label="UNREPAIRABLE" />
                  <span className="text-xs text-[#AD2F31]">
                    Device marked permanently unrepairable and retired from saleable pool.
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                  {RMA_PIPELINE.map((stage, idx) => {
                    const currentIdx = RMA_PIPELINE.indexOf(selectedRecord.status);
                    const done = idx < currentIdx;
                    const active = idx === currentIdx;
                    return (
                      <div
                        key={stage}
                        className={`rounded-sm border px-2 py-1.5 text-center font-mono text-[10px] font-semibold ${
                          active
                            ? 'border-[#B83F78] bg-[#B83F78] text-[#FCFBF8]'
                            : done
                              ? 'border-[#176B52]/30 bg-[#176B52]/12 text-[#135944]'
                              : 'border-[#DDDCD2] bg-[#FCFBF8] text-[#69716B]'
                        }`}
                      >
                        {stage.replace(/_/g, ' ')}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/60 p-4 sm:grid-cols-4">
              <div>
                <p className="text-xs text-[#5B635E]">Status</p>
                <div className="mt-1">
                  <StatusTag label={selectedRecord.status} />
                </div>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Origin</p>
                <p className="mt-1 font-medium text-[#20232C]">{locationName(selectedRecord.originLocationId)}</p>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Dispatched</p>
                <p className="mt-1 font-mono text-[#20232C]">{selectedRecord.dispatchDate || 'Not sent'}</p>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Final Condition</p>
                <p className="mt-1 font-mono text-[#20232C]">
                  {selectedRecord.finalCondition === 'DEMO'
                    ? 'Demo Stock'
                    : selectedRecord.finalCondition?.replace(/_/g, ' ') || 'Pending'}
                </p>
              </div>
            </div>

            <div className="rounded-md border border-[#DDDCD2] p-3.5">
              <p className="text-xs font-medium text-[#5B635E]">Reported Fault</p>
              <p className="mt-1 text-[#20232C]">{selectedRecord.reportedFault}</p>
            </div>

            {NEXT_STATUS_OPTIONS[selectedRecord.status].length > 0 && (
              <div className="space-y-3 rounded-md border border-[#B83F78]/30 bg-[#B83F78]/5 p-4">
                <h3 className="flex items-center gap-1.5 font-semibold text-[#20232C]">
                  <Wrench className="h-3.5 w-3.5 text-[#B83F78]" />
                  <span>Update Service Lifecycle Stage</span>
                </h3>
                <input
                  value={statusNote}
                  onChange={(e) => setStatusNote(e.target.value)}
                  placeholder="Optional technician note or RMA reference..."
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-3 text-xs text-[#20232C] focus:border-[#B83F78] focus:outline-none"
                />
                {NEXT_STATUS_OPTIONS[selectedRecord.status].includes('RETURNED') && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#5B635E]">
                      Final Post-Repair Condition
                    </label>
                    <select
                      value={returnCondition}
                      onChange={(e) => setReturnCondition(e.target.value as DeviceCondition)}
                      className="h-8 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-2.5 text-xs text-[#20232C]"
                    >
                      <option value="OPEN_BOX">Open Box (Restockable)</option>
                      <option value="NEW">New / Factory Sealed Replacement</option>
                      <option value="DEMO">Demo Stock (Non-Saleable)</option>
                    </select>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {NEXT_STATUS_OPTIONS[selectedRecord.status].map((nextSt) => (
                    <button
                      key={nextSt}
                      type="button"
                      onClick={() => handleAdvanceStatus(nextSt)}
                      className={`rounded-md px-3.5 py-2 text-xs font-semibold transition-colors ${
                        nextSt === 'UNREPAIRABLE'
                          ? 'border border-[#D95355] text-[#AD2F31] hover:bg-[#D95355]/10'
                          : 'bg-[#B83F78] text-[#FCFBF8] hover:bg-[#962D5F]'
                      }`}
                    >
                      Mark as {nextSt.replace(/_/g, ' ')}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h3 className="mb-2 font-semibold text-[#20232C]">Service History</h3>
              <div className="divide-y divide-[#DDDCD2] rounded-md border border-[#DDDCD2]">
                {selectedRecord.history.map((h, idx) => (
                  <div key={idx} className="flex flex-wrap items-start justify-between gap-3 px-3.5 py-2.5">
                    <div>
                      <div className="flex items-center gap-2">
                        <StatusTag label={h.status} />
                        <span className="font-medium text-[#20232C]">{h.updatedBy}</span>
                      </div>
                      <p className="mt-1 text-xs text-[#5B635E]">{h.note}</p>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-[#5B635E]">
                      {formatDateTime(h.timestamp)}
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
