import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  Boxes,
  Building2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  MapPin,
  Package,
  PackageCheck,
  Search,
  Settings,
  User,
  Users,
  Warehouse,
  Wrench,
  X,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import { useLocations } from '../../hooks/useInventoryData';
import {
  DashboardTier,
  getDashboardTier,
  getPermittedLocations,
  getRoleDisplayTitle,
  ROLE_SHELL_THEMES,
} from '../../auth/rbac';

interface NavItem {
  label: string;
  to: string;
  accentHex: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

const ROLE_NAV_SECTIONS: Record<DashboardTier, NavSection[]> = {
  ADMIN: [
    {
      title: 'EXECUTIVE',
      items: [
        { label: 'Overview', to: '/admin/dashboard', accentHex: '#E6B84F', icon: LayoutDashboard },
        { label: 'Organisations', to: '/organisations', accentHex: '#E7DDF2', icon: Building2 },
        {
          label: 'Stores and Warehouses',
          to: '/organisations?tab=LOCATIONS',
          accentHex: '#A9C8B5',
          icon: Warehouse,
        },
        {
          label: 'Employees',
          to: '/organisations?tab=EMPLOYEES',
          accentHex: '#E8796D',
          icon: Users,
        },
      ],
    },
    {
      title: 'INVENTORY & STOCK',
      items: [
        { label: 'Products', to: '/products', accentHex: '#A9C8B5', icon: Package },
        { label: 'Inventory', to: '/inventory', accentHex: '#398F88', icon: Boxes },
        { label: 'Receiving', to: '/receiving', accentHex: '#E6B84F', icon: PackageCheck },
        { label: 'Transfers', to: '/transfers', accentHex: '#E8796D', icon: ArrowLeftRight },
        { label: 'Stock Counts', to: '/stock-counts', accentHex: '#E7DDF2', icon: ClipboardCheck },
        { label: 'Stock Controls', to: '/stock-controls', accentHex: '#E7DDF2', icon: ClipboardCheck },
      ],
    },
    {
      title: 'GOVERNANCE & TOOLS',
      items: [
        { label: 'Imports', to: '/imports', accentHex: '#398F88', icon: FileSpreadsheet },
        { label: 'Service Centre', to: '/service-centre', accentHex: '#E8796D', icon: Wrench },
        { label: 'Reports', to: '/reports', accentHex: '#E7DDF2', icon: BarChart3 },
        { label: 'Activity Log', to: '/activity-log', accentHex: '#E6B84F', icon: Activity },
        { label: 'Settings', to: '/settings', accentHex: '#A9C8B5', icon: Settings },
      ],
    },
  ],
  MANAGER: [
    {
      title: 'BRANCH OPERATIONS',
      items: [
        { label: 'Overview', to: '/manager/dashboard', accentHex: '#DCEFE2', icon: LayoutDashboard },
        {
          label: 'My Location',
          to: '/organisations?tab=LOCATIONS',
          accentHex: '#E6B84F',
          icon: MapPin,
        },
        { label: 'Inventory', to: '/inventory', accentHex: '#DCEFE2', icon: Boxes },
        { label: 'Products', to: '/products', accentHex: '#A9C8B5', icon: Package },
      ],
    },
    {
      title: 'MOVEMENTS & AUDITS',
      items: [
        { label: 'Receiving', to: '/receiving', accentHex: '#DCEFE2', icon: PackageCheck },
        { label: 'Transfers', to: '/transfers', accentHex: '#E6B84F', icon: ArrowLeftRight },
        { label: 'Stock Counts', to: '/stock-counts', accentHex: '#E7DDF2', icon: ClipboardCheck },
        { label: 'Stock Controls', to: '/stock-controls', accentHex: '#E7DDF2', icon: ClipboardCheck },
        {
          label: 'Discrepancies',
          to: '/stock-counts?filter=discrepancies',
          accentHex: '#E8796D',
          icon: AlertTriangle,
        },
        { label: 'Service Centre', to: '/service-centre', accentHex: '#E8796D', icon: Wrench },
      ],
    },
    {
      title: 'REPORTING & TEAM',
      items: [
        { label: 'Reports', to: '/reports', accentHex: '#E7DDF2', icon: BarChart3 },
        {
          label: 'Team',
          to: '/organisations?tab=EMPLOYEES',
          accentHex: '#DCEFE2',
          icon: Users,
        },
        { label: 'Profile', to: '/settings', accentHex: '#E6B84F', icon: User },
      ],
    },
  ],
  STAFF: [
    {
      title: 'DAILY WORKSPACE',
      items: [
        { label: 'My Dashboard', to: '/staff/dashboard', accentHex: '#DFEAF8', icon: LayoutDashboard },
        { label: 'My Tasks', to: '/staff/dashboard#tasks', accentHex: '#E99548', icon: CheckSquare },
        { label: 'View Inventory', to: '/inventory', accentHex: '#398F88', icon: Boxes },
        { label: 'Product Search', to: '/products', accentHex: '#DCEFE2', icon: Search },
      ],
    },
    {
      title: 'FLOOR EXECUTION',
      items: [
        { label: 'Receive Stock', to: '/receiving', accentHex: '#398F88', icon: PackageCheck },
        { label: 'Transfer Requests', to: '/transfers', accentHex: '#E99548', icon: ArrowLeftRight },
        { label: 'Stock Counts', to: '/stock-counts', accentHex: '#EEE9F8', icon: ClipboardCheck },
        { label: 'Stock Controls', to: '/stock-controls', accentHex: '#EEE9F8', icon: ClipboardCheck },
        { label: 'Damaged Products', to: '/service-centre', accentHex: '#E8796D', icon: Wrench },
      ],
    },
    {
      title: 'ACCOUNT',
      items: [
        { label: 'Activity History', to: '/activity-log', accentHex: '#DFEAF8', icon: Activity },
        { label: 'Profile', to: '/settings', accentHex: '#DCEFE2', icon: User },
      ],
    },
  ],
};

export const Sidebar: React.FC = () => {
  const {
    session,
    logout,
    sidebarCollapsed,
    setSidebarCollapsed,
    mobileMenuOpen,
    setMobileMenuOpen,
    activeLocationId,
    setActiveLocationId,
  } = useAppContext();

  const { data: allLocations = [] } = useLocations();
  const location = useLocation();

  const tier = getDashboardTier(session?.user.role);
  const theme = ROLE_SHELL_THEMES[tier];
  const navSections = ROLE_NAV_SECTIONS[tier];
  const permittedLocations = getPermittedLocations(session, allLocations);

  const initials =
    (session?.user.fullName || 'SR')
      .split(' ')
      .filter(Boolean)
      .map((p) => p[0])
      .join('')
      .slice(0, 2) || 'SR';

  const isNavItemActive = (to: string) => {
    const [targetPath, targetSearchOrHash] = to.split('?');
    if (to === '/staff/dashboard#tasks') {
      return location.pathname === '/staff/dashboard' && location.hash === '#tasks';
    }
    if (to === '/staff/dashboard') {
      return location.pathname === '/staff/dashboard' && location.hash !== '#tasks';
    }
    if (targetPath === '/organisations') {
      if (location.pathname !== '/organisations') return false;
      if (targetSearchOrHash) {
        return location.search.includes(targetSearchOrHash);
      }
      return !location.search.includes('tab=');
    }
    if (targetPath === '/stock-counts') {
      if (location.pathname !== '/stock-counts') return false;
      if (targetSearchOrHash) {
        return location.search.includes(targetSearchOrHash);
      }
      return !location.search.includes('filter=discrepancies');
    }
    return location.pathname === targetPath || location.pathname.startsWith(`${targetPath}/`);
  };

  const renderLinks = (collapsed: boolean) => (
    <div className="flex-1 overflow-y-auto px-3 py-4">
      <div className="space-y-5">
        {navSections.map((section) => (
          <div key={section.title}>
            {!collapsed && (
              <div
                className="mb-1.5 px-2.5 text-[10px] font-semibold tracking-[0.14em]"
                style={{ color: theme.sidebarMuted, opacity: 0.78 }}
              >
                {section.title}
              </div>
            )}
            <nav aria-label={section.title} className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                const active = isNavItemActive(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileMenuOpen(false)}
                    title={collapsed ? item.label : undefined}
                    className={`group flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium transition-all duration-150 whitespace-nowrap ${
                      collapsed ? 'justify-center' : ''
                    }`}
                    style={
                      active
                        ? {
                            backgroundColor: theme.sidebarActiveBg,
                            color: theme.sidebarText,
                            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.10)',
                          }
                        : {
                            color: theme.sidebarMuted,
                          }
                    }
                    onMouseEnter={(e) => {
                      if (!active) {
                        e.currentTarget.style.backgroundColor = theme.sidebarHoverBg;
                        e.currentTarget.style.color = theme.sidebarText;
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (!active) {
                        e.currentTarget.style.backgroundColor = 'transparent';
                        e.currentTarget.style.color = theme.sidebarMuted;
                      }
                    }}
                  >
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm transition-colors"
                      style={
                        active
                          ? { backgroundColor: `${item.accentHex}2B`, color: item.accentHex }
                          : { color: item.accentHex }
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                    </span>
                    {!collapsed && (
                      <>
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {active && (
                          <ChevronRight
                            className="h-3.5 w-3.5 shrink-0 opacity-85"
                            style={{ color: item.accentHex }}
                            aria-hidden="true"
                          />
                        )}
                      </>
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden shrink-0 flex-col border-r transition-[width] duration-200 lg:flex ${
          sidebarCollapsed ? 'w-[74px]' : 'w-[258px]'
        }`}
        style={{
          backgroundColor: theme.sidebarBg,
          borderColor: theme.sidebarBorder,
          color: theme.sidebarText,
        }}
      >
        <div
          className="flex h-16 items-center justify-between border-b px-4"
          style={{ borderColor: theme.sidebarBorder }}
        >
          {!sidebarCollapsed ? (
            <div className="flex min-w-0 items-center gap-2.5">
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md font-display text-xs font-extrabold tracking-wider text-[#FCFBF8]"
                style={{ backgroundColor: theme.brandBadgeBg }}
              >
                SR
              </div>
              <div className="min-w-0">
                <span className="font-display text-sm font-extrabold tracking-[0.14em] text-[#FCFBF8] whitespace-nowrap">
                  STOCKROOM
                </span>
                <span
                  className="block text-[11px] tracking-wide whitespace-nowrap"
                  style={{ color: theme.sidebarMuted }}
                >
                  Zenmark Digital
                </span>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              aria-label="Expand sidebar"
              className="mx-auto flex h-8 w-8 items-center justify-center rounded-md font-display text-xs font-extrabold tracking-wider text-[#FCFBF8] transition-opacity hover:opacity-90"
              style={{ backgroundColor: theme.brandBadgeBg }}
            >
              SR
            </button>
          )}
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              aria-label="Collapse sidebar"
              className="rounded-md p-1.5 transition-colors hover:bg-white/10"
              style={{ color: theme.sidebarMuted }}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
        </div>

        {renderLinks(sidebarCollapsed)}

        <div className="border-t p-3" style={{ borderColor: theme.sidebarBorder }}>
          {sidebarCollapsed ? (
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                aria-label="Expand sidebar"
                className="flex h-9 w-full items-center justify-center rounded-md transition-colors hover:bg-white/10"
                style={{ color: theme.sidebarMuted }}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => logout()}
                aria-label="Sign out"
                title="Sign Out"
                className="flex h-9 w-full items-center justify-center rounded-md text-[#E8796D] transition-colors hover:bg-[#E8796D]/15"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div
              className="flex items-center gap-2.5 rounded-md border px-2.5 py-2"
              style={{
                borderColor: theme.sidebarBorder,
                backgroundColor: 'rgba(255, 255, 255, 0.06)',
              }}
            >
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md font-mono text-xs font-bold text-[#FCFBF8]"
                style={{ backgroundColor: theme.brandBadgeBg }}
              >
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-[#FCFBF8]">
                  {session?.user.fullName || 'Operations User'}
                </p>
                <p className="truncate text-[11px]" style={{ color: theme.sidebarMuted }}>
                  {getRoleDisplayTitle(session?.user.role)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => logout()}
                aria-label="Sign out"
                title="Sign Out"
                className="rounded-md p-1.5 transition-colors hover:bg-[#E8796D]/20 hover:text-[#FCFBF8]"
                style={{ color: theme.sidebarMuted }}
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#14171F]/65 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside
            className="relative z-10 flex w-72 max-w-[85vw] flex-col shadow-2xl"
            style={{
              backgroundColor: theme.sidebarBg,
              color: theme.sidebarText,
            }}
          >
            <div
              className="flex h-16 items-center justify-between border-b px-4"
              style={{ borderColor: theme.sidebarBorder }}
            >
              <div className="flex items-center gap-2.5">
                <div
                  className="flex h-8 w-8 items-center justify-center rounded-md font-display text-xs font-extrabold tracking-wider text-[#FCFBF8]"
                  style={{ backgroundColor: theme.brandBadgeBg }}
                >
                  SR
                </div>
                <div>
                  <span className="font-display text-sm font-extrabold tracking-[0.14em] text-[#FCFBF8]">
                    STOCKROOM
                  </span>
                  <span className="block text-[11px]" style={{ color: theme.sidebarMuted }}>
                    Zenmark Digital
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-md p-2 hover:bg-white/10"
                style={{ color: theme.sidebarMuted }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderLinks(false)}
            <div className="space-y-3 border-t p-3" style={{ borderColor: theme.sidebarBorder }}>
              <div>
                <label
                  htmlFor="mobile-drawer-location"
                  className="mb-1.5 block text-[11px] font-semibold tracking-[0.08em] uppercase"
                  style={{ color: theme.sidebarMuted }}
                >
                  Location Scope
                </label>
                {permittedLocations.length <= 1 && tier !== 'ADMIN' ? (
                  <div
                    className="rounded-md border px-2.5 py-2 text-xs text-[#FCFBF8]"
                    style={{
                      borderColor: theme.sidebarBorder,
                      backgroundColor: 'rgba(255,255,255,0.06)',
                    }}
                  >
                    {permittedLocations[0]?.code} ·{' '}
                    {permittedLocations[0]?.name.replace(' (Sample)', '')}
                  </div>
                ) : (
                  <select
                    id="mobile-drawer-location"
                    value={activeLocationId}
                    onChange={(e) => setActiveLocationId(e.target.value)}
                    className="h-9 w-full rounded-md border px-2.5 text-xs text-[#FCFBF8] focus:outline-none"
                    style={{
                      borderColor: theme.sidebarBorder,
                      backgroundColor: theme.sidebarHoverBg,
                    }}
                  >
                    <option value="ALL">
                      {tier === 'ADMIN'
                        ? `All Locations (${permittedLocations.length})`
                        : `All Assigned (${permittedLocations.length})`}
                    </option>
                    {permittedLocations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.code} · {loc.name.replace(' (Sample)', '')}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div
                className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-2"
                style={{
                  borderColor: theme.sidebarBorder,
                  backgroundColor: 'rgba(255, 255, 255, 0.06)',
                }}
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[#FCFBF8]">
                    {session?.user.fullName || 'Operations User'}
                  </p>
                  <p className="truncate text-[11px]" style={{ color: theme.sidebarMuted }}>
                    {getRoleDisplayTitle(session?.user.role)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    logout();
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-[#E8796D]/20 px-2.5 py-1.5 text-xs font-semibold text-[#FCFBF8] hover:bg-[#E8796D]"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}
    </>
  );
};
