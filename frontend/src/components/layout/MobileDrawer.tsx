import { NavLink } from 'react-router-dom';
import { LogOut, X } from 'lucide-react';
import { useOptionalAuth } from '../../context/AuthContext';
import { cn } from '../../lib/cn';
import { HELP_NAV_ITEM, NAVIGATION_GROUPS } from '../../lib/navigation';
import { BrandMark } from '../shared/BrandMark';

export interface MobileDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function MobileDrawer({ open, onClose }: MobileDrawerProps) {
  const auth = useOptionalAuth();
  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div
        className="fixed inset-0 bg-[#0F172A]/35 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Mobile workspace navigation"
        className="fixed inset-y-0 left-0 w-72 max-w-[85vw] bg-[#FFFFFF] border-r border-[#E2E8F0] flex flex-col shadow-2xl"
      >
        <div className="flex h-14 items-center justify-between px-4 border-b border-[#E2E8F0]">
          <BrandMark />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation menu"
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F0F2F8] hover:text-[#1E293B] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-2">
          {NAVIGATION_GROUPS.map((group, groupIndex) => (
            <div key={group.id}>
              {groupIndex === NAVIGATION_GROUPS.length - 1 ? (
                <div
                  role="separator"
                  aria-hidden="true"
                  className="my-2.5 mx-1 border-t border-[#E2E8F0]"
                />
              ) : null}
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
                            'relative flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium motion-safe:transition-colors',
                            isActive
                              ? 'bg-[#EDE9FE]/80 text-[#5145CD]'
                              : 'text-[#475569] hover:bg-[#F0F2F8] hover:text-[#1E293B]',
                          )
                        }
                      >
                        {({ isActive }) => (
                          <>
                            {isActive ? (
                              <span
                                aria-hidden="true"
                                className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-[#635BDB]"
                              />
                            ) : null}
                            <Icon
                              className={cn(
                                'h-4 w-4 shrink-0',
                                isActive ? 'text-[#635BDB]' : 'text-[#64748B]',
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

        <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 space-y-2.5">
          <NavLink
            to={HELP_NAV_ITEM.path}
            onClick={onClose}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium motion-safe:transition-colors',
                isActive
                  ? 'bg-[#EDE9FE]/80 text-[#5145CD]'
                  : 'text-[#475569] hover:bg-[#FFFFFF] hover:text-[#1E293B]',
              )
            }
          >
            <HELP_NAV_ITEM.icon className="h-4 w-4 shrink-0 text-[#635BDB]" aria-hidden="true" />
            <span>{HELP_NAV_ITEM.label}</span>
          </NavLink>
          {auth?.user ? (
            <div className="pt-2 border-t border-[#E2E8F0] space-y-2.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#1E293B] truncate">{auth.user.name}</div>
                <div className="text-[11px] text-[#64748B] truncate">{auth.user.email}</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  void auth.logout();
                }}
                className="w-full flex items-center justify-center gap-2 rounded-lg border border-[#FECDD3] bg-[#FFE4E6] px-3 py-1.5 text-xs font-medium text-[#BE123C] hover:bg-[#FECDD3] cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
