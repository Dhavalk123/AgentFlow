import { useMemo, useState } from 'react';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Eye,
  FilterX,
  RefreshCw,
} from 'lucide-react';
import { ExecutionDetailDrawer } from '../components/executions/ExecutionDetailDrawer';
import { FriendlyErrorCard } from '../components/shared/FriendlyErrorCard';
import {
  Button,
  Card,
  CardContent,
  EmptyState,
  InfoHelp,
  Input,
  LoadingSpinner,
  PageHeader,
  Select,
  Skeleton,
  StatusIndicator,
} from '../components/ui';
import { useExecutionsList, useExecutionStats } from '../hooks/useExecutions';
import { useKnowledgeBases } from '../hooks/useKnowledgeBases';
import {
  computePaginationInfo,
  countActiveExecutionFilters,
  EXECUTION_STATUS_META,
  EXECUTION_TYPE_META,
  type ExecutionFilterState,
  formatDuration,
  formatOperationName,
  formatTimestamp,
  getExecutionStatusInfo,
  getExecutionTypeInfo,
  INITIAL_EXECUTION_FILTERS,
  resolveKnowledgeBaseName,
  serializeExecutionFilterParams,
  validateDateRange,
} from '../lib/executionUtils';
import type { ExecutionStatus, ExecutionType } from '../types/api';

const PAGE_SIZE_OPTIONS = [
  { value: '10', label: '10 per page' },
  { value: '20', label: '20 per page' },
  { value: '50', label: '50 per page' },
  { value: '100', label: '100 per page' },
];

const EXECUTION_TYPE_OPTIONS = (Object.keys(EXECUTION_TYPE_META) as ExecutionType[]).map(
  (key) => ({
    value: key,
    label: EXECUTION_TYPE_META[key].label,
  }),
);

const EXECUTION_STATUS_OPTIONS = (
  Object.keys(EXECUTION_STATUS_META) as ExecutionStatus[]
).map((key) => ({
  value: key,
  label: EXECUTION_STATUS_META[key].label,
}));

