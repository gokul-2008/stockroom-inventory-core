import React, { Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppProvider, useAppContext } from './context/AppContext';
import { AppShell } from './components/layout/AppShell';
import { LandingPage } from './pages/Landing/LandingPage';
import { LoginPage } from './pages/Auth/LoginPage';
import { canAccessRoute, getRoleHomeRoute } from './auth/rbac';

const AdminDashboardPage = React.lazy(() => import('./pages/Dashboard/AdminDashboardPage').then(m => ({ default: m.AdminDashboardPage })));
const ManagerDashboardPage = React.lazy(() => import('./pages/Dashboard/ManagerDashboardPage').then(m => ({ default: m.ManagerDashboardPage })));
const StaffDashboardPage = React.lazy(() => import('./pages/Dashboard/StaffDashboardPage').then(m => ({ default: m.StaffDashboardPage })));
const InventoryPage = React.lazy(() => import('./pages/Inventory/InventoryPage').then(m => ({ default: m.InventoryPage })));
const ProductsPage = React.lazy(() => import('./pages/Products/ProductsPage').then(m => ({ default: m.ProductsPage })));
const ReceivingPage = React.lazy(() => import('./pages/Receiving/ReceivingPage').then(m => ({ default: m.ReceivingPage })));
const TransfersPage = React.lazy(() => import('./pages/Transfers/TransfersPage').then(m => ({ default: m.TransfersPage })));
const StockCountsPage = React.lazy(() => import('./pages/StockCounts/StockCountsPage').then(m => ({ default: m.StockCountsPage })));
const StockControlsPage = React.lazy(() => import('./pages/Controls/StockControlsPage').then(m => ({ default: m.StockControlsPage })));
const ServiceCentrePage = React.lazy(() => import('./pages/ServiceCentre/ServiceCentrePage').then(m => ({ default: m.ServiceCentrePage })));
const OrganisationsPage = React.lazy(() => import('./pages/Organisations/OrganisationsPage').then(m => ({ default: m.OrganisationsPage })));
const ImportsPage = React.lazy(() => import('./pages/Imports/ImportsPage').then(m => ({ default: m.ImportsPage })));
const ReportsPage = React.lazy(() => import('./pages/Reports/ReportsPage').then(m => ({ default: m.ReportsPage })));
const ActivityLogPage = React.lazy(() => import('./pages/ActivityLog/ActivityLogPage').then(m => ({ default: m.ActivityLogPage })));
const SettingsPage = React.lazy(() => import('./pages/Settings/SettingsPage').then(m => ({ default: m.SettingsPage })));
const HelpSupportPage = React.lazy(() => import('./pages/Help/HelpSupportPage').then(m => ({ default: m.HelpSupportPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const RoleProtectedRoute: React.FC<{ children: React.ReactElement }> = ({ children }) => {
  const { session } = useAppContext();
  const location = useLocation();

  if (!session) {
    return <Navigate to="/login" replace />;
  }

  if (!canAccessRoute(session.user.role, location.pathname)) {
    return <Navigate to={getRoleHomeRoute(session.user.role)} replace />;
  }

  return children;
};

const AuthenticatedRoutes: React.FC = () => {
  const { session } = useAppContext();

  if (!session) {
    return (
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/admin/*" element={<Navigate to="/login" replace />} />
        <Route path="/manager/*" element={<Navigate to="/login" replace />} />
        <Route path="/staff/*" element={<Navigate to="/login" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  }

  const homeRoute = getRoleHomeRoute(session.user.role);

  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen w-full items-center justify-center bg-[#F5F2EA] font-mono text-xs text-[#5B635E]">
          Loading StockRoom Module...
        </div>
      }
    >
      <Routes>
        <Route path="/" element={<Navigate to={homeRoute} replace />} />
        <Route path="/login" element={<Navigate to={homeRoute} replace />} />
        <Route path="/welcome" element={<LandingPage />} />

        <Route element={<AppShell />}>
          <Route
            path="/admin/dashboard"
            element={
              <RoleProtectedRoute>
                <AdminDashboardPage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/manager/dashboard"
            element={
              <RoleProtectedRoute>
                <ManagerDashboardPage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/staff/dashboard"
            element={
              <RoleProtectedRoute>
                <StaffDashboardPage />
              </RoleProtectedRoute>
            }
          />

          <Route
            path="/inventory"
            element={
              <RoleProtectedRoute>
                <InventoryPage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/products"
            element={
              <RoleProtectedRoute>
                <ProductsPage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/receiving"
            element={
              <RoleProtectedRoute>
                <ReceivingPage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/transfers"
            element={
              <RoleProtectedRoute>
                <TransfersPage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/stock-counts"
            element={
              <RoleProtectedRoute>
                <StockCountsPage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/stock-controls"
            element={
              <RoleProtectedRoute>
                <StockControlsPage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/service-centre"
            element={
              <RoleProtectedRoute>
                <ServiceCentrePage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/organisations"
            element={
              <RoleProtectedRoute>
                <OrganisationsPage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/imports"
            element={
              <RoleProtectedRoute>
                <ImportsPage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/reports"
            element={
              <RoleProtectedRoute>
                <ReportsPage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/activity-log"
            element={
              <RoleProtectedRoute>
                <ActivityLogPage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/settings"
            element={
              <RoleProtectedRoute>
                <SettingsPage />
              </RoleProtectedRoute>
            }
          />
          <Route
            path="/help"
            element={
              <RoleProtectedRoute>
                <HelpSupportPage />
              </RoleProtectedRoute>
            }
          />

          <Route path="*" element={<Navigate to={homeRoute} replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
};

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected interface error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F4F1E9] p-6 text-[#252A26]">
          <div className="w-full max-w-md rounded-sm border border-[#DDDCD2] bg-[#FBFAF6] p-6">
            <h1 className="font-display text-lg font-bold text-[#252A26]">
              StockRoom Workspace Recovery
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-[#69716B]">
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={() => window.location.assign('/')}
              className="mt-5 inline-flex h-9 items-center rounded-sm bg-[#263B32] px-4 text-xs font-semibold text-[#FBFAF6] hover:bg-[#1D2E27]"
            >
              Return to Overview
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AppProvider>
          <BrowserRouter>
            <AuthenticatedRoutes />
          </BrowserRouter>
        </AppProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}
