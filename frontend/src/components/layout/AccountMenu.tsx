import { useEffect, useRef, useState } from 'react';
import { ChevronDown, LogOut, User } from 'lucide-react';
import { useOptionalAuth } from '../../context/AuthContext';
import { cn } from '../../lib/cn';

function computeInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function AccountMenu() {
  const auth = useOptionalAuth();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (!auth?.user) {
    return null;
  }

  const { user, logout } = auth;
  const initials = computeInitials(user.name);

  const handleSignOut = async () => {
    setSigningOut(true);
    setOpen(false);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={user.name}
        className={cn(
          'inline-flex items-center gap-2 rounded-full border border-[#E2E8F0] bg-[#FFFFFF] pl-1.5 pr-2.5 py-1 text-xs text-[#1E293B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] motion-safe:transition-colors hover:border-[#CBD5E1] cursor-pointer',
        )}
      >
        <span
          aria-hidden="true"
          className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#EDE9FE] text-[10px] font-semibold text-[#5145CD]"
        >
          {initials}
        </span>
        <span className="hidden sm:inline max-w-[130px] truncate font-medium text-[#1E293B]">
          {user.name}
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label="Signed-in user options"
          className="absolute right-0 mt-2 w-64 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-[0_18px_40px_-12px_rgba(15,23,42,0.18)] p-2 z-50"
        >
          <div className="px-2.5 py-2 border-b border-[#E2E8F0] space-y-0.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B] truncate">
              <User className="h-3.5 w-3.5 text-[#635BDB] shrink-0" aria-hidden="true" />
              <span className="truncate">{user.name}</span>
            </div>
            <div className="text-[11px] text-[#64748B] truncate pl-5">{user.email}</div>
          </div>

          <div className="pt-1.5">
            <button
              type="button"
              role="menuitem"
              disabled={signingOut}
              onClick={handleSignOut}
              className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#BE123C] hover:bg-[#FFE4E6] transition-colors cursor-pointer disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
