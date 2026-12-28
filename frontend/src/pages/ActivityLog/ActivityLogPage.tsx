import React, { useMemo, useState } from 'react';
import { Activity, Lock, Search } from 'lucide-react';
import { useActivities, useLocations } from '../../hooks/useInventoryData';
import { useAppContext } from '../../context/AppContext';
import { getDashboardTier, getPermittedLocations } from '../../auth/rbac';
import type { AuditActivity } from '../../types/inventory';
import { DataTable, ColumnDef } from '../../components/common/DataTable';
import { StatusTag, type StatusTone } from '../../components/common/StatusTag';
import { Modal } from '../../components/common/Modal';
import { PageHeader } from '../../components/common/StateViews';
import { formatDateTime } from '../../utils/formatters';

const MODULE_TONE_MAP: Record<string, StatusTone> = {
  PRODUCTS: 'success',
  RECEIVING: 'teal',
  TRANSFERS: 'orange',
  STOCK_COUNTS: 'indigo',
  SERVICE_CENTRE: 'magenta',
  IMPORTS: 'info',
  ORGANISATIONS: 'indigo',
  REPORTS: 'info',
};

export const ActivityLogPage: React.FC = () => {
  const { session } = useAppContext();
  const { data: allActivities = [], isLoading } = useActivities();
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
  const activities = useMemo(
    () =>
      tier === 'ADMIN'
        ? allActivities
        : allActivities.filter(
            (a) => permittedLocationIds.has(a.locationId) || a.employeeId === session?.user.id,
          ),
    [tier, allActivities, permittedLocationIds, session?.user.id],
  );

  const [searchTerm, setSearchTerm] = useState('');
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [locationFilter, setLocationFilter] = useState('ALL');
  const [selectedActivity, setSelectedActivity] = useState<AuditActivity | null>(null);

  const locationName = (id: string) =>
    locations.find((l) => l.id === id)?.name.replace(' (Sample)', '') || id;

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return activities.filter((a) => {
      if (moduleFilter !== 'ALL' && a.module !== moduleFilter) return false;
      if (locationFilter !== 'ALL' && a.locationId !== locationFilter) return false;
      if (!q) return true;
      return (
        a.activityCode.toLowerCase().includes(q) ||
        a.employeeName.toLowerCase().includes(q) ||
        a.operation.toLowerCase().includes(q) ||
        a.transactionRef.toLowerCase().includes(q) ||
        (a.affectedSku?.toLowerCase().includes(q) ?? false) ||
        (a.affectedProductName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [activities, moduleFilter, locationFilter, searchTerm]);

  const distinctOperators = useMemo(
    () => new Set(activities.map((a) => a.employeeName)).size,
    [activities],
  );

  const columns: ColumnDef<AuditActivity>[] = [
    {
      key: 'id',
      header: 'Activity ID',
      sortValue: (a) => a.activityCode,
      render: (a) => <span className="font-mono text-xs font-semibold text-[#20232C]">{a.activityCode}</span>,
    },
    {
      key: 'employee',
      header: 'Employee',
      sortValue: (a) => a.employeeName,
      render: (a) => <span className="font-medium text-[#20232C]">{a.employeeName}</span>,
    },
    {
      key: 'operation',
      header: 'Operation',
      render: (a) => (
        <div>
          <p className="text-[#20232C]">{a.operation}</p>
          {a.affectedProductName && (
            <p className="mt-0.5 text-xs text-[#5B635E]">
              {a.affectedProductName} · <span className="font-mono">{a.affectedSku}</span>
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'module',
      header: 'Module',
      render: (a) => (
        <StatusTag
          label={a.module}
          tone={MODULE_TONE_MAP[a.module] ?? 'neutral'}
          showIcon={false}
        />
      ),
    },
    {
      key: 'location',
      header: 'Location',
      render: (a) => <span className="text-[#20232C]">{locationName(a.locationId)}</span>,
    },
    {
      key: 'ref',
      header: 'Transaction Ref',
      render: (a) => <span className="font-mono text-xs text-[#5B635E]">{a.transactionRef}</span>,
    },
    {
      key: 'ts',
      header: 'Timestamp',
      sortValue: (a) => a.timestamp,
      render: (a) => (
        <span className="font-mono text-xs text-[#5B635E]">{formatDateTime(a.timestamp)}</span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Immutable Ledger Audit"
        icon={<Activity className="h-5 w-5" />}
        accentHex="#20232C"
        title="Operational Activity Log"
        subtitle="Immutable system-wide audit trail across all Zenmark Digital locations. Editing or deletion is permanently disabled."
        actions={
          <div className="inline-flex items-center gap-1.5 rounded-md border border-[#36A6A0]/35 bg-[#36A6A0]/12 px-3 py-1.5 text-xs font-semibold text-[#166661]">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Read-Only Audit Trail</span>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <div className="sr-card-interactive rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-4">
          <p className="text-xs font-medium text-[#5B635E]">Total Audit Entries</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#20232C]">
            {activities.length}
          </p>
        </div>
        <div className="sr-card-interactive rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-4">
          <p className="text-xs font-medium text-[#5B635E]">Active Operators Logged</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#166661]">
            {distinctOperators}
          </p>
        </div>
        <div className="sr-card-interactive rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-4">
          <p className="text-xs font-medium text-[#5B635E]">Record Immutability</p>
          <p className="mt-1 font-mono text-xl font-bold text-[#7A590D]">
            Append-Only
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-3.5">
        <div className="relative w-full sm:w-auto">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#69716B]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search activity ID, employee, SKU, ref..."
            className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] pr-3 pl-8 text-xs text-[#20232C] placeholder:text-[#69716B] focus:border-[#20232C] focus:outline-none sm:w-72"
          />
        </div>

        <select
          aria-label="Filter by module"
          value={moduleFilter}
          onChange={(e) => setModuleFilter(e.target.value)}
          className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#20232C] focus:outline-none sm:w-auto"
        >
          <option value="ALL">All Modules</option>
          <option value="PRODUCTS">Products</option>
          <option value="RECEIVING">Receiving</option>
          <option value="TRANSFERS">Transfers</option>
          <option value="STOCK_COUNTS">Stock Counts</option>
          <option value="SERVICE_CENTRE">Service Centre</option>
          <option value="IMPORTS">Imports</option>
          <option value="ORGANISATIONS">Organisations</option>
        </select>

        {locations.length > 1 || tier === 'ADMIN' ? (
          <select
            aria-label="Filter by location"
            value={locationFilter}
            onChange={(e) => setLocationFilter(e.target.value)}
            className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#20232C] focus:outline-none sm:w-auto"
          >
            <option value="ALL">All Authorized Locations</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.code} · {l.name.replace(' (Sample)', '')}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      <DataTable
        data={filtered}
        columns={columns}
        keyExtractor={(a) => a.id}
        onRowClick={(a) => setSelectedActivity(a)}
        isLoading={isLoading}
      />

      <Modal
        open={Boolean(selectedActivity)}
        onClose={() => setSelectedActivity(null)}
        title={`Audit Entry · ${selectedActivity?.activityCode || ''}`}
        subtitle="Immutable operational audit record"
        size="md"
      >
        {selectedActivity && (
          <div className="space-y-3 text-xs text-[#20232C]">
            <div className="grid grid-cols-1 gap-3 rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-3.5 sm:grid-cols-2">
              <div>
                <p className="text-xs text-[#5B635E]">Employee</p>
                <p className="mt-0.5 font-semibold text-[#20232C]">{selectedActivity.employeeName}</p>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Transaction Ref</p>
                <p className="mt-0.5 font-mono text-[#20232C]">{selectedActivity.transactionRef}</p>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Location</p>
                <p className="mt-0.5 text-[#20232C]">{locationName(selectedActivity.locationId)}</p>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Timestamp</p>
                <p className="mt-0.5 font-mono text-[#20232C]">{formatDateTime(selectedActivity.timestamp)}</p>
              </div>
            </div>
            <div className="rounded-md border border-[#DDDCD2] p-3.5">
              <p className="font-semibold text-[#20232C]">{selectedActivity.operation}</p>
              <p className="mt-1.5 leading-relaxed text-[#5B635E]">{selectedActivity.details}</p>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
