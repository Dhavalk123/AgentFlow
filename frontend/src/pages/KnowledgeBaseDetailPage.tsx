import { useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Database,
  FileText,
  MessageSquareText,
  RefreshCw,
  Search,
  Trash2,
  Users,
  Workflow,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AskDocumentsTab } from '../components/knowledge-bases/AskDocumentsTab';
import { DeleteConfirmModal } from '../components/knowledge-bases/DeleteConfirmModal';
import { DocumentsTab } from '../components/knowledge-bases/DocumentsTab';
import { SmartSearchTab } from '../components/knowledge-bases/SmartSearchTab';
import { FriendlyErrorCard } from '../components/shared/FriendlyErrorCard';
import {
  Button,
  buttonStyles,
  Card,
  CardContent,
  CopyButton,
  LoadingSpinner,
  PageHeader,
  Skeleton,
} from '../components/ui';
import {
  useDeleteKnowledgeBase,
  useKnowledgeBaseDetail,
} from '../hooks/useKnowledgeBases';
import { formatFullDateTime } from '../lib/executionUtils';

type DetailTabId = 'documents' | 'search' | 'ask';

const TAB_ITEMS: Array<{
  id: DetailTabId;
  label: string;
  icon: typeof FileText;
}> = [
  { id: 'documents', label: 'Documents', icon: FileText },
  { id: 'search', label: 'Smart Search', icon: Search },
  { id: 'ask', label: 'Ask Your Documents', icon: MessageSquareText },
];

function parseTab(raw: string | null): DetailTabId {
  if (raw === 'search' || raw === 'ask' || raw === 'documents') {
    return raw;
  }
  return 'documents';
}

