import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { authService, LoginCredentials } from '../services/authService';
import { IS_MOCK_ADAPTER_ACTIVE, registerAuthTokenAccessor } from '../services/apiClient';
import { SocketConnectionState, socketService } from '../services/socketService';
import { getDashboardTier } from '../auth/rbac';
import type { AuthSession, RealtimeEvent } from '../types/inventory';

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  tone: 'success' | 'warning' | 'error' | 'info';
}

interface AppContextValue {
  session: AuthSession | null;
  activeCompanyId: string;
  setActiveCompanyId: (companyId: string) => void;
  activeLocationId: string; // 'ALL' (scoped to permitted locations) or specific permitted location ID
  setActiveLocationId: (locationId: string) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  mobileMenuOpen: boolean;
  setMobileMenuOpen: (open: boolean) => void;
  denseTables: boolean;
  setDenseTables: (dense: boolean) => void;
  socketStatus: SocketConnectionState;
  lastRealtimeEvent: RealtimeEvent | null;
  toasts: ToastMessage[];
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
  login: (credentials: LoginCredentials) => Promise<AuthSession>;
  logout: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

function getDefaultLocationScope(sess: AuthSession | null): string {
  if (!sess) return 'ALL';
  const tier = getDashboardTier(sess.user.role);
  if (tier === 'ADMIN') return 'ALL';
  return sess.user.primaryLocationId || sess.user.assignedLocationIds?.[0] || 'ALL';
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<AuthSession | null>(() => authService.getStoredSession());
  const [activeCompanyId, setActiveCompanyIdState] = useState<string>(
    () => authService.getStoredSession()?.user.companyId || 'comp-zenmark',
  );
  const [activeLocationId, setActiveLocationIdState] = useState<string>(() =>
    getDefaultLocationScope(authService.getStoredSession()),
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [denseTables, setDenseTables] = useState<boolean>(true);
  const [socketStatus, setSocketStatus] = useState<SocketConnectionState>(() =>
    socketService.getStatus(),
  );
  const [lastRealtimeEvent, setLastRealtimeEvent] = useState<RealtimeEvent | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastMessage, 'id'>) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
      setTimeout(() => {
        dismissToast(id);
      }, 4500);
    },
    [dismissToast],
  );

  // When using a live backend, re-verify session role & scope from /auth/me on load
  useEffect(() => {
    if (!session || IS_MOCK_ADAPTER_ACTIVE) return;
    let cancelled = false;
    void authService.verifyBackendSession().then((verified) => {
      if (cancelled) return;
      setSession(verified);
      if (verified) {
        setActiveCompanyIdState(verified.user.companyId);
        setActiveLocationIdState(getDefaultLocationScope(verified));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    registerAuthTokenAccessor(() => session?.token ?? null);
  }, [session]);

  const setActiveCompanyId = useCallback(
    (companyId: string) => {
      if (!session) return;
      if (getDashboardTier(session.user.role) !== 'ADMIN') {
        setActiveCompanyIdState(session.user.companyId);
        return;
      }
      setActiveCompanyIdState(companyId);
    },
    [session],
  );

  const setActiveLocationId = useCallback(
    (locationId: string) => {
      if (!session) {
        setActiveLocationIdState('ALL');
        return;
      }
      const tier = getDashboardTier(session.user.role);
      if (tier === 'ADMIN') {
        setActiveLocationIdState(locationId);
        return;
      }
      const assigned = session.user.assignedLocationIds?.length
        ? session.user.assignedLocationIds
        : [session.user.primaryLocationId];
      if (locationId === 'ALL' && assigned.length > 1) {
        setActiveLocationIdState('ALL');
        return;
      }
      if (assigned.includes(locationId)) {
        setActiveLocationIdState(locationId);
        return;
      }
      setActiveLocationIdState(session.user.primaryLocationId || assigned[0] || 'ALL');
    },
    [session],
  );

  useEffect(() => {
    if (!session) {
      socketService.disconnect();
      return;
    }

    socketService.connect(session.token);
    const unsubStatus = socketService.subscribeStatus(setSocketStatus);
    const unsubEvents = socketService.subscribeEvents((event) => {
      setLastRealtimeEvent(event);
      queryClient.invalidateQueries({ queryKey: ['balances'] });
      queryClient.invalidateQueries({ queryKey: ['movements'] });
      queryClient.invalidateQueries({ queryKey: ['activities'] });

      if (event.type === 'receiving:confirmed') {
        queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] });
        queryClient.invalidateQueries({ queryKey: ['receiving'] });
        queryClient.invalidateQueries({ queryKey: ['devices'] });
      } else if (event.type === 'transfer:dispatched' || event.type === 'transfer:received') {
        queryClient.invalidateQueries({ queryKey: ['transfers'] });
      } else if (event.type === 'stockCount:updated') {
        queryClient.invalidateQueries({ queryKey: ['stockCounts'] });
      } else if (event.type === 'import:progress') {
        queryClient.invalidateQueries({ queryKey: ['importJobs'] });
      } else if (event.type === 'service:updated') {
        queryClient.invalidateQueries({ queryKey: ['serviceRecords'] });
        queryClient.invalidateQueries({ queryKey: ['devices'] });
      }
    });

    return () => {
      unsubStatus();
      unsubEvents();
    };
  }, [session, queryClient]);

  const login = useCallback(async (credentials: LoginCredentials) => {
    const newSession = await authService.login(credentials);
    setSession(newSession);
    setActiveCompanyIdState(newSession.user.companyId);
    setActiveLocationIdState(getDefaultLocationScope(newSession));
    return newSession;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authService.logout();
    } finally {
      setSession(null);
      setActiveLocationIdState('ALL');
    }
  }, []);

  return (
    <AppContext.Provider
      value={{
        session,
        activeCompanyId,
        setActiveCompanyId,
        activeLocationId,
        setActiveLocationId,
        sidebarCollapsed,
        setSidebarCollapsed,
        mobileMenuOpen,
        setMobileMenuOpen,
        denseTables,
        setDenseTables,
        socketStatus,
        lastRealtimeEvent,
        toasts,
        pushToast,
        dismissToast,
        login,
        logout,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useAppContext(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppContext must be used inside AppProvider.');
  return ctx;
}
