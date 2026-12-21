import { useState } from 'react';
import {
  ArrowLeft,
  Bot,
  ChevronDown,
  ChevronRight,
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
  const [detailsOpen, setDetailsOpen] = useState(false);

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
          {/* Knowledge Base Bento Summary & Quick Reuse */}
          <div className="grid gap-4 lg:grid-cols-12">
            <Card variant="elevated" className="lg:col-span-8">
              <CardContent className="p-4 flex flex-col justify-between gap-3.5 h-full">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-[#475569]">
                    <span className="text-[#64748B]">Updated </span>
                    <span className="font-medium text-[#1E293B]">
                      {formatFullDateTime(kb.updatedAt)}
                    </span>
                  </div>

                  <button
                    type="button"
                    aria-expanded={detailsOpen}
                    onClick={() => setDetailsOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-[11px] font-medium text-[#475569] hover:text-[#1E293B] cursor-pointer"
                  >
                    {detailsOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Technical Details</span>
                  </button>
                </div>

                {detailsOpen ? (
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[#64748B]">ID:</span>
                      <code className="font-mono text-[11px] text-[#1E293B] truncate">{kb.id}</code>
                      <CopyButton value={kb.id} label="Copy" />
                    </div>
                    <div className="text-[#64748B]">
                      Created <span className="text-[#334155] font-medium">{formatFullDateTime(kb.createdAt)}</span>
                    </div>
                  </div>
                ) : null}

                <div className="pt-3 border-t border-[#E2E8F0] flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="text-xs text-[#64748B]">
                    <span className="font-semibold text-[#1E293B]">Use This Knowledge Base In:</span>{' '}
                    Pre-select without auto-running
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/agents?kbId=${encodeURIComponent(kb.id)}`}
                      className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                    >
                      <Bot className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
                      <span>Use in AI Agent</span>
                    </Link>
                    <Link
                      to={`/agents?tab=multi-agent&kbId=${encodeURIComponent(kb.id)}`}
                      className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                    >
                      <Users className="h-3.5 w-3.5 text-[#0284C7]" aria-hidden="true" />
                      <span>Use in Multi-Agent Team</span>
                    </Link>
                    <Link
                      to={`/workflows?kbId=${encodeURIComponent(kb.id)}`}
                      className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                    >
                      <Workflow className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                      <span>Use in Workflow Studio</span>
                    </Link>
                  </div>
                </div>
              </CardContent>
            </Card>

            <div className="lg:col-span-4 grid grid-cols-2 gap-3">
              <Card variant="elevated">
                <CardContent className="p-4 flex flex-col justify-between h-full">
                  <span className="text-xs font-medium text-[#64748B]">Documents</span>
                  <div className="mt-2 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
                    {kb.documentCount.toLocaleString()}
                  </div>
                  <span className="text-[11px] text-[#64748B]">
                    {kb.documentCount === 1 ? 'Indexed file' : 'Indexed files'}
                  </span>
                </CardContent>
              </Card>

              <Card variant="elevated">
                <CardContent className="p-4 flex flex-col justify-between h-full">
                  <span className="text-xs font-medium text-[#64748B]">Text Segments</span>
                  <div className="mt-2 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
                    {kb.chunkCount.toLocaleString()}
                  </div>
                  <span className="text-[11px] text-[#64748B]">
                    {kb.chunkCount === 1 ? 'Vector passage' : 'Vector passages'}
                  </span>
                </CardContent>
              </Card>
            </div>
          </div>

          {/* Accessible Segmented Tabs */}
          <div className="overflow-x-auto">
            <div
              role="tablist"
              aria-label="Knowledge base workspace views"
              className="inline-flex items-center gap-1 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-1 shadow-[0_1px_2px_rgba(15,23,42,0.03)] min-w-max"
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
                    className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      selected
                        ? 'bg-[#EDE9FE] text-[#5145CD] shadow-xs font-semibold'
                        : 'text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#1E293B]'
                    }`}
                  >
                    <Icon
                      className={`h-3.5 w-3.5 ${selected ? 'text-[#635BDB]' : 'text-[#64748B]'}`}
                      aria-hidden="true"
                    />
                    <span>{tab.label}</span>
                    {tab.id === 'documents' ? (
                      <span
                        className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] ${
                          selected
                            ? 'bg-[#FFFFFF] text-[#5145CD]'
                            : 'bg-[#F0F2F8] text-[#475569]'
                        }`}
                      >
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
