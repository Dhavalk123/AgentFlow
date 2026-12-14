import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Database,
  FileText,
  HelpCircle,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { CreateKnowledgeBaseModal } from '../components/knowledge-bases/CreateKnowledgeBaseModal';
import { DeleteConfirmModal } from '../components/knowledge-bases/DeleteConfirmModal';
import { FriendlyErrorCard } from '../components/shared/FriendlyErrorCard';
import {
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardFooter,
  EmptyState,
  Input,
  LoadingSpinner,
  PageHeader,
  Skeleton,
  Tooltip,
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
            <span className="inline-flex items-center gap-1.5 text-xs text-[#94a3b8]">
              <LoadingSpinner size="sm" label="Refreshing knowledge bases" />
              <span>Refreshing…</span>
            </span>
          ) : dataUpdatedAt > 0 ? (
            <span className="text-xs text-[#64748b]">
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
          className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-[rgba(16,185,129,0.3)] bg-[rgba(16,185,129,0.08)] px-4 py-3 text-xs text-[#d1fae5]"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[#10b981] shrink-0" aria-hidden="true" />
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
              className="text-[#a7f3d0] hover:text-white cursor-pointer px-1"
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
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card variant="elevated">
            <CardContent className="p-4 space-y-1.5">
              <div className="text-xs text-[#94a3b8]">Knowledge Bases</div>
              <div className="font-mono text-2xl font-semibold text-[#f8fafc] tabular-nums">
                {totals.totalKnowledgeBases.toLocaleString()}
              </div>
              <p className="text-[11px] text-[#64748b]">Isolated document collections</p>
            </CardContent>
          </Card>

          <Card variant="elevated">
            <CardContent className="p-4 space-y-1.5">
              <div className="text-xs text-[#94a3b8]">Indexed Documents</div>
              <div className="font-mono text-2xl font-semibold text-[#f8fafc] tabular-nums">
                {totals.totalDocuments.toLocaleString()}
              </div>
              <p className="text-[11px] text-[#64748b]">PDF &amp; UTF-8 TXT files stored</p>
            </CardContent>
          </Card>

          <Card variant="elevated">
            <CardContent className="p-4 space-y-1.5">
              <div className="flex items-center gap-1 text-xs text-[#94a3b8]">
                <span>Indexed Text Segments</span>
                <Tooltip content="Technical name: document chunks. Files are split into overlapping text segments with 3072-dimension vector embeddings.">
                  <button
                    type="button"
                    aria-label="What are indexed text segments"
                    className="text-[#64748b] hover:text-[#cbd5e1] cursor-help"
                  >
                    <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </Tooltip>
              </div>
              <div className="font-mono text-2xl font-semibold text-[#f8fafc] tabular-nums">
                {totals.totalChunks.toLocaleString()}
              </div>
              <p className="text-[11px] text-[#64748b]">Searchable vector passages</p>
            </CardContent>
          </Card>

          <Card variant="elevated">
            <CardContent className="p-4 space-y-1.5">
              <div className="text-xs text-[#94a3b8]">Latest Update</div>
              <div className="text-sm font-medium text-[#f8fafc] pt-1">
                {latestUpdatedIso ? formatTimestamp(latestUpdatedIso) : '—'}
              </div>
              <p className="text-[11px] text-[#64748b]">
                {latestUpdatedIso ? 'Most recent KB activity' : 'No collections yet'}
              </p>
            </CardContent>
          </Card>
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
              <span className="text-xs text-[#64748b]">
                Showing {filteredKbs.length} of {knowledgeBases.length} loaded knowledge{' '}
                {knowledgeBases.length === 1 ? 'base' : 'bases'} (client-side filter)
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
              {filteredKbs.map((kb) => (
                <Card key={kb.id} variant="elevated" className="flex flex-col justify-between">
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[rgba(129,140,248,0.3)] bg-[rgba(129,140,248,0.12)] text-[#818cf8]">
                          <Database className="h-4 w-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <h2 className="text-sm font-semibold text-[#f8fafc] truncate">
                            {kb.name}
                          </h2>
                          <code className="block font-mono text-[10px] text-[#64748b] truncate">
                            {kb.id}
                          </code>
                        </div>
                      </div>
                    </div>

                    <p className="text-xs text-[#94a3b8] line-clamp-2 min-h-[2.25rem]">
                      {kb.description || 'No description provided.'}
                    </p>

                    <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-2.5 py-2">
                        <div className="text-[11px] text-[#94a3b8] flex items-center gap-1">
                          <FileText className="h-3 w-3" aria-hidden="true" />
                          <span>Documents</span>
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#f8fafc] tabular-nums">
                          {kb.documentCount.toLocaleString()}
                        </div>
                      </div>

                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-2.5 py-2">
                        <div className="text-[11px] text-[#94a3b8]">Text Segments</div>
                        <div className="mt-0.5 font-mono font-semibold text-[#f8fafc] tabular-nums">
                          {kb.chunkCount.toLocaleString()}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748b]">
                      <span>Created {formatTimestamp(kb.createdAt)}</span>
                      <span>Updated {formatTimestamp(kb.updatedAt)}</span>
                    </div>
                  </CardContent>

                  <CardFooter className="py-2.5 px-4">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Delete ${kb.name}`}
                      onClick={() => {
                        deleteMutation.reset();
                        setDeleteTarget(kb);
                      }}
                      leftIcon={<Trash2 className="h-3.5 w-3.5 text-[#f43f5e]" />}
                    >
                      Delete
                    </Button>

                    <Link
                      to={`/knowledge-bases/${kb.id}`}
                      className={buttonStyles({ variant: 'primary', size: 'sm' })}
                    >
                      <span>Open</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </CardFooter>
                </Card>
              ))}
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
