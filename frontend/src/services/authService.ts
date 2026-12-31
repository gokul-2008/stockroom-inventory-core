import { apiClient, IS_MOCK_ADAPTER_ACTIVE } from './apiClient';
import { INITIAL_EMPLOYEES, INITIAL_LOCATIONS } from '../data/sampleData';
import type { AuthSession, Employee, EmployeeRole } from '../types/inventory';

const SESSION_STORAGE_KEY = 'stockroom_session_v1';

export interface LoginCredentials {
  email: string;
  password: string;
  rememberSession: boolean;
}

const VALID_ROLES: EmployeeRole[] = [
  'OPERATIONS_ADMIN',
  'WAREHOUSE_MANAGER',
  'STORE_MANAGER',
  'INVENTORY_ANALYST',
  'SERVICE_COORDINATOR',
  // Roles returned by the live backend (/api/auth/login and /api/auth/me).
  'ADMIN',
  'PICKER',
  'STORE_STAFF',
  'READ_ONLY',
];

function resolveDevDirectoryUser(emailInput: string): Employee {
  const normalized = emailInput.trim().toLowerCase();

  // 1. Authoritative lookup against registered directory accounts
  const directoryMatch = INITIAL_EMPLOYEES.find(
    (emp) => emp.email.toLowerCase() === normalized && emp.status === 'ACTIVE',
  );
  if (directoryMatch) {
    return directoryMatch;
  }

  // 2. Clearly scoped Development-Only fallback aliases (lowest-privilege default if unrecognized)
  const localPart = normalized.split('@')[0] || '';
  const derivedName =
    localPart
      .replace(/[._-]+/g, ' ')
      .replace(/\b\w/g, (ch) => ch.toUpperCase()) || 'Operations User';

  if (localPart === 'admin' || localPart.startsWith('admin.')) {
    return {
      id: 'emp-002',
      companyId: 'comp-zenmark',
      employeeCode: 'ZMD-E008',
      fullName: derivedName === 'Admin' ? 'Vikramaditya Rao' : derivedName,
      email: normalized,
      role: 'OPERATIONS_ADMIN',
      assignedLocationIds: INITIAL_LOCATIONS.map((l) => l.id),
      primaryLocationId: 'loc-cwh-01',
      status: 'ACTIVE',
    };
  }

  if (localPart === 'warehouse' || localPart.includes('warehouse')) {
    return {
      id: 'emp-001',
      companyId: 'comp-zenmark',
      employeeCode: 'ZMD-E001',
      fullName: derivedName === 'Warehouse' ? 'Rajeshwari Nair' : derivedName,
      email: normalized,
      role: 'WAREHOUSE_MANAGER',
      assignedLocationIds: ['loc-cwh-01'],
      primaryLocationId: 'loc-cwh-01',
      status: 'ACTIVE',
    };
  }

  if (localPart === 'manager' || localPart.startsWith('manager.')) {
    return {
      id: 'emp-003',
      companyId: 'comp-zenmark',
      employeeCode: 'ZMD-E014',
      fullName: derivedName === 'Manager' ? 'Arvind Tiwari' : derivedName,
      email: normalized,
      role: 'STORE_MANAGER',
      assignedLocationIds: ['loc-lko-01', 'loc-lko-02'],
      primaryLocationId: 'loc-lko-01',
      status: 'ACTIVE',
    };
  }

  if (localPart.includes('service')) {
    return {
      id: 'emp-006',
      companyId: 'comp-zenmark',
      employeeCode: 'ZMD-E063',
      fullName: derivedName,
      email: normalized,
      role: 'SERVICE_COORDINATOR',
      assignedLocationIds: ['loc-cwh-01', 'loc-lko-01'],
      primaryLocationId: 'loc-cwh-01',
      status: 'ACTIVE',
    };
  }

  // Default to least-privilege Inventory Staff scoped to a single branch
  return {
    id: 'emp-005',
    companyId: 'comp-zenmark',
    employeeCode: 'ZMD-E041',
    fullName: derivedName === 'Staff' ? 'Meera Kulkarni' : derivedName,
    email: normalized,
    role: 'INVENTORY_ANALYST',
    assignedLocationIds: ['loc-lko-02'],
    primaryLocationId: 'loc-lko-02',
    status: 'ACTIVE',
  };
}

