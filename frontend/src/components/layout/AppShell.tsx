import { Outlet } from 'react-router-dom';
import { useSidebarState } from '../../hooks/useSidebarState';
import { MobileDrawer } from './MobileDrawer';
import { Sidebar } from './Sidebar';
import { TopHeader } from './TopHeader';

export function AppShell() {
  const { collapsed, toggleCollapsed, mobileOpen, openMobile, closeMobile } =
    useSidebarState();

  return (
    <div className="min-h-screen flex bg-[#0b1120] text-[#e2e8f0] overflow-x-hidden">
      <Sidebar collapsed={collapsed} onToggleCollapse={toggleCollapsed} />
      <MobileDrawer open={mobileOpen} onClose={closeMobile} />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopHeader onOpenMobileMenu={openMobile} />

        <main className="flex-1 min-w-0">
          <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