export function KnowledgeBaseDetailPage() {
  const { knowledgeBaseId = '' } = useParams<{ knowledgeBaseId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const activeTab = parseTab(searchParams.get('tab'));
  const detailQuery = useKnowledgeBaseDetail(knowledgeBaseId);
  const deleteKbMutation = useDeleteKnowledgeBase();
  const [deleteOpen, setDeleteOpen] = useState(false);

  const kb = detailQuery.data;

  const handleSelectTab = (tab: DetailTabId) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', tab);
        return next;
      },
      { replace: true },
    );
  };

  const handleConfirmDeleteKb = async () => {
    if (!kb) {
      return;
    }
    try {
      await deleteKbMutation.mutateAsync(kb.id);
      setDeleteOpen(false);
      navigate('/knowledge-bases', { replace: true });
    } catch {
      // Displayed inside DeleteConfirmModal cleanly.
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={kb ? kb.name : 'Knowledge Base Workspace'}
        description={
          kb
            ? kb.description || 'Manage indexed documents, run Smart Search, and ask grounded questions.'
            : 'Loading knowledge base details…'
        }
        badge={
          detailQuery.isFetching && !detailQuery.isPending ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#64748B]">
              <LoadingSpinner size="sm" label="Refreshing knowledge base" />
              <span>Refreshing…</span>
            </span>
          ) : null
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/knowledge-bases"
              className={buttonStyles({ variant: 'secondary', size: 'sm' })}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>All Knowledge Bases</span>
            </Link>

            {kb ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={detailQuery.isFetching}
                  onClick={() => {
                    void detailQuery.refetch();
                  }}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                >
                  Refresh
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    deleteKbMutation.reset();
                    setDeleteOpen(true);
                  }}
                  leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                >
                  Delete
                </Button>
              </>
            ) : null}
          </div>
        }
      />

      {detailQuery.isPending && !kb ? (
        <div className="space-y-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-11 w-80" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : null}

      {detailQuery.isError && !kb ? (
        <div className="space-y-4">
          <FriendlyErrorCard
            error={detailQuery.error}
            resourceLabel="Knowledge base"
            onRetry={() => {
              void detailQuery.refetch();
            }}
          />
        </div>
      ) : null}

      {kb ? (
        <>
          {/* Knowledge Base Metadata Bar */}
          <Card variant="elevated">
            <CardContent className="p-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 text-xs">
              <div className="space-y-1">
                <div className="text-[#64748B] flex items-center gap-1.5">
                  <Database className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
                  <span>Knowledge Base ID</span>
                </div>
                <div className="flex items-center gap-2">
                  <code className="font-mono text-[11px] text-[#1E293B] truncate">
                    {kb.id}
                  </code>
                  <CopyButton value={kb.id} label="Copy" />
                </div>
              </div>

              <div>
                <div className="text-[#64748B]">Documents &amp; Text Segments</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#1E293B] tabular-nums">
                  {kb.documentCount.toLocaleString()}{' '}
                  <span className="font-sans text-xs font-normal text-[#64748B]">
                    {kb.documentCount === 1 ? 'doc' : 'docs'}
                  </span>{' '}
                  · {kb.chunkCount.toLocaleString()}{' '}
                  <span className="font-sans text-xs font-normal text-[#64748B]">
                    {kb.chunkCount === 1 ? 'segment' : 'segments'}
                  </span>
                </div>
              </div>

              <div>
                <div className="text-[#64748B]">Created</div>
                <div className="mt-1 text-[#334155]">{formatFullDateTime(kb.createdAt)}</div>
              </div>

              <div>
                <div className="text-[#64748B]">Last Updated</div>
                <div className="mt-1 text-[#334155]">{formatFullDateTime(kb.updatedAt)}</div>
              </div>
            </CardContent>
          </Card>

          {/* Cross-Feature Reuse Actions (zero auto-execution) */}
          <Card>
            <CardContent className="px-4 py-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs">
                <span className="font-semibold text-[#1E293B]">Use This Knowledge Base In:</span>{' '}
                <span className="text-[#64748B]">
                  Pre-select these documents in an agent, team, or workflow without running automatically.
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={`/agents?kbId=${encodeURIComponent(kb.id)}`}
                  className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                >
                  <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Use in AI Agent</span>
                </Link>
                <Link
                  to={`/agents?tab=multi-agent&kbId=${encodeURIComponent(kb.id)}`}
                  className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                >
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Use in Multi-Agent Team</span>
                </Link>
                <Link
                  to={`/workflows?kbId=${encodeURIComponent(kb.id)}`}
                  className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                >
                  <Workflow className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Use in Workflow Studio</span>
                </Link>
              </div>
            </CardContent>
          </Card>

          {/* Accessible Tabs */}
          <div className="border-b border-[#E2E8F0] overflow-x-auto">
            <div
              role="tablist"
              aria-label="Knowledge base workspace views"
              className="flex items-center gap-1 min-w-max"
            >
              {TAB_ITEMS.map((tab) => {
                const Icon = tab.icon;
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`kb-tab-${tab.id}`}
                    aria-selected={selected}
                    aria-controls={`kb-tabpanel-${tab.id}`}
                    onClick={() => handleSelectTab(tab.id)}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                      selected
                        ? 'border-[#635BDB] text-[#5145CD]'
                        : 'border-transparent text-[#64748B] hover:text-[#1E293B] hover:border-[#CBD5E1]'
                    }`}
                  >
                    <Icon
                      className={`h-3.5 w-3.5 ${selected ? 'text-[#635BDB]' : 'text-[#64748B]'}`}
                      aria-hidden="true"
                    />
                    <span>{tab.label}</span>
                    {tab.id === 'documents' ? (
                      <span className="rounded-md bg-[#F0F2F8] px-1.5 py-0.5 font-mono text-[10px] text-[#475569]">
                        {kb.documentCount}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            role="tabpanel"
            id={`kb-tabpanel-${activeTab}`}
            aria-labelledby={`kb-tab-${activeTab}`}
          >
            {activeTab === 'documents' ? (
              <DocumentsTab key={kb.id} kbId={kb.id} onNavigateTab={handleSelectTab} />
            ) : null}
            {activeTab === 'search' ? (
              <SmartSearchTab key={kb.id} kbId={kb.id} documentCount={kb.documentCount} />
            ) : null}
            {activeTab === 'ask' ? (
              <AskDocumentsTab key={kb.id} kbId={kb.id} documentCount={kb.documentCount} />
            ) : null}
          </div>

          <DeleteConfirmModal
            open={deleteOpen}
            onClose={() => {
              if (!deleteKbMutation.isPending) {
                deleteKbMutation.reset();
                setDeleteOpen(false);
              }
            }}
            onConfirm={handleConfirmDeleteKb}
            isDeleting={deleteKbMutation.isPending}
            error={deleteKbMutation.error}
            title="Delete Knowledge Base?"
            targetName={kb.name}
            consequences={`Deleting this knowledge base permanently removes ${kb.documentCount} document(s) and ${kb.chunkCount} indexed text segment(s). Historical execution logs remain preserved.`}
            confirmLabel="Delete Knowledge Base"
          />
        </>
      ) : null}
    </div>
  );
}

export default KnowledgeBaseDetailPage;
