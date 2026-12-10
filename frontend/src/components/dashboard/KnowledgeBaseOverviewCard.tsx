import { ArrowUpRight, Database, FileStack, HelpCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useKnowledgeBases } from '../../hooks/useKnowledgeBases';
import {
  formatTimestamp,
  summarizeKnowledgeBases,
} from '../../lib/executionUtils';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import {
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Skeleton,
  Tooltip,
} from '../ui';

export function KnowledgeBaseOverviewCard() {
  const { knowledgeBases, isPending, isError, error, refetch } = useKnowledgeBases();
  const totals = summarizeKnowledgeBases(knowledgeBases);

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[#818cf8]" aria-hidden="true" />
            <span>Knowledge Bases</span>
          </CardTitle>
          <CardDescription>
            Document collections indexed for grounded Q&amp;A and agent research.
          </CardDescription>
        </div>

        <Link
          to="/knowledge-bases"
          className={buttonStyles({ variant: 'secondary', size: 'sm' })}
        >
          <span>Manage Knowledge Bases</span>
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </CardHeader>

      <CardContent className="space-y-4">
        {isPending && knowledgeBases.length === 0 ? (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
            <Skeleton className="h-24 w-full" />
          </div>
        ) : null}

        {isError && knowledgeBases.length === 0 ? (
          <FriendlyErrorCard
            error={error}
            resourceLabel="Knowledge bases"
            onRetry={() => {
              void refetch();
            }}
          />
        ) : null}

        {!isError && !(isPending && knowledgeBases.length === 0) ? (
          <>
            <div className="grid gap-3 grid-cols-1 sm:grid-cols-3">
              <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#131c31] px-3.5 py-2.5">
                <div className="text-xs text-[#94a3b8]">Knowledge Bases</div>
                <div className="mt-1 font-mono text-lg font-semibold text-[#f8fafc] tabular-nums">
                  {totals.totalKnowledgeBases.toLocaleString()}
                </div>
              </div>

              <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#131c31] px-3.5 py-2.5">
                <div className="text-xs text-[#94a3b8]">Documents Stored</div>
                <div className="mt-1 font-mono text-lg font-semibold text-[#f8fafc] tabular-nums">
                  {totals.totalDocuments.toLocaleString()}
                </div>
              </div>

              <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#131c31] px-3.5 py-2.5">
                <div className="flex items-center gap-1 text-xs text-[#94a3b8]">
                  <span>Indexed Passages</span>
                  <Tooltip content="Document chunks: smaller text segments stored with vector embeddings so AI can search relevant passages fast.">
                    <button
                      type="button"
                      aria-label="What are document chunks"
                      className="text-[#64748b] hover:text-[#cbd5e1] cursor-help"
                    >
                      <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-[#f8fafc] tabular-nums">
                  {totals.totalChunks.toLocaleString()}
                </div>
              </div>
            </div>

            {knowledgeBases.length === 0 ? (
              <EmptyState
                icon={<FileStack className="h-5 w-5" aria-hidden="true" />}
                title="No knowledge bases created yet"
                description="Create a knowledge base and upload PDF or TXT documents so AI tools and agents can ground answers in your files."
                action={
                  <Link
                    to="/knowledge-bases"
                    className={buttonStyles({ variant: 'primary', size: 'sm' })}
                  >
                    Go to Knowledge Bases
                  </Link>
                }
              />
            ) : (
              <div className="rounded-lg border border-[rgba(148,163,184,0.14)] divide-y divide-[rgba(148,163,184,0.1)] bg-[#0b1120]/50">
                {knowledgeBases.map((kb) => (
                  <div
                    key={kb.id}
                    className="px-3.5 py-2.5 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#f1f5f9] truncate">
                        {kb.name}
                      </div>
                      {kb.description ? (
                        <p className="text-[11px] text-[#94a3b8] truncate">
                          {kb.description}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#cbd5e1] shrink-0">
                      <span className="font-mono">
                        {kb.documentCount} {kb.documentCount === 1 ? 'doc' : 'docs'}
                      </span>
                      <span className="font-mono text-[#94a3b8]">
                        {kb.chunkCount} chunks
                      </span>
                      <span className="text-[#64748b]">
                        Updated {formatTimestamp(kb.updatedAt)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
