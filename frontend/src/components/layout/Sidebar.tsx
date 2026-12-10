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
        'hidden lg:flex lg:flex-col lg:shrink-0 border-r border-[rgba(148,163,184,0.14)] bg-[#0f172a] transition-[width] duration-200',
        collapsed ? 'w-[68px]' : 'w-[248px]',
      )}
    >
      <div
        className={cn(
          'flex h-14 items-center border-b border-[rgba(148,163,184,0.14)] px-3.5',
          collapsed ? 'justify-center' : 'justify-between',
        )}
      >
        <BrandMark collapsed={collapsed} />
        {!collapsed ? (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Collapse sidebar"
            aria-expanded="true"
            title="Collapse sidebar"
            className="rounded-md p-1.5 text-[#94a3b8] hover:bg-[rgba(148,163,184,0.1)] hover:text-[#e2e8f0] transition-colors cursor-pointer"
          >
            <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5">
        {NAVIGATION_GROUPS.map((group) => (
          <div key={group.id} className="space-y-1">
            {!collapsed ? (
              <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                {group.label}
              </div>
            ) : (
              <div className="mx-2 my-1 border-t border-[rgba(148,163,184,0.12)]" />
            )}

            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <NavLink
                      to={item.path}
                      end={item.path === '/'}
                      title={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        cn(
                          'group flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
                          collapsed ? 'justify-center px-2' : undefined,
                          isActive
                            ? 'bg-[rgba(129,140,248,0.14)] text-[#f8fafc] border border-[rgba(129,140,248,0.3)]'
                            : 'text-[#94a3b8] border border-transparent hover:bg-[rgba(148,163,184,0.08)] hover:text-[#e2e8f0]',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <Icon
                            className={cn(
                              'h-4 w-4 shrink-0 transition-colors',
                              isActive
                                ? 'text-[#818cf8]'
                                : 'text-[#94a3b8] group-hover:text-[#e2e8f0]',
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
        <div className="border-t border-[rgba(148,163,184,0.14)] p-2.5 flex justify-center">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand sidebar"
            aria-expanded="false"
            title="Expand sidebar"
            className="rounded-md p-2 text-[#94a3b8] hover:bg-[rgba(148,163,184,0.1)] hover:text-[#e2e8f0] transition-colors cursor-pointer"
          >
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="border-t border-[rgba(148,163,184,0.14)] px-4 py-3 text-[11px] text-[#64748b] flex items-center justify-between">
          <span>Foundation Shell</span>
          <code className="font-mono text-[#94a3b8]">Module 13A</code>
        </div>
      )}
    </aside>
  );
}
