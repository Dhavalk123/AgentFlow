import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Database,
  FileText,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { CreateKnowledgeBaseModal } from '../components/knowledge-bases/CreateKnowledgeBaseModal';
import { DeleteConfirmModal } from '../components/knowledge-bases/DeleteConfirmModal';
import { FriendlyErrorCard } from '../components/shared/FriendlyErrorCard';
import {
  Button,
  buttonStyles,
  Card,
  CardContent,
  EmptyState,
  InfoHelp,
  Input,
  LoadingSpinner,
  PageHeader,
  Skeleton,
} from '../components/ui';
import {
  useDeleteKnowledgeBase,
  useKnowledgeBases,
} from '../hooks/useKnowledgeBases';
import {
  formatTimestamp,
  summarizeKnowledgeBases,
} from '../lib/executionUtils';
import { filterKnowledgeBases } from '../lib/knowledgeBaseUtils';
import type { KnowledgeBaseResponse } from '../types/api';

export function KnowledgeBasesPage() {
  const navigate = useNavigate();
  const {
    knowledgeBases,
    isPending,
    isFetching,
    isError,
    error,
    dataUpdatedAt,
    refetch,
  } = useKnowledgeBases();
  const deleteMutation = useDeleteKnowledgeBase();

  const [searchQuery, setSearchQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeBaseResponse | null>(null);
  const [openMenuKbId, setOpenMenuKbId] = useState<string | null>(null);
  const [copiedKbId, setCopiedKbId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    message: string;
    createdId?: string;
  } | null>(null);

  const totals = useMemo(
    () => summarizeKnowledgeBases(knowledgeBases),
    [knowledgeBases],
  );
  const filteredKbs = useMemo(
    () => filterKnowledgeBases(knowledgeBases, searchQuery),
    [knowledgeBases, searchQuery],
  );

  const latestUpdatedIso = useMemo(() => {
    if (knowledgeBases.length === 0) {
      return null;
    }
    return knowledgeBases.reduce<string>(
      (latest, kb) => (kb.updatedAt > latest ? kb.updatedAt : latest),
      knowledgeBases[0].updatedAt,
    );
  }, [knowledgeBases]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    const targetName = deleteTarget.name;
    try {
      await deleteMutation.mutateAsync(deleteTarget.id);
      setDeleteTarget(null);
      setBanner({
        message: `Knowledge base "${targetName}" and all of its documents and indexed segments were deleted.`,
      });
    } catch {
      // Error surfaced inside DeleteConfirmModal cleanly; keep target in list until confirmed.
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge Bases"
        description="Store PDF and TXT documents, manage indexed text segments, and run Smart Search or Ask Your Documents (RAG)."
        badge={
          isFetching && !isPending ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#64748B]">
              <LoadingSpinner size="sm" label="Refreshing knowledge bases" />
              <span>Refreshing…</span>
            </span>
          ) : dataUpdatedAt > 0 ? (
            <span className="text-xs text-[#64748B]">
              Updated {formatTimestamp(new Date(dataUpdatedAt).toISOString())}
            </span>
          ) : null
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              loading={isFetching}
              onClick={() => {
                void refetch();
              }}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Refresh
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => setCreateOpen(true)}
              leftIcon={<Plus className="h-3.5 w-3.5" />}
            >
              New Knowledge Base
            </Button>
          </div>
        }
      />

      {banner ? (
        <div
          role="status"
          className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[#A7F3D0] bg-[#D1FAE5]/70 px-4 py-3 text-xs text-[#065F46]"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[#059669] shrink-0" aria-hidden="true" />
            <span>{banner.message}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {banner.createdId ? (
              <Link
                to={`/knowledge-bases/${banner.createdId}`}
                className={buttonStyles({ variant: 'secondary', size: 'sm' })}
              >
                <span>Open Knowledge Base</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-[#047857] hover:text-[#065F46] font-medium cursor-pointer px-1"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      {/* Overview Metrics */}
      {isPending && knowledgeBases.length === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}>
              <CardContent className="p-4 space-y-2.5">
                <Skeleton className="h-3.5 w-28" />
                <Skeleton className="h-7 w-16" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : isError && knowledgeBases.length === 0 ? (
        <FriendlyErrorCard
          error={error}
          resourceLabel="Knowledge base inventory"
          onRetry={() => {
            void refetch();
          }}
        />
      ) : (
        <div className="rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-[#E2E8F0]">
            <div className="flex items-center justify-between gap-2 lg:pr-4">
              <div className="space-y-0.5">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#64748B]">
                  <span>Knowledge Bases</span>
                  <InfoHelp topicId="knowledgeBase" />
                </span>
                <div className="font-mono text-xl font-semibold text-[#1E293B] tabular-nums">
                  {totals.totalKnowledgeBases.toLocaleString()}
                </div>
              </div>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#DDD6FE] bg-[#EDE9FE] text-[#635BDB]">
                <Database className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 lg:px-4">
              <div className="space-y-0.5">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#64748B]">
                  <span>Indexed Documents</span>
                  <InfoHelp topicId="documentIngestion" />
                </span>
                <div className="font-mono text-xl font-semibold text-[#1E293B] tabular-nums">
                  {totals.totalDocuments.toLocaleString()}
                </div>
              </div>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#BFDBFE] bg-[#DBEAFE] text-[#0284C7]">
                <FileText className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 lg:px-4">
              <div className="space-y-0.5">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#64748B]">
                  <span>Document Segments</span>
                  <InfoHelp
                    topicId="documentChunks"
                    ariaLabel="What are document segments"
                  />
                </span>
                <div className="font-mono text-xl font-semibold text-[#1E293B] tabular-nums">
                  {totals.totalChunks.toLocaleString()}
                </div>
              </div>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#A7F3D0] bg-[#D1FAE5] text-[#059669]">
                <Search className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 lg:pl-4">
              <div className="space-y-0.5">
                <div className="text-xs font-medium text-[#64748B]">Latest Update</div>
                <div className="text-sm font-semibold text-[#1E293B] pt-0.5">
                  {latestUpdatedIso ? formatTimestamp(latestUpdatedIso) : '—'}
                </div>
              </div>
              <span className="text-[11px] text-[#64748B]">
                {latestUpdatedIso ? 'Recent' : 'Empty'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Search & Inventory */}
      {!isError || knowledgeBases.length > 0 ? (
        <div className="space-y-4">
          {knowledgeBases.length > 0 ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="w-full sm:max-w-sm">
                <Input
                  aria-label="Filter loaded knowledge bases"
                  placeholder="Filter by name or description…"
                  value={searchQuery}
                  leftAddon={<Search className="h-3.5 w-3.5" aria-hidden="true" />}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <span className="text-xs text-[#64748B]">
                Showing {filteredKbs.length} of {knowledgeBases.length} loaded knowledge{' '}
                {knowledgeBases.length === 1 ? 'base' : 'bases'}
              </span>
            </div>
          ) : null}

          {!isPending && knowledgeBases.length === 0 ? (
            <EmptyState
              icon={<Database className="h-5 w-5" aria-hidden="true" />}
              title="No knowledge bases yet"
              description="Create your first knowledge base to upload PDF or TXT files, run Smart Document Search, and ask grounded questions."
              action={
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setCreateOpen(true)}
                  leftIcon={<Plus className="h-3.5 w-3.5" />}
                >
                  Create Knowledge Base
                </Button>
              }
            />
          ) : null}

          {knowledgeBases.length > 0 && filteredKbs.length === 0 ? (
            <EmptyState
              icon={<Search className="h-5 w-5" aria-hidden="true" />}
              title="No matching knowledge bases"
              description={`No loaded knowledge base matches "${searchQuery.trim()}".`}
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setSearchQuery('')}
                >
                  Clear filter
                </Button>
              }
            />
          ) : null}

          {filteredKbs.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredKbs.map((kb) => {
                const hasDocs = kb.documentCount > 0;
                const menuOpen = openMenuKbId === kb.id;
                const isCopied = copiedKbId === kb.id;
                return (
                  <Card
                    key={kb.id}
                    variant="interactive"
                    onClick={() => navigate(`/knowledge-bases/${kb.id}`)}
                    className="group relative flex flex-col justify-between cursor-pointer hover:border-[#C7D2FE]"
                  >
                    <CardContent className="p-4 space-y-3.5 flex-1">
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#DDD6FE] bg-[#EDE9FE] text-[#635BDB]">
                            <Database className="h-4 w-4" aria-hidden="true" />
                          </div>
                          <div className="min-w-0 pt-0.5">
                            <h2 className="text-sm font-semibold text-[#1E293B] truncate">
                              <Link
                                to={`/knowledge-bases/${kb.id}`}
                                onClick={(e) => e.stopPropagation()}
                                className="hover:text-[#5145CD] focus-visible:outline-none focus-visible:underline"
                              >
                                {kb.name}
                              </Link>
                            </h2>
                            <span
                              className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[10px] font-medium ${hasDocs
                                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                                  : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]'
                                }`}
                            >
                              {hasDocs ? 'Indexed' : 'Empty'}
                            </span>
                          </div>
                        </div>

                        <div
                          className="relative shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            aria-label={`Actions for ${kb.name}`}
                            aria-expanded={menuOpen}
                            aria-haspopup="menu"
                            onClick={() =>
                              setOpenMenuKbId((prev) => (prev === kb.id ? null : kb.id))
                            }
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[#64748B] hover:border-[#E2E8F0] hover:bg-[#F8FAFC] hover:text-[#1E293B] cursor-pointer"
                          >
                            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                          </button>

                          {menuOpen ? (
                            <div
                              role="menu"
                              aria-label={`${kb.name} actions`}
                              className="absolute right-0 top-full mt-1 z-30 w-44 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-1 shadow-[0_12px_28px_rgba(15,23,42,0.12)]"
                            >
                              <Link
                                role="menuitem"
                                to={`/knowledge-bases/${kb.id}`}
                                onClick={() => setOpenMenuKbId(null)}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#1E293B] hover:bg-[#F8FAFC]"
                              >
                                <ArrowUpRight className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
                                <span>Open Workspace</span>
                              </Link>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                                    void navigator.clipboard.writeText(kb.id);
                                  }
                                  setCopiedKbId(kb.id);
                                  setOpenMenuKbId(null);
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-[#475569] hover:bg-[#F8FAFC] cursor-pointer text-left"
                              >
                                {isCopied ? (
                                  <Check className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
                                )}
                                <span>{isCopied ? 'ID Copied' : 'Copy KB ID'}</span>
                              </button>
                              <div className="my-1 border-t border-[#E2E8F0]" />
                              <button
                                type="button"
                                role="menuitem"
                                aria-label={`Delete ${kb.name}`}
                                onClick={() => {
                                  setOpenMenuKbId(null);
                                  deleteMutation.reset();
                                  setDeleteTarget(kb);
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#BE123C] hover:bg-[#FFF1F2] cursor-pointer text-left"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Delete</span>
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </div>

                      <p className="text-xs text-[#475569] line-clamp-2 min-h-[2.25rem] leading-relaxed">
                        {kb.description || 'Open to upload PDF or TXT files for Search & RAG.'}
                      </p>

                      <div className="grid grid-cols-2 gap-2.5 text-xs">
                        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                          <div className="text-[11px] text-[#64748B] flex items-center gap-1">
                            <FileText className="h-3 w-3 text-[#0284C7]" aria-hidden="true" />
                            <span>Documents</span>
                          </div>
                          <div className="mt-0.5 font-mono text-base font-semibold text-[#1E293B] tabular-nums">
                            {kb.documentCount.toLocaleString()}
                          </div>
                        </div>

                        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                          <div className="text-[11px] text-[#64748B]">Text Segments</div>
                          <div className="mt-0.5 font-mono text-base font-semibold text-[#1E293B] tabular-nums">
                            {kb.chunkCount.toLocaleString()}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-[#64748B]">
                        <span>Updated {formatTimestamp(kb.updatedAt)}</span>
                        <span className="inline-flex items-center gap-1 font-medium text-[#635BDB] group-hover:translate-x-0.5 transition-transform">
                          <span>Open</span>
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      <CreateKnowledgeBaseModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(created) => {
          setBanner({
            message: `Knowledge base "${created.name}" created.`,
            createdId: created.id,
          });
        }}
      />

      <DeleteConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleteMutation.isPending) {
            deleteMutation.reset();
            setDeleteTarget(null);
          }
        }}
        onConfirm={handleConfirmDelete}
        isDeleting={deleteMutation.isPending}
        error={deleteMutation.error}
        title="Delete Knowledge Base?"
        targetName={deleteTarget?.name ?? ''}
        consequences={`Deleting this knowledge base permanently removes ${deleteTarget?.documentCount ?? 0} document(s) and ${deleteTarget?.chunkCount ?? 0} indexed text segment(s) from database search and Q&A. Historical execution logs remain preserved.`}
        confirmLabel="Delete Knowledge Base"
      />
    </div>
  );
}

export default KnowledgeBasesPage;
