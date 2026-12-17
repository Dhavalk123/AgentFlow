import { ArrowUpRight, Database, FileStack } from 'lucide-react';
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
  InfoHelp,
  Skeleton,
} from '../ui';

export function KnowledgeBaseOverviewCard() {
  const { knowledgeBases, isPending, isError, error, refetch } = useKnowledgeBases();
  const totals = summarizeKnowledgeBases(knowledgeBases);
  const maxChunks = knowledgeBases.reduce((m, kb) => Math.max(m, kb.chunkCount), 0);

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#DBEAFE] text-[#0284C7]">
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <span>Knowledge Bases</span>
            <InfoHelp topicId="kbStatsOverview" />
          </CardTitle>
          <CardDescription>Indexed collections for grounded Q&amp;A</CardDescription>
        </div>

        <Link
          to="/knowledge-bases"
          className={buttonStyles({ variant: 'ghost', size: 'sm' })}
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
            <div className="grid gap-3 grid-cols-3">
              <div className="rounded-xl border border-[#DDD6FE] bg-[#EDE9FE]/50 px-3 py-2.5">
                <div className="text-[11px] font-medium text-[#5145CD]">Knowledge Bases</div>
                <div className="mt-1 font-mono text-xl font-semibold text-[#1E293B] tabular-nums">
                  {totals.totalKnowledgeBases.toLocaleString()}
                </div>
              </div>

              <div className="rounded-xl border border-[#BFDBFE] bg-[#DBEAFE]/55 px-3 py-2.5">
                <div className="text-[11px] font-medium text-[#1E40AF]">Documents Stored</div>
                <div className="mt-1 font-mono text-xl font-semibold text-[#1E293B] tabular-nums">
                  {totals.totalDocuments.toLocaleString()}
                </div>
              </div>

              <div className="rounded-xl border border-[#A7F3D0] bg-[#D1FAE5]/55 px-3 py-2.5">
                <div className="flex items-center gap-1 text-[11px] font-medium text-[#065F46]">
                  <span className="truncate">Document Segments</span>
                  <InfoHelp topicId="documentChunks" ariaLabel="What are document segments" />
                </div>
                <div className="mt-1 font-mono text-xl font-semibold text-[#1E293B] tabular-nums">
                  {totals.totalChunks.toLocaleString()}
                </div>
              </div>
            </div>

            {knowledgeBases.length === 0 ? (
              <EmptyState
                icon={<FileStack className="h-4 w-4" aria-hidden="true" />}
                title="No knowledge bases created yet"
                description="Upload PDF or TXT files so AI tools and agents can answer from your docs."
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
              <div className="rounded-xl border border-[#E2E8F0] divide-y divide-[#E2E8F0] bg-[#FFFFFF] overflow-hidden">
                {knowledgeBases.slice(0, 6).map((kb) => {
                  const segPct =
                    maxChunks > 0 && kb.chunkCount > 0
                      ? Math.max(6, Math.round((kb.chunkCount / maxChunks) * 100))
                      : 0;
                  return (
                    <Link
                      key={kb.id}
                      to={`/knowledge-bases/${kb.id}`}
                      className="block px-3.5 py-2.5 hover:bg-[#F8FAFC] motion-safe:transition-colors space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#1E293B] truncate">
                            {kb.name}
                          </div>
                          {kb.description ? (
                            <p className="text-[11px] text-[#64748B] truncate">
                              {kb.description}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-3 text-[11px] text-[#475569] shrink-0">
                          <span className="font-mono">
                            {kb.documentCount} {kb.documentCount === 1 ? 'doc' : 'docs'}
                          </span>
                          <span className="font-mono font-medium text-[#0284C7]">
                            {kb.chunkCount} segs
                          </span>
                          <span className="hidden sm:inline text-[#64748B]">
                            {formatTimestamp(kb.updatedAt)}
                          </span>
                        </div>
                      </div>
                      {segPct > 0 ? (
                        <div className="h-1.5 w-full rounded-full bg-[#F0F2F8] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#0284C7] to-[#10B981]"
                            style={{ width: `${segPct}%` }}
                          />
                        </div>
                      ) : null}
                    </Link>
                  );
                })}
              </div>
            )}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
