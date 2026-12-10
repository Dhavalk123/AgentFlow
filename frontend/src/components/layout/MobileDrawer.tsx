import { NavLink } from 'react-router-dom';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn';
import { NAVIGATION_GROUPS } from '../../lib/navigation';
import { BrandMark } from '../shared/BrandMark';

export interface MobileDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function MobileDrawer({ open, onClose }: MobileDrawerProps) {
  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div
        className="fixed inset-0 bg-[#020617]/75"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Mobile workspace navigation"
        className="fixed inset-y-0 left-0 w-72 max-w-[85vw] bg-[#0f172a] border-r border-[rgba(148,163,184,0.2)] flex flex-col shadow-2xl"
      >
        <div className="flex h-14 items-center justify-between px-4 border-b border-[rgba(148,163,184,0.14)]">
          <BrandMark />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation menu"
            className="rounded-md p-1.5 text-[#94a3b8] hover:bg-[rgba(148,163,184,0.1)] hover:text-[#f8fafc] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {NAVIGATION_GROUPS.map((group) => (
            <div key={group.id} className="space-y-1">
              <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                {group.label}
              </div>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.id}>
                      <NavLink
                        to={item.path}
                        end={item.path === '/'}
                        onClick={onClose}
                        className={({ isActive }) =>
                          cn(
                            'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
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
                                'h-4 w-4 shrink-0',
                                isActive ? 'text-[#818cf8]' : 'text-[#94a3b8]',
                              )}
                              aria-hidden="true"
                            />
                            <span className="truncate">{item.label}</span>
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
      </aside>
    </div>
  );
}
