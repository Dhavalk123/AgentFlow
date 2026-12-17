import { NavLink } from 'react-router-dom';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { cn } from '../../lib/cn';
import { NAVIGATION_GROUPS } from '../../lib/navigation';
import { BrandMark } from '../shared/BrandMark';

export interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
}

export function Sidebar({ collapsed, onToggleCollapse }: SidebarProps) {
  return (
    <aside
      aria-label="Workspace navigation"
      className={cn(
        'hidden lg:flex lg:flex-col lg:shrink-0 lg:sticky lg:top-0 lg:h-screen lg:self-start overflow-hidden border-r border-[#E2E8F0] bg-[#FFFFFF] motion-safe:transition-[width] duration-200',
        collapsed ? 'w-[68px]' : 'w-[236px]',
      )}
    >
      <div
        className={cn(
          'flex h-14 shrink-0 items-center border-b border-[#E2E8F0]',
          collapsed ? 'justify-center px-2' : 'px-3.5',
        )}
      >
        <BrandMark collapsed={collapsed} />
      </div>

      <nav className="flex-1 min-h-0 overflow-y-auto px-2.5 py-4 space-y-5">
        {NAVIGATION_GROUPS.map((group) => (
          <div key={group.id} className="space-y-1">
            {!collapsed ? (
              <div className="px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-widest text-[#64748B]">
                {group.label}
              </div>
            ) : null}

            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <NavLink
                      to={item.path}
                      end={item.path === '/'}
                      title={collapsed ? item.label : undefined}
                      aria-label={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        cn(
                          'group relative flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium motion-safe:transition-colors',
                          collapsed ? 'justify-center px-2' : undefined,
                          isActive
                            ? 'bg-[#EDE9FE]/80 text-[#5145CD]'
                            : 'text-[#475569] hover:bg-[#F0F2F8] hover:text-[#1E293B]',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && !collapsed ? (
                            <span
                              aria-hidden="true"
                              className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-[#635BDB]"
                            />
                          ) : null}
                          <Icon
                            className={cn(
                              'h-4 w-4 shrink-0 motion-safe:transition-colors',
                              isActive
                                ? 'text-[#635BDB]'
                                : 'text-[#64748B] group-hover:text-[#1E293B]',
                            )}
                            aria-hidden="true"
                          />
                          {!collapsed ? (
                            <span className="truncate">{item.label}</span>
                          ) : null}
                        </>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {collapsed ? (
        <div className="shrink-0 border-t border-[#E2E8F0] px-2 py-2.5 flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand sidebar"
            aria-expanded="false"
            title="Expand sidebar"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:border-[#C7D2FE] hover:bg-[#F0F2F8] hover:text-[#1E293B] motion-safe:transition-colors cursor-pointer"
          >
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="font-mono text-[10px] text-[#64748B]">v0.1.0</span>
        </div>
      ) : (
        <div className="shrink-0 border-t border-[#E2E8F0] px-4 py-2 text-[11px] flex items-center justify-between gap-2">
          <span className="font-mono text-[#64748B]">v0.1.0</span>
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Collapse sidebar"
            aria-expanded="true"
            title="Collapse sidebar"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F0F2F8] hover:text-[#1E293B] motion-safe:transition-colors cursor-pointer"
          >
            <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </aside>
  );
}
