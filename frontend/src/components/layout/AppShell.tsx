import React from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { ToastViewport } from '../common/ToastViewport';
import { useAppContext } from '../../context/AppContext';
import { getDashboardTier, ROLE_SHELL_THEMES } from '../../auth/rbac';

export const AppShell: React.FC = () => {
  const { session } = useAppContext();
  const tier = getDashboardTier(session?.user.role);
  const theme = ROLE_SHELL_THEMES[tier];

  return (
    <div
      className="flex min-h-screen w-full text-[#20232C] transition-colors duration-200"
      style={{ backgroundColor: theme.canvasBg }}
    >
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header />
        <main className="flex-1 px-4 py-6 lg:px-8">
          <div className="mx-auto w-full max-w-[1440px]">
            <Outlet />
          </div>
        </main>
      </div>
      <ToastViewport />
    </div>
  );
};
