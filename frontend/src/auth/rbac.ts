import type { AuthSession, EmployeeRole, Location } from '../types/inventory';

export type DashboardTier = 'ADMIN' | 'MANAGER' | 'STAFF';

export interface RoleShellTheme {
  tier: DashboardTier;
  label: string;
  sidebarBg: string;
  sidebarBorder: string;
  sidebarActiveBg: string;
  sidebarHoverBg: string;
  sidebarText: string;
  sidebarMuted: string;
  brandBadgeBg: string;
  canvasBg: string;
  headerBg: string;
  headerBorder: string;
  primaryAccent: string;
  secondaryAccent: string;
  cardBorder: string;
}

export const ROLE_SHELL_THEMES: Record<DashboardTier, RoleShellTheme> = {
  ADMIN: {
    tier: 'ADMIN',
    label: 'Administrator',
    sidebarBg: '#49324F',
    sidebarBorder: '#5E4166',
    sidebarActiveBg: '#63446B',
    sidebarHoverBg: '#563B5D',
    sidebarText: '#FCFBF8',
    sidebarMuted: '#DACAE0',
    brandBadgeBg: '#398F88',
    canvasBg: '#F7F0E6',
    headerBg: '#F1DEB9',
    headerBorder: '#DFC798',
    primaryAccent: '#49324F',
    secondaryAccent: '#398F88',
    cardBorder: '#E2D8C7',
  },
  MANAGER: {
    tier: 'MANAGER',
    label: 'Store / Warehouse Manager',
    sidebarBg: '#234D3A',
    sidebarBorder: '#2F654D',
    sidebarActiveBg: '#27845F',
    sidebarHoverBg: '#2B5B45',
    sidebarText: '#FCFBF8',
    sidebarMuted: '#C5DDD0',
    brandBadgeBg: '#27845F',
    canvasBg: '#F3F1EB',
    headerBg: '#FAF9F5',
    headerBorder: '#D5D2C8',
    primaryAccent: '#234D3A',
    secondaryAccent: '#27845F',
    cardBorder: '#D9D6CC',
  },
  STAFF: {
    tier: 'STAFF',
    label: 'Inventory Staff',
    sidebarBg: '#18233D',
    sidebarBorder: '#26365C',
    sidebarActiveBg: '#5147A8',
    sidebarHoverBg: '#213052',
    sidebarText: '#FCFBF8',
    sidebarMuted: '#B9C4DC',
    brandBadgeBg: '#5147A8',
    canvasBg: '#F4F4FA',
    headerBg: '#FBFCFF',
    headerBorder: '#D8DFEE',
    primaryAccent: '#5147A8',
    secondaryAccent: '#398F88',
    cardBorder: '#DADDF0',
  },
};

export function getDashboardTier(role?: EmployeeRole | null): DashboardTier {
  if (role === 'ADMIN' || role === 'OPERATIONS_ADMIN') return 'ADMIN';
  if (role === 'WAREHOUSE_MANAGER' || role === 'STORE_MANAGER') return 'MANAGER';
  return 'STAFF';
}

export function getRoleHomeRoute(role?: EmployeeRole | null): string {
  const tier = getDashboardTier(role);
  if (tier === 'ADMIN') return '/admin/dashboard';
  if (tier === 'MANAGER') return '/manager/dashboard';
  return '/staff/dashboard';
}

export function getRoleDisplayTitle(role?: EmployeeRole | null): string {
  switch (role) {
    case 'ADMIN':
    case 'OPERATIONS_ADMIN':
      return 'Administrator';
    case 'WAREHOUSE_MANAGER':
      return 'Warehouse Manager';
    case 'STORE_MANAGER':
      return 'Store Manager';
    case 'PICKER':
      return 'Order Picker';
    case 'STORE_STAFF':
      return 'Store Staff';
    case 'READ_ONLY':
      return 'Read-Only Auditor';
    case 'INVENTORY_ANALYST':
      return 'Inventory Staff';
    case 'SERVICE_COORDINATOR':
      return 'Inventory Staff · Service';
    default:
      return 'Inventory Staff';
  }
}

const TIER_ALLOWED_PREFIXES: Record<DashboardTier, string[]> = {
  ADMIN: [
    '/admin/dashboard',
    '/organisations',
    '/products',
    '/inventory',
    '/receiving',
    '/transfers',
    '/stock-counts',
    '/stock-controls',
    '/imports',
    '/service-centre',
    '/reports',
    '/activity-log',
    '/settings',
    '/help',
  ],
  MANAGER: [
    '/manager/dashboard',
    '/organisations',
    '/inventory',
    '/products',
    '/receiving',
    '/transfers',
    '/stock-counts',
    '/stock-controls',
    '/service-centre',
    '/reports',
    '/settings',
    '/help',
  ],
  STAFF: [
    '/staff/dashboard',
    '/inventory',
    '/products',
    '/receiving',
    '/transfers',
    '/stock-counts',
    '/stock-controls',
    '/service-centre',
    '/activity-log',
    '/settings',
    '/help',
  ],
};

export function canAccessRoute(role: EmployeeRole | undefined, pathname: string): boolean {
  const tier = getDashboardTier(role);
  const allowed = TIER_ALLOWED_PREFIXES[tier];
  return allowed.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function getPermittedLocations(
  session: AuthSession | null,
  allLocations: Location[],
): Location[] {
  if (!session) return [];
  const companyLocations = allLocations.filter(
    (loc) => loc.companyId === session.user.companyId,
  );
  const tier = getDashboardTier(session.user.role);
  if (tier === 'ADMIN') return companyLocations;

  const assignedSet = new Set(
    session.user.assignedLocationIds?.length
      ? session.user.assignedLocationIds
      : [session.user.primaryLocationId],
  );
  const scoped = companyLocations.filter((loc) => assignedSet.has(loc.id));
  if (scoped.length > 0) return scoped;

  return companyLocations.filter((loc) => loc.id === session.user.primaryLocationId);
}

export function resolveSafeLocationId(
  session: AuthSession | null,
  requestedLocationId: string,
  allLocations: Location[],
): string {
  if (!session) return 'ALL';
  const tier = getDashboardTier(session.user.role);
  if (tier === 'ADMIN') {
    if (requestedLocationId === 'ALL') return 'ALL';
    const valid = allLocations.some(
      (l) => l.companyId === session.user.companyId && l.id === requestedLocationId,
    );
    return valid ? requestedLocationId : 'ALL';
  }

  const permitted = getPermittedLocations(session, allLocations);
  if (requestedLocationId === 'ALL' && permitted.length > 1) {
    return 'ALL';
  }
  if (permitted.some((l) => l.id === requestedLocationId)) {
    return requestedLocationId;
  }
  return permitted[0]?.id || session.user.primaryLocationId;
}