export function ExecutionsPage() {
  const [filters, setFilters] = useState<ExecutionFilterState>(INITIAL_EXECUTION_FILTERS);
  const [limit, setLimit] = useState<number>(20);
  const [offset, setOffset] = useState<number>(0);
  const [selectedExecutionId, setSelectedExecutionId] = useState<string | null>(null);

  const dateRangeError = validateDateRange(filters.fromDate, filters.toDate);
  const activeFilterCount = countActiveExecutionFilters(filters);

  const queryParams = useMemo(
    () => serializeExecutionFilterParams(filters, { limit, offset }),
    [filters, limit, offset],
  );
  const statsFilterParams = useMemo(
    () => serializeExecutionFilterParams(filters),
    [filters],
  );

  const listQuery = useExecutionsList(queryParams, { enabled: !dateRangeError });
  const statsQuery = useExecutionStats(statsFilterParams, { enabled: !dateRangeError });
  const kbQuery = useKnowledgeBases();

  const kbOptions = useMemo(
    () =>
      kbQuery.knowledgeBases.map((kb) => ({
        value: kb.id,
        label: `${kb.name} (${kb.documentCount} docs)`,
      })),
    [kbQuery.knowledgeBases],
  );

  const executions = listQuery.data?.executions ?? [];
  const total = listQuery.data?.total ?? 0;
  const pagination = computePaginationInfo(total, limit, offset);

  const updateFilter = (key: keyof ExecutionFilterState, value: string) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setOffset(0);
  };

  const handleClearFilters = () => {
    setFilters(INITIAL_EXECUTION_FILTERS);
    setOffset(0);
  };

  const handlePageSizeChange = (nextLimitRaw: string) => {
    const parsed = Number(nextLimitRaw);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 100) {
      setLimit(parsed);
      setOffset(0);
    }
  };

  const handlePrevPage = () => {
    setOffset((prev) => Math.max(0, prev - limit));
  };

  const handleNextPage = () => {
    if (pagination.hasNext) {
      setOffset((prev) => Math.min(10_000, prev + limit));
    }
  };

  const handleManualRefresh = () => {
    void listQuery.refetch();
    void statsQuery.refetch();
    void kbQuery.refetch();
  };

  const isBackgroundRefreshing =
    (listQuery.isFetching && !listQuery.isPending) ||
    (statsQuery.isFetching && !statsQuery.isPending);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Activity History"
        description="Search and inspect AI tool calls, document Q&A, agents, teams, and workflows across your workspace."
        badge={
          activeFilterCount > 0 ? (
            <StatusIndicator
              status="accent"
              label={`${activeFilterCount} active ${activeFilterCount === 1 ? 'filter' : 'filters'}`}
              showDot={false}
            />
          ) : null
        }
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            {isBackgroundRefreshing ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-[#64748B]">
                <LoadingSpinner size="sm" label="Refreshing activity" />
                <span>Refreshing…</span>
              </span>
            ) : listQuery.dataUpdatedAt > 0 ? (
              <span className="text-xs text-[#64748B]">
                Refreshed{' '}
                {formatTimestamp(new Date(listQuery.dataUpdatedAt).toISOString())}
              </span>
            ) : null}

            <Button
              variant="secondary"
              size="sm"
              loading={listQuery.isFetching}
              onClick={handleManualRefresh}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Refresh
            </Button>
          </div>
        }
      />

      {/* Compact Filtered Summary Strip */}
      {statsQuery.data ? (
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4 text-xs">
          <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <span className="text-[#64748B]">Matching Activity</span>
            <div className="mt-0.5 font-mono text-base font-semibold text-[#1E293B] tabular-nums">
              {statsQuery.data.totalExecutions.toLocaleString()}
            </div>
          </div>
          <div className="rounded-xl border border-[#A7F3D0] bg-[#D1FAE5]/55 px-3.5 py-2.5">
            <span className="text-[#065F46]">Completed</span>
            <div className="mt-0.5 font-mono text-base font-semibold text-[#059669] tabular-nums">
              {statsQuery.data.successfulExecutions.toLocaleString()}
            </div>
          </div>
          <div className="rounded-xl border border-[#FECDD3] bg-[#FFE4E6]/55 px-3.5 py-2.5">
            <span className="text-[#9F1239]">Failed / Timed Out / Limit</span>
            <div className="mt-0.5 font-mono text-base font-semibold text-[#E11D48] tabular-nums">
              {statsQuery.data.failedExecutions.toLocaleString()}
            </div>
          </div>
          <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <span className="text-[#64748B]">Average Time Taken</span>
            <div className="mt-0.5 font-mono text-base font-semibold text-[#1E293B] tabular-nums">
              {formatDuration(statsQuery.data.averageDurationMs)}
            </div>
          </div>
        </div>
      ) : null}

      {/* Filter Bar */}
      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
              <span>Filter Activity</span>
              <InfoHelp topicId="filteringPagination" />
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
            <Select
              label="Feature / Type"
              value={filters.executionType}
              placeholder="All types"
              options={EXECUTION_TYPE_OPTIONS}
              onChange={(e) => updateFilter('executionType', e.target.value)}
            />

            <Select
              label="Outcome Status"
              value={filters.status}
              placeholder="All statuses"
              options={EXECUTION_STATUS_OPTIONS}
              onChange={(e) => updateFilter('status', e.target.value)}
            />

            <Select
              label="Knowledge Base"
              value={filters.knowledgeBaseId}
              placeholder="All knowledge bases"
              options={kbOptions}
              disabled={kbQuery.isError}
              onChange={(e) => updateFilter('knowledgeBaseId', e.target.value)}
            />

            <Input
              type="date"
              label="From Date"
              value={filters.fromDate}
              error={dateRangeError ?? undefined}
              onChange={(e) => updateFilter('fromDate', e.target.value)}
            />

            <Input
              type="date"
              label="To Date"
              value={filters.toDate}
              onChange={(e) => updateFilter('toDate', e.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-[#64748B]">
              Date filters use your local calendar day boundaries converted to UTC on search.
            </span>

            {activeFilterCount > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleClearFilters}
                leftIcon={<FilterX className="h-3.5 w-3.5" />}
              >
                Clear all filters
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* Main Results Table / Cards */}
      <Card>
        <CardContent className="p-0">
          {listQuery.isPending && !listQuery.data ? (
            <div className="p-4 space-y-2.5">
              {Array.from({ length: 6 }).map((_, idx) => (
                <Skeleton key={idx} className="h-12 w-full" />
              ))}
            </div>
          ) : null}

          {listQuery.isError && !listQuery.data ? (
            <div className="p-4">
              <FriendlyErrorCard
                error={listQuery.error}
                resourceLabel="Activity history"
                onRetry={() => {
                  void listQuery.refetch();
                }}
              />
            </div>
          ) : null}

          {listQuery.isError && listQuery.data ? (
            <div className="p-4 border-b border-[#E2E8F0]">
              <FriendlyErrorCard
                error={listQuery.error}
                resourceLabel="Latest activity update"
                onRetry={() => {
                  void listQuery.refetch();
                }}
              />
            </div>
          ) : null}

          {!listQuery.isPending && !listQuery.isError && executions.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Activity className="h-5 w-5" aria-hidden="true" />}
                title={
                  offset > 0 && total > 0
                    ? 'No results on this page'
                    : activeFilterCount > 0
                      ? 'No matching activity found'
                      : 'No execution activity yet'
                }
                description={
                  offset > 0 && total > 0
                    ? `Current page offset (${offset}) is beyond the ${total} matching records.`
                    : activeFilterCount > 0
                      ? 'Try widening your date range or clearing active filters.'
                      : 'Runs from AI tools, RAG queries, agents, teams, and workflows will appear here automatically.'
                }
                action={
                  offset > 0 && total > 0 ? (
                    <Button variant="secondary" size="sm" onClick={() => setOffset(0)}>
                      Return to page 1
                    </Button>
                  ) : activeFilterCount > 0 ? (
                    <Button variant="secondary" size="sm" onClick={handleClearFilters}>
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : null}

          {executions.length > 0 ? (
            <>
              {/* Desktop Table */}
              <div className="hidden xl:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[#64748B] bg-[#F8FAFC]">
                      <th className="py-3 px-4 font-medium">Operation</th>
                      <th className="py-3 px-3 font-medium">Feature</th>
                      <th className="py-3 px-3 font-medium">Status</th>
                      <th className="py-3 px-3 font-medium">AI Model</th>
                      <th className="py-3 px-3 font-medium">Knowledge Base</th>
                      <th className="py-3 px-3 font-medium text-right">Time Taken</th>
                      <th className="py-3 px-3 font-medium">Created</th>
                      <th className="py-3 px-4 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {executions.map((item) => {
                      const typeInfo = getExecutionTypeInfo(item.executionType);
                      const statusInfo = getExecutionStatusInfo(item.status);
                      const kbRes = resolveKnowledgeBaseName(
                        item.knowledgeBaseId,
                        kbQuery.knowledgeBaseMap,
                        kbQuery.isPending,
                      );

                      return (
                        <tr
                          key={item.id}
                          className="hover:bg-[#F8FAFC] transition-colors"
                        >
                          <td className="py-3 px-4 font-medium text-[#1E293B] max-w-[210px] truncate">
                            {formatOperationName(item.operationName)}
                          </td>
                          <td className="py-3 px-3 text-[#475569] whitespace-nowrap">
                            {typeInfo.label}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <StatusIndicator
                              status={statusInfo.tone}
                              label={statusInfo.label}
                            />
                          </td>
                          <td className="py-3 px-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                            {item.model ?? '—'}
                          </td>
                          <td
                            className={`py-3 px-3 max-w-[170px] truncate ${
                              kbRes.isDeletedOrMissing ? 'text-[#B45309] font-medium' : 'text-[#475569]'
                            }`}
                          >
                            {kbRes.label}
                          </td>
                          <td className="py-3 px-3 font-mono text-[#334155] text-right whitespace-nowrap tabular-nums">
                            {formatDuration(item.durationMs)}
                          </td>
                          <td className="py-3 px-3 text-[#64748B] whitespace-nowrap">
                            {formatTimestamp(item.createdAt)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setSelectedExecutionId(item.id)}
                              aria-label={`Inspect ${formatOperationName(item.operationName)}`}
                              leftIcon={<Eye className="h-3.5 w-3.5" />}
                            >
                              Inspect
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile / Narrow-Viewport Stacked Cards */}
              <div className="xl:hidden divide-y divide-[#E2E8F0]">
                {executions.map((item) => {
                  const typeInfo = getExecutionTypeInfo(item.executionType);
                  const statusInfo = getExecutionStatusInfo(item.status);
                  const kbRes = resolveKnowledgeBaseName(
                    item.knowledgeBaseId,
                    kbQuery.knowledgeBaseMap,
                    kbQuery.isPending,
                  );

                  return (
                    <div key={item.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#1E293B] truncate">
                            {formatOperationName(item.operationName)}
                          </div>
                          <div className="text-xs text-[#64748B] mt-0.5">
                            {typeInfo.label} · {formatTimestamp(item.createdAt)}
                          </div>
                        </div>
                        <StatusIndicator
                          status={statusInfo.tone}
                          label={statusInfo.label}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs text-[#64748B]">
                        <div className="truncate">
                          Model:{' '}
                          <code className="font-mono text-[#334155]">
                            {item.model ?? '—'}
                          </code>
                        </div>
                        <div className="text-right font-mono text-[#334155]">
                          {formatDuration(item.durationMs)}
                        </div>
                        {item.knowledgeBaseId ? (
                          <div
                            className={`col-span-2 truncate ${
                              kbRes.isDeletedOrMissing ? 'text-[#B45309] font-medium' : 'text-[#475569]'
                            }`}
                          >
                            KB: {kbRes.label}
                          </div>
                        ) : null}
                      </div>

                      <div className="flex justify-end pt-1">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setSelectedExecutionId(item.id)}
                          leftIcon={<Eye className="h-3.5 w-3.5" />}
                        >
                          Inspect Details
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}

          {/* Pagination Footer */}
          {listQuery.data ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between px-4 py-3 border-t border-[#E2E8F0] bg-[#F8FAFC] text-xs rounded-b-2xl">
              <div className="text-[#64748B]">
                {total > 0 ? (
                  <>
                    Showing{' '}
                    <span className="font-mono font-medium text-[#1E293B]">
                      {pagination.rangeStart}–{pagination.rangeEnd}
                    </span>{' '}
                    of <span className="font-mono font-medium text-[#1E293B]">{total.toLocaleString()}</span>{' '}
                    results
                  </>
                ) : (
                  'Showing 0 of 0 results'
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="w-36">
                  <Select
                    aria-label="Results per page"
                    value={String(limit)}
                    options={PAGE_SIZE_OPTIONS}
                    onChange={(e) => handlePageSizeChange(e.target.value)}
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!pagination.hasPrev}
                    onClick={handlePrevPage}
                    leftIcon={<ChevronLeft className="h-3.5 w-3.5" />}
                  >
                    Previous
                  </Button>
                  <span className="px-2 font-mono text-[#475569]">
                    Page {pagination.currentPage} / {pagination.totalPages}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!pagination.hasNext}
                    onClick={handleNextPage}
                    rightIcon={<ChevronRight className="h-3.5 w-3.5" />}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <ExecutionDetailDrawer
        executionId={selectedExecutionId}
        onClose={() => setSelectedExecutionId(null)}
        knowledgeBaseMap={kbQuery.knowledgeBaseMap}
        isKbLoading={kbQuery.isPending}
      />
    </div>
  );
}

export default ExecutionsPage;
