import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw, RotateCcw, Settings as SettingsIcon, Wifi } from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import { useCompanies } from '../../hooks/useInventoryData';
import { inventoryService } from '../../services/inventoryService';
import { socketService } from '../../services/socketService';
import { IS_MOCK_ADAPTER_ACTIVE } from '../../services/apiClient';
import { getDashboardTier, getRoleDisplayTitle } from '../../auth/rbac';
import { PageHeader } from '../../components/common/StateViews';
import { StatusTag } from '../../components/common/StatusTag';
import { formatDateTime } from '../../utils/formatters';

export const SettingsPage: React.FC = () => {
  const {
    session,
    denseTables,
    setDenseTables,
    socketStatus,
    lastRealtimeEvent,
    logout,
    pushToast,
  } = useAppContext();
  const queryClient = useQueryClient();
  const { data: companies = [] } = useCompanies();
  const company = companies[0];
  const tier = getDashboardTier(session?.user.role);
  const isAdmin = tier === 'ADMIN';

  const [notifPrefs, setNotifPrefs] = useState({
    lowStockAlerts: true,
    transferDiscrepancies: true,
    pendingCountApprovals: true,
    serviceUpdates: true,
  });

  const handleSavePrefs = () => {
    pushToast({
      tone: 'success',
      title: 'Preferences updated',
      description: 'Display and operational notification preferences saved for this workstation.',
    });
  };

  const handleResetSampleData = () => {
    inventoryService.resetDevelopmentSampleData();
    queryClient.invalidateQueries();
    pushToast({
      tone: 'info',
      title: 'Development sample data reset',
      description: 'All sample Zenmark Digital balances and records restored to initial baseline.',
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={isAdmin ? 'Workstation & Tenant Preferences' : 'Profile & Preferences'}
        icon={<SettingsIcon className="h-5 w-5" />}
        accentHex={isAdmin ? '#49324F' : tier === 'MANAGER' ? '#234D3A' : '#5147A8'}
        title={isAdmin ? 'System & Workstation Settings' : 'My Profile & Preferences'}
        subtitle={
          isAdmin
            ? 'Manage operator session, display density, notification preferences, and real-time Socket.IO connection.'
            : 'Review your verified role profile, assigned location scope, and display preferences.'
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* User Profile */}
        <section className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5 text-xs text-[#20232C]">
          <h2 className="font-display text-sm font-semibold text-[#20232C]">
            Operator Profile
          </h2>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <p className="text-[#5B635E]">Full Name</p>
              <p className="mt-0.5 font-medium text-[#20232C]">{session?.user.fullName}</p>
            </div>
            <div>
              <p className="text-[#5B635E]">Corporate Email</p>
              <p className="mt-0.5 font-mono text-[#20232C]">{session?.user.email}</p>
            </div>
              <div>
                <p className="text-[#5B635E]">Assigned Role</p>
                <div className="mt-1">
                  <StatusTag label={getRoleDisplayTitle(session?.user.role)} />
                </div>
              </div>
              <div>
                <p className="text-[#5B635E]">Auth Adapter Mode</p>
                <p className="mt-0.5 font-mono text-[#5B635E]">
                  {session?.isDevelopmentAdapter ? 'Development Adapter' : 'Live Backend JWT'}
                </p>
              </div>
            </div>
          </section>

          {/* Company Preferences (Admin Only) */}
          {isAdmin && (
            <section className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5 text-xs text-[#20232C]">
              <h2 className="font-display text-sm font-semibold text-[#20232C]">
                Company Configuration
              </h2>
              {company && (
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <p className="text-[#5B635E]">Organisation</p>
                    <p className="mt-0.5 font-medium text-[#20232C]">{company.name}</p>
                  </div>
                  <div>
                    <p className="text-[#5B635E]">Currency</p>
                    <p className="mt-0.5 font-mono text-[#20232C]">{company.currency} (₹)</p>
                  </div>
                  <div>
                    <p className="text-[#5B635E]">Timezone</p>
                    <p className="mt-0.5 font-mono text-[#20232C]">{company.timezone}</p>
                  </div>
                  <div>
                    <p className="text-[#5B635E]">Sample Tax / Reg ID</p>
                    <p className="mt-0.5 font-mono text-[#20232C]">{company.gstin}</p>
                  </div>
                </div>
              )}
            </section>
          )}

        {/* Notification & Display Preferences */}
        <section className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5 text-xs text-[#20232C]">
          <h2 className="font-display text-sm font-semibold text-[#20232C]">
            Display &amp; Notification Preferences
          </h2>
          <div className="mt-4 space-y-3">
            <label className="flex items-center justify-between gap-3">
              <span>Compact high-density data tables</span>
              <input
                type="checkbox"
                checked={denseTables}
                onChange={(e) => setDenseTables(e.target.checked)}
                className="h-4 w-4 accent-[#176B52]"
              />
            </label>
            <label className="flex items-center justify-between gap-3">
              <span>Low-stock threshold alerts</span>
              <input
                type="checkbox"
                checked={notifPrefs.lowStockAlerts}
                onChange={(e) =>
                  setNotifPrefs({ ...notifPrefs, lowStockAlerts: e.target.checked })
                }
                className="h-4 w-4 accent-[#176B52]"
              />
            </label>
            <label className="flex items-center justify-between gap-3">
              <span>Transfer discrepancy notifications</span>
              <input
                type="checkbox"
                checked={notifPrefs.transferDiscrepancies}
                onChange={(e) =>
                  setNotifPrefs({ ...notifPrefs, transferDiscrepancies: e.target.checked })
                }
                className="h-4 w-4 accent-[#176B52]"
              />
            </label>
            <label className="flex items-center justify-between gap-3">
              <span>Stock count approval queue alerts</span>
              <input
                type="checkbox"
                checked={notifPrefs.pendingCountApprovals}
                onChange={(e) =>
                  setNotifPrefs({ ...notifPrefs, pendingCountApprovals: e.target.checked })
                }
                className="h-4 w-4 accent-[#176B52]"
              />
            </label>
          </div>
          <div className="mt-5 flex justify-end">
            <button
              type="button"
              onClick={handleSavePrefs}
              className="rounded-md bg-[#176B52] px-4 py-2 text-xs font-semibold text-[#FCFBF8] transition-colors hover:bg-[#135944]"
            >
              Save Preferences
            </button>
          </div>
        </section>

        {/* Real-Time Socket.IO & Session Management */}
        <section className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5 text-xs text-[#20232C]">
          <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-[#20232C]">
            <Wifi className="h-4 w-4 text-[#176B52]" aria-hidden="true" />
            <span>Real-Time Transport &amp; Session Control</span>
          </h2>
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-3">
              <div>
                <p className="font-medium text-[#20232C]">Socket.IO Status</p>
                <p className="mt-0.5 font-mono text-xs text-[#5B635E]">
                  {socketStatus.replace(/_/g, ' ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => socketService.reconnect(session?.token)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-3 py-1.5 text-xs font-medium text-[#20232C] hover:bg-[#F5F2EA]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reconnect</span>
              </button>
            </div>

            {lastRealtimeEvent && (
              <div className="rounded-md border border-[#DDDCD2] p-3">
                <p className="text-xs text-[#5B635E]">Last Real-Time Event</p>
                <p className="mt-0.5 font-mono text-[#20232C]">
                  {lastRealtimeEvent.type} · {lastRealtimeEvent.message}
                </p>
                <p className="mt-0.5 font-mono text-xs text-[#5B635E]">
                  {formatDateTime(lastRealtimeEvent.timestamp)}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DDDCD2] pt-3">
              {isAdmin && IS_MOCK_ADAPTER_ACTIVE && (
                <button
                  type="button"
                  onClick={handleResetSampleData}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 py-2 text-xs font-medium text-[#20232C] hover:bg-[#E9E5DA]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset Development Sample Data</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => logout()}
                className="rounded-md border border-[#D95355] px-4 py-2 text-xs font-semibold text-[#AD2F31] hover:bg-[#D95355]/10"
              >
                Terminate Session &amp; Sign Out
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
