import React, { useMemo, useRef, useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  Building2,
  ChevronDown,
  LogOut,
  MapPin,
  Menu,
  Search,
  Settings,
  User,
  X,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import {
  useCompanies,
  useLocations,
  useNotifications,
  useProducts,
  useReceivingRecords,
  useSerializedDevices,
  useServiceRecords,
  useStockCounts,
  useStockMovements,
  useTransfers,
} from '../../hooks/useInventoryData';
import { inventoryService } from '../../services/inventoryService';
import { useQueryClient } from '@tanstack/react-query';
import { formatDateTime } from '../../utils/formatters';
import { getModuleIdentity } from '../../theme/moduleTheme';
import {
  canAccessRoute,
  getDashboardTier,
  getPermittedLocations,
  getRoleDisplayTitle,
  getRoleHomeRoute,
  ROLE_SHELL_THEMES,
} from '../../auth/rbac';

export const Header: React.FC = () => {
  const {
    session,
    activeCompanyId,
    setActiveCompanyId,
    activeLocationId,
    setActiveLocationId,
    setMobileMenuOpen,
    socketStatus,
    logout,
    pushToast,
  } = useAppContext();

  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: companies = [] } = useCompanies();
  const { data: allLocations = [] } = useLocations();
  const { data: products = [] } = useProducts();
  const { data: devices = [] } = useSerializedDevices();
  const { data: transfers = [] } = useTransfers();
  const { data: movements = [] } = useStockMovements();
  const { data: receivingRecords = [] } = useReceivingRecords();
  const { data: stockCounts = [] } = useStockCounts();
  const { data: serviceRecords = [] } = useServiceRecords();
  const { data: notifications = [] } = useNotifications();

  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const searchRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const tier = getDashboardTier(session?.user.role);
  const theme = ROLE_SHELL_THEMES[tier];
  const roleHome = getRoleHomeRoute(session?.user.role);
  const permittedLocations = useMemo(
    () => getPermittedLocations(session, allLocations),
    [session, allLocations],
  );
  const permittedLocationIdSet = useMemo(
    () => new Set(permittedLocations.map((l) => l.id)),
    [permittedLocations],
  );

  const visibleNotifications = useMemo(
    () =>
      notifications.filter((n) => {
        const cleanPath = n.route.split('?')[0];
        return canAccessRoute(session?.user.role, cleanPath);
      }),
    [notifications, session?.user.role],
  );
  const unreadCount = visibleNotifications.filter((n) => !n.read).length;
  const moduleTheme = getModuleIdentity(location.pathname, location.search);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2) return [];
    const items: Array<{ label: string; meta: string; route: string }> = [];
    const seen = new Set<string>();

    const pushResult = (item: { label: string; meta: string; route: string }) => {
      const pathOnly = item.route.split('?')[0];
      if (!canAccessRoute(session?.user.role, pathOnly)) return;
      const key = `${item.route}::${item.label}`;
      if (!seen.has(key)) {
        seen.add(key);
        items.push(item);
      }
    };

    products.forEach((p) => {
      if (
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.variants.some((v) => v.sku.toLowerCase().includes(q))
      ) {
        pushResult({
          label: p.name,
          meta: `${p.category} · ${p.variants[0]?.sku ?? ''}`,
          route: '/products',
        });
      }
    });

    devices.forEach((d) => {
      if (
        (tier === 'ADMIN' || permittedLocationIdSet.has(d.locationId)) &&
        (d.identifier.toLowerCase().includes(q) || d.sku.toLowerCase().includes(q))
      ) {
        pushResult({
          label: d.identifier,
          meta: `${d.identifierType} · ${d.status.replace(/_/g, ' ')}`,
          route: '/products',
        });
      }
    });

    transfers.forEach((t) => {
      if (
        (tier === 'ADMIN' ||
          permittedLocationIdSet.has(t.sourceLocationId) ||
          permittedLocationIdSet.has(t.destinationLocationId)) &&
        t.transferRef.toLowerCase().includes(q)
      ) {
        pushResult({
          label: t.transferRef,
          meta: `Transfer · ${t.status.replace(/_/g, ' ')}`,
          route: '/transfers',
        });
      }
    });

    movements.forEach((m) => {
      if (
        (tier === 'ADMIN' || permittedLocationIdSet.has(m.locationId)) &&
        (m.movementRef.toLowerCase().includes(q) ||
          m.referenceId.toLowerCase().includes(q) ||
          m.sku.toLowerCase().includes(q))
      ) {
        pushResult({
          label: m.movementRef,
          meta: `Ledger ${m.movementType.replace(/_/g, ' ')} · ${m.referenceId}`,
          route: '/inventory?tab=ledger',
        });
      }
    });

    receivingRecords.forEach((r) => {
      if (
        (tier === 'ADMIN' || permittedLocationIdSet.has(r.warehouseId)) &&
        (r.grnReference.toLowerCase().includes(q) || r.poNumber.toLowerCase().includes(q))
      ) {
        pushResult({
          label: r.grnReference,
          meta: `Receiving · ${r.poNumber}`,
          route: '/receiving',
        });
      }
    });

    stockCounts.forEach((c) => {
      if (
        (tier === 'ADMIN' || permittedLocationIdSet.has(c.locationId)) &&
        c.countRef.toLowerCase().includes(q)
      ) {
        pushResult({
          label: c.countRef,
          meta: `Stock Count · ${c.status.replace(/_/g, ' ')}`,
          route: '/stock-counts',
        });
      }
    });

    serviceRecords.forEach((s) => {
      if (
        (tier === 'ADMIN' || permittedLocationIdSet.has(s.originLocationId)) &&
        (s.ticketRef.toLowerCase().includes(q) || s.identifier.toLowerCase().includes(q))
      ) {
        pushResult({
          label: s.ticketRef,
          meta: `Service · ${s.status.replace(/_/g, ' ')}`,
          route: '/service-centre',
        });
      }
    });

    permittedLocations.forEach((l) => {
      if (l.name.toLowerCase().includes(q) || l.code.toLowerCase().includes(q)) {
        pushResult({
          label: l.name,
          meta: `${l.code} · ${l.city}`,
          route: '/organisations?tab=LOCATIONS',
        });
      }
    });

    return items.slice(0, 8);
  }, [
    searchQuery,
    session?.user.role,
    tier,
    permittedLocationIdSet,
    permittedLocations,
    products,
    devices,
    transfers,
    movements,
    receivingRecords,
    stockCounts,
    serviceRecords,
  ]);

  const handleMarkNotificationRead = async (id: string) => {
    try {
      await inventoryService.markNotificationRead(id);
      await queryClient.invalidateQueries({ queryKey: ['notifications'] });
    } catch {
      // Non-blocking UI read update
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await inventoryService.markAllNotificationsRead();
      await queryClient.invalidateQueries({ queryKey: ['notifications'] });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Unable to update alerts',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  };

  const activeCompanyName =
    companies.find((c) => c.id === activeCompanyId)?.name || 'Zenmark Digital';

  return (
    <header
      className="sticky top-0 z-30 shrink-0 border-b backdrop-blur-sm transition-colors duration-200"
      style={{
        backgroundColor: theme.headerBg,
        borderColor: theme.headerBorder,
      }}
    >
      <div className="flex h-16 items-center justify-between gap-3 px-4 lg:px-6">
        {/* Left: Mobile Drawer Trigger + Breadcrumb */}
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation drawer"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[#DDDCD2] bg-[#FCFBF8] text-[#20232C] hover:bg-[#F5F2EA] lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>

          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-xs sm:text-[13px]">
            <Link
              to={roleHome}
              className="font-medium text-[#4A524D] hover:text-[#20232C] whitespace-nowrap"
            >
              StockRoom
            </Link>
            <span className="text-[#8E948E]" aria-hidden="true">
              /
            </span>
            <span
              className="truncate font-semibold"
              style={{ color: moduleTheme.primaryHex }}
            >
              {moduleTheme.label}
            </span>
          </nav>
        </div>

        {/* Center/Right Controls */}
        <div className="flex items-center gap-2 sm:gap-2.5">
          {/* Mobile Search Toggle */}
          <button
            type="button"
            onClick={() => setMobileSearchOpen((prev) => !prev)}
            aria-label={mobileSearchOpen ? 'Close search bar' : 'Open search bar'}
            aria-expanded={mobileSearchOpen}
            className="flex h-9 w-9 items-center justify-center rounded-md border border-[#DDDCD2] bg-[#FCFBF8] text-[#20232C] transition-colors hover:bg-[#F5F2EA] md:hidden"
          >
            {mobileSearchOpen ? <X className="h-4 w-4" /> : <Search className="h-4 w-4" />}
          </button>

          {/* Desktop Global Search */}
          <div ref={searchRef} className="relative hidden md:block">
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#5B635E]" />
              <input
                type="search"
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                placeholder="Search SKU, IMEI, TXN, transfer..."
                aria-label="Global inventory search"
                className="h-9 w-52 rounded-md border border-[#D4CFC2] bg-[#FCFBF8] pr-3 pl-8 text-xs text-[#20232C] placeholder:text-[#69716B] transition-colors focus:border-[#49324F] focus:outline-none lg:w-64"
              />
            </div>

            {searchOpen && searchQuery.trim().length >= 2 && (
              <div className="animate-sr-enter absolute right-0 mt-1.5 w-80 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] shadow-xl">
                <div className="border-b border-[#DDDCD2] bg-[#F5F2EA] px-3.5 py-2 text-xs font-semibold text-[#5B635E]">
                  Quick Jump Results
                </div>
                {searchResults.length === 0 ? (
                  <div className="px-3.5 py-4 text-xs text-[#5B635E]">
                    No permitted SKUs, IMEIs, or references match &ldquo;{searchQuery}&rdquo;.
                  </div>
                ) : (
                  <ul className="max-h-72 divide-y divide-[#DDDCD2] overflow-y-auto">
                    {searchResults.map((item, idx) => (
                      <li key={`${item.label}-${idx}`}>
                        <button
                          type="button"
                          onClick={() => {
                            navigate(item.route);
                            setSearchOpen(false);
                            setSearchQuery('');
                          }}
                          className="flex w-full flex-col px-3.5 py-2.5 text-left hover:bg-[#F5F2EA]"
                        >
                          <span className="font-mono text-xs font-medium text-[#20232C]">
                            {item.label}
                          </span>
                          <span className="mt-0.5 text-xs text-[#5B635E]">{item.meta}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Company Display / Selector (Editable only for Admin) */}
          <div className="hidden items-center gap-1.5 rounded-md border border-[#D4CFC2] bg-[#FCFBF8] px-2.5 py-1.5 xl:flex">
            <Building2
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: theme.primaryAccent }}
              aria-hidden="true"
            />
            {tier === 'ADMIN' ? (
              <select
                aria-label="Active company"
                value={activeCompanyId}
                onChange={(e) => {
                  setActiveCompanyId(e.target.value);
                  setActiveLocationId('ALL');
                }}
                className="bg-transparent text-xs font-medium text-[#20232C] focus:outline-none"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-xs font-medium text-[#20232C] whitespace-nowrap">
                {activeCompanyName}
              </span>
            )}
          </div>

          {/* Role-Scoped Location Selector */}
          <div className="hidden items-center gap-1.5 rounded-md border border-[#D4CFC2] bg-[#FCFBF8] px-2.5 py-1.5 sm:flex">
            <MapPin
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: theme.secondaryAccent }}
              aria-hidden="true"
            />
            {permittedLocations.length <= 1 && tier !== 'ADMIN' ? (
              <span className="max-w-[190px] truncate text-xs font-medium text-[#20232C]">
                {permittedLocations[0]
                  ? `${permittedLocations[0].code} · ${permittedLocations[0].name.replace(' (Sample)', '')}`
                  : 'Assigned Location'}
              </span>
            ) : (
              <select
                aria-label="Active location scope"
                value={activeLocationId}
                onChange={(e) => setActiveLocationId(e.target.value)}
                className="max-w-[190px] truncate bg-transparent text-xs font-medium text-[#20232C] focus:outline-none"
              >
                <option value="ALL">
                  {tier === 'ADMIN'
                    ? `All Locations (${permittedLocations.length})`
                    : `Assigned Locations (${permittedLocations.length})`}
                </option>
                {permittedLocations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.code} · {loc.name.replace(' (Sample)', '')}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Notification Centre */}
          <div ref={notifRef} className="relative">
            <button
              type="button"
              onClick={() => setNotifOpen((prev) => !prev)}
              aria-label="Notification centre"
              className="relative flex h-9 w-9 items-center justify-center rounded-md border border-[#D4CFC2] bg-[#FCFBF8] text-[#20232C] transition-colors hover:bg-[#F5F2EA]"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-md bg-[#E8796D] px-1 font-mono text-[10px] font-semibold text-[#FCFBF8]">
                  {unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 mt-1.5 w-80 max-w-[calc(100vw-2rem)] rounded-md border border-[#DDDCD2] bg-[#FCFBF8] shadow-xl">
                <div className="flex items-center justify-between border-b border-[#DDDCD2] bg-[#F5F2EA] px-3.5 py-2.5">
                  <span className="text-xs font-semibold text-[#20232C]">
                    Operational Alerts
                  </span>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={handleMarkAllRead}
                      className="text-xs font-medium hover:underline"
                      style={{ color: theme.primaryAccent }}
                    >
                      Mark all read
                    </button>
                  )}
                </div>
                <div className="max-h-80 divide-y divide-[#DDDCD2] overflow-y-auto">
                  {visibleNotifications.length === 0 ? (
                    <div className="px-4 py-5 text-center text-xs text-[#5B635E]">
                      No alerts for your assigned workspace modules.
                    </div>
                  ) : (
                    visibleNotifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          if (!n.read) {
                            void handleMarkNotificationRead(n.id);
                          }
                          navigate(n.route);
                          setNotifOpen(false);
                        }}
                        className={`flex w-full flex-col gap-1 px-3.5 py-3 text-left transition-colors hover:bg-[#F5F2EA] ${
                          !n.read ? 'bg-[#F5F2EA]/70' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#20232C]">{n.title}</span>
                          {!n.read && (
                            <span className="text-xs font-semibold text-[#D96B32]">New</span>
                          )}
                        </div>
                        <p className="text-xs leading-relaxed text-[#5B635E]">
                          {n.description}
                        </p>
                        <span className="font-mono text-[11px] text-[#69716B]">
                          {formatDateTime(n.timestamp)}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* User Profile & Account Menu */}
          <div ref={profileRef} className="relative">
            <button
              type="button"
              onClick={() => setProfileOpen((prev) => !prev)}
              className="flex h-9 items-center gap-2 rounded-md border border-[#D4CFC2] bg-[#FCFBF8] px-2.5 text-left transition-colors hover:bg-[#F5F2EA]"
            >
              <div
                className="flex h-6 w-6 items-center justify-center rounded-md text-xs font-semibold text-[#FCFBF8]"
                style={{ backgroundColor: theme.primaryAccent }}
              >
                {(session?.user.fullName || 'SR')
                  .split(' ')
                  .filter(Boolean)
                  .map((p) => p[0])
                  .join('')
                  .slice(0, 2) || 'SR'}
              </div>
              <div className="hidden text-left sm:block">
                <p className="max-w-[120px] truncate text-xs font-semibold leading-none text-[#20232C]">
                  {session?.user.fullName || 'Operations User'}
                </p>
                <p className="mt-1 text-[11px] leading-none text-[#5B635E]">
                  {getRoleDisplayTitle(session?.user.role)}
                </p>
              </div>
              <ChevronDown className="h-3.5 w-3.5 text-[#69716B]" />
            </button>

            {profileOpen && (
              <div className="absolute right-0 mt-1.5 w-64 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] shadow-xl">
                <div className="border-b border-[#DDDCD2] px-4 py-3">
                  <p className="text-xs font-semibold text-[#20232C]">
                    {session?.user.fullName || 'Operations User'}
                  </p>
                  <p className="mt-0.5 truncate font-mono text-xs text-[#5B635E]">
                    {session?.user.email || ''}
                  </p>
                  <p className="mt-1 text-[11px] font-medium" style={{ color: theme.primaryAccent }}>
                    {getRoleDisplayTitle(session?.user.role)} · Realtime:{' '}
                    {socketStatus.replace(/_/g, ' ')}
                  </p>
                </div>
                <div className="p-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      navigate('/settings');
                      setProfileOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium text-[#20232C] hover:bg-[#F5F2EA]"
                  >
                    <User className="h-3.5 w-3.5" style={{ color: theme.primaryAccent }} />
                    <span>User Profile &amp; Session</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      navigate('/settings');
                      setProfileOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium text-[#20232C] hover:bg-[#F5F2EA]"
                  >
                    <Settings className="h-3.5 w-3.5" style={{ color: theme.secondaryAccent }} />
                    <span>Preferences</span>
                  </button>
                  <div className="my-1 border-t border-[#DDDCD2]" />
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      logout();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium text-[#AD2F31] hover:bg-[#E8796D]/15"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Search & Location Bar */}
      {mobileSearchOpen && (
        <div className="space-y-2.5 border-t border-[#DDDCD2] bg-[#F5F2EA] px-4 py-3 md:hidden">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[#69716B]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search SKU, IMEI, TXN, transfer..."
              aria-label="Mobile inventory search"
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#FCFBF8] pr-3 pl-8 text-xs text-[#20232C] placeholder:text-[#69716B] focus:border-[#49324F] focus:outline-none"
            />
          </div>
          {searchQuery.trim().length >= 2 && (
            <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8]">
              {searchResults.length === 0 ? (
                <div className="px-3 py-3 text-xs text-[#5B635E]">
                  No permitted SKUs, IMEIs, or references match &ldquo;{searchQuery}&rdquo;.
                </div>
              ) : (
                <ul className="max-h-52 divide-y divide-[#DDDCD2] overflow-y-auto">
                  {searchResults.map((item, idx) => (
                    <li key={`mob-${item.label}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => {
                          navigate(item.route);
                          setMobileSearchOpen(false);
                          setSearchQuery('');
                        }}
                        className="flex w-full flex-col px-3 py-2 text-left hover:bg-[#F5F2EA]"
                      >
                        <span className="font-mono text-xs font-medium text-[#20232C]">
                          {item.label}
                        </span>
                        <span className="mt-0.5 text-xs text-[#5B635E]">{item.meta}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="flex items-center gap-2 sm:hidden">
            <MapPin
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: theme.secondaryAccent }}
              aria-hidden="true"
            />
            {permittedLocations.length <= 1 && tier !== 'ADMIN' ? (
              <span className="text-xs font-medium text-[#20232C]">
                {permittedLocations[0]
                  ? `${permittedLocations[0].code} · ${permittedLocations[0].name.replace(' (Sample)', '')}`
                  : 'Assigned Location'}
              </span>
            ) : (
              <select
                aria-label="Mobile location scope"
                value={activeLocationId}
                onChange={(e) => setActiveLocationId(e.target.value)}
                className="h-9 flex-1 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-2.5 text-xs font-medium text-[#20232C] focus:outline-none"
              >
                <option value="ALL">
                  {tier === 'ADMIN'
                    ? `All Locations (${permittedLocations.length})`
                    : `Assigned Locations (${permittedLocations.length})`}
                </option>
                {permittedLocations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.code} · {loc.name.replace(' (Sample)', '')}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      )}
    </header>
  );
};
