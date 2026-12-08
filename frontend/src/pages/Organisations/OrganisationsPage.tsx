import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Building2, MapPin, Plus, Shield, Users, Warehouse } from 'lucide-react';
import {
  useCompanies,
  useEmployees,
  useLocations,
} from '../../hooks/useInventoryData';
import { useAppContext } from '../../context/AppContext';
import { inventoryService } from '../../services/inventoryService';
import { getDashboardTier, getPermittedLocations } from '../../auth/rbac';
import type { Employee, EmployeeRole, LocationType } from '../../types/inventory';
import { StatusTag } from '../../components/common/StatusTag';
import { Modal } from '../../components/common/Modal';
import { PageHeader } from '../../components/common/StateViews';
import { ModuleVisualBanner } from '../../components/common/MediaAssets';
import { MEDIA_ASSETS } from '../../data/sampleData';

type OrgTab = 'HIERARCHY' | 'LOCATIONS' | 'EMPLOYEES';

export const OrganisationsPage: React.FC = () => {
  const { activeCompanyId, session, pushToast } = useAppContext();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const { data: companies = [] } = useCompanies();
  const { data: allLocations = [] } = useLocations();
  const { data: allEmployees = [] } = useEmployees();

  const tier = getDashboardTier(session?.user.role);
  const isAdmin = tier === 'ADMIN';

  const locations = useMemo(
    () => (isAdmin ? allLocations : getPermittedLocations(session, allLocations)),
    [isAdmin, allLocations, session],
  );

  const permittedLocationIds = useMemo(
    () => new Set(locations.map((l) => l.id)),
    [locations],
  );

  const employees = useMemo(
    () =>
      isAdmin
        ? allEmployees
        : allEmployees.filter(
            (emp) =>
              permittedLocationIds.has(emp.primaryLocationId) ||
              emp.assignedLocationIds.some((id) => permittedLocationIds.has(id)),
          ),
    [isAdmin, allEmployees, permittedLocationIds],
  );

  const tabFromUrl = searchParams.get('tab');
  const resolvedTab: OrgTab =
    tabFromUrl === 'LOCATIONS' || tabFromUrl === 'EMPLOYEES' ? tabFromUrl : 'HIERARCHY';

  const [activeTab, setActiveTab] = useState<OrgTab>(resolvedTab);
  useEffect(() => {
    setActiveTab(resolvedTab);
  }, [resolvedTab]);

  const handleTabChange = (next: OrgTab) => {
    setActiveTab(next);
    if (next === 'HIERARCHY') {
      setSearchParams({});
    } else {
      setSearchParams({ tab: next });
    }
  };

  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [addLocationOpen, setAddLocationOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [newLocation, setNewLocation] = useState({
    code: '',
    name: '',
    type: 'RETAIL_STORE' as LocationType,
    city: 'Lucknow' as 'Lucknow' | 'Kanpur',
    address: '',
    managerName: '',
    contactPhone: '',
    capacityUnits: 700,
  });

  const activeCompany = companies.find((c) => c.id === activeCompanyId) || companies[0];
  const warehouses = locations.filter((l) => l.type === 'WAREHOUSE');
  const stores = locations.filter((l) => l.type === 'RETAIL_STORE');

  const handleCreateLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      const created = await inventoryService.createLocation({
        companyId: activeCompanyId,
        ...newLocation,
      });
      await queryClient.invalidateQueries({ queryKey: ['locations'] });
      await queryClient.invalidateQueries({ queryKey: ['companies'] });
      await queryClient.invalidateQueries({ queryKey: ['activities'] });
      setAddLocationOpen(false);
      setNewLocation({
        code: '',
        name: '',
        type: 'RETAIL_STORE',
        city: 'Lucknow',
        address: '',
        managerName: '',
        contactPhone: '',
        capacityUnits: 700,
      });
      pushToast({
        tone: 'success',
        title: 'Location registered',
        description: `${created.code} · ${created.name} added to organisation.`,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to register location.');
    }
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmployee) return;
    try {
      await inventoryService.updateEmployeeRoleAndLocations(
        editingEmployee.id,
        editingEmployee.role,
        editingEmployee.primaryLocationId,
        editingEmployee.assignedLocationIds,
      );
      await queryClient.invalidateQueries({ queryKey: ['employees'] });
      await queryClient.invalidateQueries({ queryKey: ['activities'] });
      setEditingEmployee(null);
      pushToast({
        tone: 'success',
        title: 'Employee permissions updated',
        description: `${editingEmployee.fullName} role and location access saved.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unable to update employee.',
      });
    }
  };

  const locationCode = (id: string) =>
    locations.find((l) => l.id === id)?.code || id;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Entity & Branch Topology"
        icon={<Building2 className="h-5 w-5" />}
        accentHex="#4A2C5A"
        title={isAdmin ? 'Organisations & Facility Hierarchy' : 'My Location & Branch Team'}
        subtitle={
          isAdmin
            ? 'Company-isolated structure: Company → Locations → Warehouses / Retail Stores → Employees & Roles.'
            : 'Assigned facility profile and team members operating within your permitted location scope.'
        }
        actions={
          isAdmin ? (
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                setAddLocationOpen(true);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#4A2C5A] px-4 text-xs font-semibold text-[#FCFBF8] transition-colors hover:bg-[#382045] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Store / Warehouse</span>
            </button>
          ) : undefined
        }
      />

      <ModuleVisualBanner
        imageSrc={MEDIA_ASSETS.operations.retailShowroom}
        imageAlt="Modern Zenmark Digital electronics retail showroom and service counter"
        eyebrow="Multi-Branch Topology"
        title="Company → Warehouses / Stores → Employees & Roles"
        description="Strict company-isolated location scoping across Lucknow and Kanpur. Every warehouse manager, store manager, analyst, and service coordinator operates strictly within assigned facilities."
        accentHex="#4A2C5A"
        metrics={[
          {
            label: 'Central & Regional Warehouses',
            value: warehouses.length,
            accentClass: 'text-[#166661]',
          },
          {
            label: 'Active Retail Branches',
            value: stores.length,
            accentClass: 'text-[#4A2C5A]',
          },
          {
            label: 'Operational Role Tiers',
            value: '5 Roles',
            accentClass: 'text-[#5946B8]',
          },
        ]}
      />

      {/* Company Details Summary */}
      {activeCompany && (
        <section className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Building2 className="h-4 w-4 text-[#4A2C5A]" aria-hidden="true" />
                <h2 className="font-display text-lg font-bold text-[#20232C]">
                  {activeCompany.name}
                </h2>
                <span className="rounded-sm bg-[#A995E8]/20 px-2 py-0.5 font-mono text-xs font-semibold text-[#4A2C5A]">
                  {activeCompany.code}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#5B635E]">
                {activeCompany.legalName} · Sample Tax / Reg ID:{' '}
                <span className="font-mono text-[#20232C]">{activeCompany.gstin}</span> · HQ:{' '}
                {activeCompany.headquartersCity}
              </p>
            </div>
            <div className="grid grid-cols-3 gap-4 border-t border-[#DDDCD2] pt-3 text-xs sm:gap-6 sm:border-t-0 sm:pt-0">
              <div>
                <p className="text-xs text-[#5B635E]">Warehouses</p>
                <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#166661]">
                  {warehouses.length}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Retail Stores</p>
                <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#4A2C5A]">
                  {stores.length}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Staff Headcount</p>
                <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#20232C]">
                  {activeCompany.employeeCount}
                </p>
                <p className="font-mono text-[11px] text-[#5B635E]">
                  {employees.length} directory leads shown
                </p>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Navigation Tabs */}
      <div className="flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-1.5">
        {(
          [
            { id: 'HIERARCHY', label: 'Hierarchy View' },
            { id: 'LOCATIONS', label: isAdmin ? `Warehouses & Stores (${locations.length})` : `My Location (${locations.length})` },
            { id: 'EMPLOYEES', label: isAdmin ? `Employees & Roles (${employees.length})` : `Team (${employees.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => handleTabChange(tab.id)}
            className={`rounded-sm px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-[#4A2C5A] text-[#FCFBF8]'
                : 'text-[#5B635E] hover:text-[#20232C]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'HIERARCHY' && (
        <div className="space-y-4">
          <div className="rounded-md border border-[#D5A52E]/45 bg-[#D5A52E]/10 px-4 py-3 text-xs leading-relaxed text-[#7A590D]">
            Store identifiers below use clearly labelled sample placeholders (`Lucknow Retail Unit 01–04`, `Kanpur Retail Unit 01–04`) until official branch names and store codes are supplied by Zenmark Digital.
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Lucknow Cluster */}
            <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5">
              <h3 className="mb-3 flex items-center gap-2 font-display text-sm font-semibold text-[#20232C]">
                <MapPin className="h-4 w-4 text-[#4A2C5A]" aria-hidden="true" />
                <span>Lucknow Operations Cluster</span>
              </h3>
              <div className="divide-y divide-[#DDDCD2]">
                {locations
                  .filter((l) => l.city === 'Lucknow')
                  .map((loc) => {
                    const assignedStaff = employees.filter((e) =>
                      e.assignedLocationIds.includes(loc.id),
                    );
                    return (
                      <div key={loc.id} className="py-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {loc.type === 'WAREHOUSE' ? (
                              <Warehouse className="h-3.5 w-3.5 text-[#36A6A0]" aria-hidden="true" />
                            ) : (
                              <Building2 className="h-3.5 w-3.5 text-[#4A2C5A]" aria-hidden="true" />
                            )}
                            <span className="font-mono font-semibold text-[#20232C]">{loc.code}</span>
                            <span className="font-medium text-[#20232C]">{loc.name}</span>
                          </div>
                          <StatusTag label={loc.type} />
                        </div>
                        <p className="mt-1.5 text-xs text-[#5B635E]">{loc.address}</p>
                        <p className="mt-1 font-mono text-xs text-[#5B635E]">
                          Manager: {loc.managerName} · Authorized Leads: {assignedStaff.length} · Cap: {loc.capacityUnits} units
                        </p>
                      </div>
                    );
                  })}
              </div>
            </div>

            {/* Kanpur Cluster */}
            <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5">
              <h3 className="mb-3 flex items-center gap-2 font-display text-sm font-semibold text-[#20232C]">
                <MapPin className="h-4 w-4 text-[#5946B8]" aria-hidden="true" />
                <span>Kanpur Operations Cluster</span>
              </h3>
              <div className="divide-y divide-[#DDDCD2]">
                {locations
                  .filter((l) => l.city === 'Kanpur')
                  .map((loc) => {
                    const assignedStaff = employees.filter((e) =>
                      e.assignedLocationIds.includes(loc.id),
                    );
                    return (
                      <div key={loc.id} className="py-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Building2 className="h-3.5 w-3.5 text-[#4A2C5A]" aria-hidden="true" />
                            <span className="font-mono font-semibold text-[#20232C]">{loc.code}</span>
                            <span className="font-medium text-[#20232C]">{loc.name}</span>
                          </div>
                          <StatusTag label={loc.type} />
                        </div>
                        <p className="mt-1.5 text-xs text-[#5B635E]">{loc.address}</p>
                        <p className="mt-1 font-mono text-xs text-[#5B635E]">
                          Manager: {loc.managerName} · Authorized Leads: {assignedStaff.length} · Cap: {loc.capacityUnits} units
                        </p>
                      </div>
                    );
                  })}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'LOCATIONS' && (
        <div className="overflow-hidden rounded-md border border-[#DDDCD2] bg-[#FCFBF8]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px] text-[#20232C]">
              <thead className="border-b border-[#DDDCD2] bg-[#F5F2EA] text-xs font-semibold tracking-wide text-[#5B635E]">
                <tr>
                  <th className="px-4 py-3 whitespace-nowrap">Code</th>
                  <th className="px-4 py-3">Facility Name</th>
                  <th className="px-4 py-3 whitespace-nowrap">Type</th>
                  <th className="px-4 py-3 whitespace-nowrap">City</th>
                  <th className="px-4 py-3">Manager</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Capacity</th>
                  <th className="px-4 py-3 whitespace-nowrap">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDDCD2]">
                {locations.map((loc) => (
                  <tr key={loc.id} className="hover:bg-[#F5F2EA]/60">
                    <td className="px-4 py-3.5 font-mono text-xs font-semibold whitespace-nowrap text-[#4A2C5A]">
                      {loc.code}
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="font-medium text-[#20232C]">{loc.name}</p>
                      <p className="mt-0.5 text-xs text-[#5B635E]">{loc.address}</p>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <StatusTag label={loc.type} />
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">{loc.city}</td>
                    <td className="px-4 py-3.5">
                      <p className="text-[#20232C]">{loc.managerName}</p>
                      <p className="mt-0.5 font-mono text-xs text-[#5B635E]">{loc.contactPhone}</p>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {loc.capacityUnits}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <StatusTag label={loc.isActive ? 'ACTIVE' : 'INACTIVE'} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'EMPLOYEES' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 py-3 text-xs">
            <div className="text-[#5B635E]">
              Showing <span className="font-mono font-semibold text-[#20232C]">{employees.length}</span> sample role leads representing{' '}
              <span className="font-mono font-semibold text-[#20232C]">{activeCompany?.employeeCount ?? 110}</span> employees across 5 operational role categories.
            </div>
            <select
              aria-label="Filter employees by role"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="h-8 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-2.5 text-xs text-[#20232C] focus:border-[#4A2C5A] focus:outline-none"
            >
              <option value="ALL">All Role Categories (5)</option>
              <option value="OPERATIONS_ADMIN">Operations Admin</option>
              <option value="WAREHOUSE_MANAGER">Warehouse Manager</option>
              <option value="STORE_MANAGER">Store Manager</option>
              <option value="INVENTORY_ANALYST">Inventory Analyst</option>
              <option value="SERVICE_COORDINATOR">Service Coordinator</option>
            </select>
          </div>

          <div className="overflow-hidden rounded-md border border-[#DDDCD2] bg-[#FCFBF8]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px] text-[#20232C]">
                <thead className="border-b border-[#DDDCD2] bg-[#F5F2EA] text-xs font-semibold tracking-wide text-[#5B635E]">
                  <tr>
                    <th className="px-4 py-3 whitespace-nowrap">Employee ID</th>
                    <th className="px-4 py-3">Name &amp; Email</th>
                    <th className="px-4 py-3">Operational Role</th>
                    <th className="px-4 py-3 whitespace-nowrap">Primary Location</th>
                    <th className="px-4 py-3 whitespace-nowrap">Scope</th>
                    {isAdmin && <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDDCD2]">
                  {employees
                    .filter((emp) => roleFilter === 'ALL' || emp.role === roleFilter)
                    .map((emp) => (
                      <tr key={emp.id} className="hover:bg-[#F5F2EA]/60">
                        <td className="px-4 py-3.5 font-mono text-xs font-semibold whitespace-nowrap text-[#4A2C5A]">
                          {emp.employeeCode}
                        </td>
                        <td className="px-4 py-3.5">
                          <p className="font-medium text-[#20232C]">{emp.fullName}</p>
                          <p className="mt-0.5 font-mono text-xs text-[#5B635E]">{emp.email}</p>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[#20232C]">
                            <Shield className="h-3.5 w-3.5 text-[#5946B8]" aria-hidden="true" />
                            {emp.role.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs whitespace-nowrap text-[#20232C]">
                          {locationCode(emp.primaryLocationId)}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs whitespace-nowrap text-[#5B635E]">
                          {emp.assignedLocationIds.length} location(s)
                        </td>
                        {isAdmin && (
                          <td className="px-4 py-3.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setEditingEmployee({ ...emp })}
                              className="inline-flex items-center gap-1.5 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 py-1.5 text-xs font-medium text-[#20232C] hover:bg-[#E9E5DA]"
                            >
                              <Users className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Assign Role / Scope</span>
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Add Location Modal */}
      <Modal
        open={addLocationOpen}
        onClose={() => setAddLocationOpen(false)}
        title="Register Warehouse or Retail Store"
        size="md"
      >
        <form onSubmit={handleCreateLocation} className="space-y-3.5 text-xs text-[#20232C]">
          {formError && (
            <div
              role="alert"
              className="rounded-md border border-[#D95355]/50 bg-[#D95355]/10 px-3 py-2 text-[#AD2F31]"
            >
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium text-[#20232C]">Location Code</label>
              <input
                required
                value={newLocation.code}
                onChange={(e) => setNewLocation({ ...newLocation, code: e.target.value.toUpperCase() })}
                placeholder="STR-LKO-05"
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono uppercase focus:border-[#4A2C5A] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#20232C]">Facility Type</label>
              <select
                value={newLocation.type}
                onChange={(e) =>
                  setNewLocation({ ...newLocation, type: e.target.value as LocationType })
                }
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 focus:border-[#4A2C5A] focus:outline-none"
              >
                <option value="RETAIL_STORE">Retail Store</option>
                <option value="WAREHOUSE">Central / Regional Warehouse</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium text-[#20232C]">Official Facility Name</label>
            <input
              required
              value={newLocation.name}
              onChange={(e) => setNewLocation({ ...newLocation, name: e.target.value })}
              placeholder="e.g. Lucknow Branch 05"
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 focus:border-[#4A2C5A] focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium text-[#20232C]">City</label>
              <select
                value={newLocation.city}
                onChange={(e) =>
                  setNewLocation({ ...newLocation, city: e.target.value as 'Lucknow' | 'Kanpur' })
                }
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 focus:border-[#4A2C5A] focus:outline-none"
              >
                <option value="Lucknow">Lucknow</option>
                <option value="Kanpur">Kanpur</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#20232C]">Storage Capacity (Units)</label>
              <input
                type="number"
                min={50}
                value={newLocation.capacityUnits}
                onChange={(e) =>
                  setNewLocation({ ...newLocation, capacityUnits: Number(e.target.value) || 100 })
                }
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono tabular-nums focus:border-[#4A2C5A] focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium text-[#20232C]">Street Address</label>
            <input
              required
              value={newLocation.address}
              onChange={(e) => setNewLocation({ ...newLocation, address: e.target.value })}
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 focus:border-[#4A2C5A] focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium text-[#20232C]">Facility Manager</label>
              <input
                required
                value={newLocation.managerName}
                onChange={(e) => setNewLocation({ ...newLocation, managerName: e.target.value })}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 focus:border-[#4A2C5A] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#20232C]">Contact Phone</label>
              <input
                required
                value={newLocation.contactPhone}
                onChange={(e) => setNewLocation({ ...newLocation, contactPhone: e.target.value })}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono focus:border-[#4A2C5A] focus:outline-none"
              />
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2.5 border-t border-[#DDDCD2] pt-4">
            <button
              type="button"
              onClick={() => setAddLocationOpen(false)}
              className="rounded-md border border-[#DDDCD2] px-4 py-2 font-medium text-[#20232C] hover:bg-[#F5F2EA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#4A2C5A] px-4 py-2 font-semibold text-[#FCFBF8] hover:bg-[#382045]"
            >
              Create Facility
            </button>
          </div>
        </form>
      </Modal>

      {/* Employee Role & Location Assignment Modal */}
      <Modal
        open={Boolean(editingEmployee)}
        onClose={() => setEditingEmployee(null)}
        title={`Role & Location Scope · ${editingEmployee?.fullName || ''}`}
        size="md"
      >
        {editingEmployee && (
          <form onSubmit={handleSaveEmployee} className="space-y-4 text-xs text-[#20232C]">
            <div>
              <label className="mb-1 block font-medium text-[#20232C]">Role</label>
              <select
                value={editingEmployee.role}
                onChange={(e) =>
                  setEditingEmployee({
                    ...editingEmployee,
                    role: e.target.value as EmployeeRole,
                  })
                }
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 focus:border-[#4A2C5A] focus:outline-none"
              >
                <option value="OPERATIONS_ADMIN">Operations Admin</option>
                <option value="WAREHOUSE_MANAGER">Warehouse Manager</option>
                <option value="STORE_MANAGER">Store Manager</option>
                <option value="INVENTORY_ANALYST">Inventory Analyst</option>
                <option value="SERVICE_COORDINATOR">Service Coordinator</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#20232C]">Primary Location</label>
              <select
                value={editingEmployee.primaryLocationId}
                onChange={(e) =>
                  setEditingEmployee({
                    ...editingEmployee,
                    primaryLocationId: e.target.value,
                  })
                }
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 focus:border-[#4A2C5A] focus:outline-none"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} · {l.name.replace(' (Sample)', '')}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block font-medium text-[#20232C]">Authorized Locations</label>
              <div className="max-h-44 space-y-2 overflow-y-auto rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/60 p-3">
                {locations.map((l) => (
                  <label key={l.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={editingEmployee.assignedLocationIds.includes(l.id)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...editingEmployee.assignedLocationIds, l.id]
                          : editingEmployee.assignedLocationIds.filter((id) => id !== l.id);
                        setEditingEmployee({
                          ...editingEmployee,
                          assignedLocationIds: next,
                        });
                      }}
                      className="h-3.5 w-3.5 accent-[#4A2C5A]"
                    />
                    <span className="font-mono text-[#20232C]">{l.code}</span>
                    <span className="text-[#5B635E]">{l.name.replace(' (Sample)', '')}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2.5 border-t border-[#DDDCD2] pt-4">
              <button
                type="button"
                onClick={() => setEditingEmployee(null)}
                className="rounded-md border border-[#DDDCD2] px-4 py-2 font-medium text-[#20232C] hover:bg-[#F5F2EA]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-[#4A2C5A] px-4 py-2 font-semibold text-[#FCFBF8] hover:bg-[#382045]"
              >
                Save Permissions
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
