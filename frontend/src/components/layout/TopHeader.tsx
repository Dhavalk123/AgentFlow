import { BookOpen, ChevronRight, Menu } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { resolveRouteMeta } from '../../lib/navigation';
import { BackendHealthBadge } from '../shared/BackendHealthBadge';
import { AccountMenu } from './AccountMenu';

export interface TopHeaderProps {
  onOpenMobileMenu: () => void;
}

export function TopHeader({ onOpenMobileMenu }: TopHeaderProps) {
  const { pathname } = useLocation();
  const meta = resolveRouteMeta(pathname);

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[rgba(148,163,184,0.14)] bg-[#0f172a]/95 px-4 sm:px-6">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden rounded-md p-1.5 text-[#94a3b8] hover:bg-[rgba(148,163,184,0.1)] hover:text-[#f8fafc] cursor-pointer"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>

        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs min-w-0">
          <Link
            to="/"
            className="hidden sm:inline text-[#64748b] hover:text-[#cbd5e1] transition-colors shrink-0"
          >
            AgentFlow
          </Link>

          {meta.groupLabel ? (
            <>
              <ChevronRight
                className="hidden md:inline h-3.5 w-3.5 text-[#475569] shrink-0"
                aria-hidden="true"
              />
              <span className="hidden md:inline text-[#94a3b8] shrink-0">
                {meta.groupLabel}
              </span>
            </>
          ) : null}

          {meta.parentLabel && meta.parentPath ? (
            <>
              <ChevronRight
                className="hidden sm:inline h-3.5 w-3.5 text-[#475569] shrink-0"
                aria-hidden="true"
              />
              <Link
                to={meta.parentPath}
                className="hidden sm:inline text-[#94a3b8] hover:text-[#f8fafc] transition-colors shrink-0"
              >
                {meta.parentLabel}
              </Link>
            </>
          ) : null}

          <ChevronRight
            className="hidden sm:inline h-3.5 w-3.5 text-[#475569] shrink-0"
            aria-hidden="true"
          />
          <span className="font-semibold text-[#f1f5f9] truncate">{meta.title}</span>
        </nav>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <Link
          to="/guide"
          aria-label="Open Help and Guide"
          className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(148,163,184,0.2)] bg-[#131c31] px-2.5 py-1 text-xs font-medium text-[#cbd5e1] hover:border-[rgba(129,140,248,0.4)] hover:text-[#f8fafc] transition-colors"
        >
          <BookOpen className="h-3.5 w-3.5 text-[#818cf8]" aria-hidden="true" />
          <span className="hidden sm:inline">Guide</span>
        </Link>
        <BackendHealthBadge />
        <AccountMenu />
      </div>
    </header>
  );
}