function normalizeSession(raw: AuthSession): AuthSession {
  const assigned =
    Array.isArray(raw.user.assignedLocationIds) && raw.user.assignedLocationIds.length > 0
      ? raw.user.assignedLocationIds
      : raw.user.role === 'OPERATIONS_ADMIN'
        ? INITIAL_LOCATIONS.map((l) => l.id)
        : [raw.user.primaryLocationId || 'loc-lko-01'];

  return {
    ...raw,
    user: {
      ...raw.user,
      assignedLocationIds: assigned,
      primaryLocationId: raw.user.primaryLocationId || assigned[0] || 'loc-cwh-01',
    },
  };
}

function mapBackendRoleToFrontend(backendRole?: string): EmployeeRole {
  switch (backendRole) {
    case 'ADMIN':
      return 'OPERATIONS_ADMIN';
    case 'WAREHOUSE_MANAGER':
      return 'WAREHOUSE_MANAGER';
    case 'STORE_STAFF':
      return 'STORE_STAFF';
    case 'PICKER':
      return 'PICKER';
    case 'READ_ONLY':
      return 'READ_ONLY';
    default:
      return 'INVENTORY_ANALYST';
  }
}

export const authService = {
  getStoredSession(): AuthSession | null {
    try {
      const persistent = localStorage.getItem(SESSION_STORAGE_KEY);
      const ephemeral = sessionStorage.getItem(SESSION_STORAGE_KEY);
      const raw = persistent || ephemeral;
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<AuthSession> | null;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !parsed.user ||
        typeof parsed.user.email !== 'string' ||
        typeof parsed.user.fullName !== 'string' ||
        typeof parsed.user.role !== 'string' ||
        !VALID_ROLES.includes(parsed.user.role as EmployeeRole) ||
        typeof parsed.user.companyId !== 'string' ||
        typeof parsed.token !== 'string' ||
        typeof parsed.expiresAt !== 'string'
      ) {
        this.clearSession();
        return null;
      }
      const expiresMs = new Date(parsed.expiresAt).getTime();
      if (Number.isNaN(expiresMs) || expiresMs < Date.now()) {
        this.clearSession();
        return null;
      }

      const normalized = normalizeSession(parsed as AuthSession);

      // In Development Adapter mode, reconcile role & locations against authoritative directory record
      if (IS_MOCK_ADAPTER_ACTIVE && normalized.isDevelopmentAdapter) {
        const matched = resolveDevDirectoryUser(normalized.user.email);
        if (matched.role !== normalized.user.role) {
          normalized.user.role = matched.role;
          normalized.user.assignedLocationIds = matched.assignedLocationIds;
          normalized.user.primaryLocationId = matched.primaryLocationId;
        }
      }

      return normalized;
    } catch {
      this.clearSession();
      return null;
    }
  },

  persistSession(session: AuthSession): void {
    const serialized = JSON.stringify(normalizeSession(session));
    if (session.rememberSession) {
      localStorage.setItem(SESSION_STORAGE_KEY, serialized);
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      sessionStorage.setItem(SESSION_STORAGE_KEY, serialized);
      localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  },

  clearSession(): void {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  },

  async verifyBackendSession(): Promise<AuthSession | null> {
    if (IS_MOCK_ADAPTER_ACTIVE) {
      return this.getStoredSession();
    }
    try {
      const response = await apiClient.get<any>('/auth/me');
      const res = response.data;
      const existing = this.getStoredSession();
      if (!existing) return null;
      const mappedUser: AuthSession['user'] = {
        ...existing.user,
        id: res.id || existing.user.id,
        fullName: res.fullName || res.name || existing.user.fullName,
        email: res.email || existing.user.email,
        role: mapBackendRoleToFrontend(res.role || existing.user.role),
        companyId: res.companyId || res.tenantId || existing.user.companyId,
        primaryLocationId: res.primaryLocationId || existing.user.primaryLocationId,
        assignedLocationIds: res.assignedLocationIds || existing.user.assignedLocationIds,
      };
      const updated = normalizeSession({
        ...existing,
        user: mappedUser,
      });
      this.persistSession(updated);
      return updated;
    } catch {
      this.clearSession();
      return null;
    }
  },

  async login(credentials: LoginCredentials): Promise<AuthSession> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      // Never send role selection from client; backend returns authoritative assigned role & scope.
      const response = await apiClient.post<any>('/auth/login', {
        email: credentials.email.trim(),
        password: credentials.password,
      });
      const backendRes = response.data;
      const mappedUser: AuthSession['user'] = {
        id: backendRes.user?.id || 'emp-backend-user',
        fullName: backendRes.user?.fullName || backendRes.user?.name || 'StockRoom Operator',
        email: backendRes.user?.email || credentials.email.trim(),
        role: mapBackendRoleToFrontend(backendRes.user?.role),
        companyId: backendRes.user?.companyId || backendRes.user?.tenantId || 'comp-zenmark',
        primaryLocationId: backendRes.user?.primaryLocationId || 'loc-cwh-01',
        assignedLocationIds: backendRes.user?.assignedLocationIds || ['loc-cwh-01'],
      };
      const sessionPayload: AuthSession = {
        token: backendRes.token,
        user: mappedUser,
        isDevelopmentAdapter: false,
        rememberSession: credentials.rememberSession,
        expiresAt: backendRes.expiresAt || new Date(Date.now() + (credentials.rememberSession ? 7 : 1) * 24 * 60 * 60 * 1000).toISOString(),
      };
      const normalized = normalizeSession(sessionPayload);
      this.persistSession(normalized);
      return normalized;
    }

    // Clearly identified Development-Only Authentication Adapter.
    // Does not accept client-selected privilege overrides.
    await new Promise((resolve) => setTimeout(resolve, 350));

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailPattern.test(credentials.email.trim()) || credentials.password.trim().length < 6) {
      throw new Error('Enter a valid corporate email and a password of at least 6 characters.');
    }

    const employee = resolveDevDirectoryUser(credentials.email);

    const session: AuthSession = {
      user: {
        id: employee.id,
        fullName: employee.fullName,
        email: employee.email,
        role: employee.role,
        companyId: employee.companyId,
        primaryLocationId: employee.primaryLocationId,
        assignedLocationIds: employee.assignedLocationIds,
      },
      token: `dev-adapter-session-${Date.now()}`,
      isDevelopmentAdapter: true,
      rememberSession: credentials.rememberSession,
      expiresAt: new Date(
        Date.now() + (credentials.rememberSession ? 7 : 1) * 24 * 60 * 60 * 1000,
      ).toISOString(),
    };

    this.persistSession(session);
    return session;
  },

  async requestPasswordReset(email: string): Promise<{ message: string }> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      const response = await apiClient.post<{ message: string }>('/auth/forgot-password', { email });
      return response.data;
    }

    await new Promise((resolve) => setTimeout(resolve, 300));
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailPattern.test(email.trim())) {
      throw new Error('Please enter a valid corporate email address.');
    }
    return {
      message: `Development adapter: reset instructions simulated for ${email.trim()}. Connect backend auth API for live email delivery.`,
    };
  },

  async logout(): Promise<void> {
    if (!IS_MOCK_ADAPTER_ACTIVE) {
      try {
        await apiClient.post('/auth/logout');
      } catch {
        // Proceed with local session revocation
      }
    }
    this.clearSession();
  },
};
