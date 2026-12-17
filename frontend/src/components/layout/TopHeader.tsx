import { useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BookOpen, ChevronRight, Menu } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { queryKeys } from '../../lib/queryKeys';
import { resolveRouteMeta } from '../../lib/navigation';
import type {
  KnowledgeBaseListResponse,
  KnowledgeBaseResponse,
} from '../../types/api';
import { BackendHealthBadge } from '../shared/BackendHealthBadge';
import { AccountMenu } from './AccountMenu';

export interface TopHeaderProps {
  onOpenMobileMenu: () => void;
}

export function TopHeader({ onOpenMobileMenu }: TopHeaderProps) {
  const { pathname } = useLocation();
  const queryClient = useQueryClient();
  const meta = resolveRouteMeta(pathname);

  const kbId = pathname.startsWith('/knowledge-bases/')
    ? pathname.slice('/knowledge-bases/'.length).split('/')[0] ?? ''
    : '';

  const resolvedKbName = useSyncExternalStore(
    (onStoreChange) =>
      queryClient.getQueryCache().subscribe(() => {
        onStoreChange();
      }),
    () => {
      if (!kbId) return null;
      const detail = queryClient.getQueryData<KnowledgeBaseResponse>(
        queryKeys.knowledgeBases.detail(kbId),
      );
      if (detail?.name) return detail.name;
      const list = queryClient.getQueryData<KnowledgeBaseListResponse>(
        queryKeys.knowledgeBases.lists(),
      );
      return list?.knowledgeBases.find((kb) => kb.id === kbId)?.name ?? null;
    },
    () => null,
  );

  const displayTitle = kbId ? resolvedKbName ?? meta.title : meta.title;

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#E2E8F0] bg-[#FFFFFF]/88 backdrop-blur-md px-4 sm:px-6">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden rounded-lg p-1.5 text-[#64748B] hover:bg-[#F0F2F8] hover:text-[#1E293B] cursor-pointer"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>

        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs min-w-0">
          <Link
            to="/"
            className="hidden sm:inline text-[#64748B] hover:text-[#1E293B] motion-safe:transition-colors shrink-0"
          >
            AgentFlow
          </Link>

          {meta.parentLabel && meta.parentPath ? (
            <>
              <ChevronRight
                className="hidden sm:inline h-3.5 w-3.5 text-[#CBD5E1] shrink-0"
                aria-hidden="true"
              />
              <Link
                to={meta.parentPath}
                className="hidden sm:inline text-[#64748B] hover:text-[#1E293B] motion-safe:transition-colors shrink-0"
              >
                {meta.parentLabel}
              </Link>
            </>
          ) : meta.groupLabel && pathname !== '/' ? (
            <>
              <ChevronRight
                className="hidden md:inline h-3.5 w-3.5 text-[#CBD5E1] shrink-0"
                aria-hidden="true"
              />
              <span className="hidden md:inline text-[#64748B] shrink-0">
                {meta.groupLabel}
              </span>
            </>
          ) : null}

          <ChevronRight
            className="hidden sm:inline h-3.5 w-3.5 text-[#CBD5E1] shrink-0"
            aria-hidden="true"
          />
          <span className="font-semibold text-[#1E293B] truncate">{displayTitle}</span>
        </nav>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <Link
          to="/guide"
          aria-label="Open Help and Guide"
          className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#334155] hover:border-[#C7D2FE] hover:bg-[#EDE9FE]/50 hover:text-[#5145CD] shadow-[0_1px_2px_rgba(15,23,42,0.03)] motion-safe:transition-colors"
        >
          <BookOpen className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
          <span className="hidden sm:inline">Guide</span>
        </Link>
        <BackendHealthBadge />
        <AccountMenu />
      </div>
    </header>
  );
}
