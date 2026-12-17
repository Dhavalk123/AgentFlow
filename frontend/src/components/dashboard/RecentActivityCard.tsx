import {
  Activity,
  ArrowUpRight,
  BookOpenCheck,
  Bot,
  Braces,
  Eye,
  FileText,
  Sparkles,
  Users,
  Workflow,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  formatDuration,
  formatOperationName,
  formatTimestamp,
  getExecutionStatusInfo,
  getExecutionTypeInfo,
} from '../../lib/executionUtils';
import type { ExecutionSummarySchema, ExecutionType } from '../../types/api';

function getExecutionTypeIcon(type: ExecutionType) {
  switch (type) {
    case 'workflow':
      return Workflow;
    case 'agent':
      return Bot;
    case 'agent_team':
      return Users;
    case 'rag':
      return BookOpenCheck;
    case 'extraction':
      return Braces;
    case 'summarization':
      return FileText;
    case 'llm_generation':
    default:
      return Sparkles;
  }
}
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import {
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Skeleton,
  StatusIndicator,
} from '../ui';

export interface RecentActivityCardProps {
  executions: ExecutionSummarySchema[] | undefined;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
  onInspect: (executionId: string) => void;
}

export function RecentActivityCard({
  executions,
  isLoading,
  isError,
  error,
  onRetry,
  onInspect,
}: RecentActivityCardProps) {
  const items = executions ?? [];

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#EDE9FE] text-[#635BDB]">
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <span>Recent Activity</span>
          </CardTitle>
          <CardDescription>Latest 10 workspace executions</CardDescription>
        </div>

        <Link
          to="/executions"
          className={buttonStyles({ variant: 'ghost', size: 'sm' })}
        >
          <span>View All Activity</span>
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </CardHeader>

      <CardContent className="p-0">
        {isLoading && items.length === 0 ? (
          <div className="p-4 space-y-2.5">
            {Array.from({ length: 4 }).map((_, idx) => (
              <Skeleton key={idx} className="h-11 w-full" />
            ))}
          </div>
        ) : null}

        {isError && items.length === 0 ? (
          <div className="p-4">
            <FriendlyErrorCard
              error={error}
              resourceLabel="Recent activity"
              onRetry={onRetry}
            />
          </div>
        ) : null}

        {!isLoading && !isError && items.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={<Activity className="h-4 w-4" aria-hidden="true" />}
              title="No activity recorded yet"
              description="Runs from AI tools, documents, agents, and workflows will appear here."
            />
          </div>
        ) : null}

        {items.length > 0 ? (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[#64748B] bg-[#F8FAFC]">
                    <th className="py-2.5 px-4 font-medium">Operation</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium text-right">Time</th>
                    <th className="py-2.5 px-3 font-medium">Created</th>
                    <th className="py-2.5 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {items.map((item) => {
                    const typeInfo = getExecutionTypeInfo(item.executionType);
                    const statusInfo = getExecutionStatusInfo(item.status);
                    const TypeIcon = getExecutionTypeIcon(item.executionType);

                    return (
                      <tr
                        key={item.id}
                        className="hover:bg-[#F8FAFC] motion-safe:transition-colors"
                      >
                        <td className="py-2.5 px-4 max-w-[260px]">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F0F2F8]"
                              style={{ color: typeInfo.color }}
                            >
                              <TypeIcon className="h-3.5 w-3.5" aria-hidden="true" />
                            </span>
                            <div className="min-w-0">
                              <div className="font-medium text-[#1E293B] truncate">
                                {formatOperationName(item.operationName)}
                              </div>
                              <div className="text-[11px] text-[#64748B] truncate">
                                {typeInfo.label}
                                {item.model ? (
                                  <span className="font-mono text-[#64748B]">
                                    {' '}
                                    · {item.model}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <StatusIndicator
                            status={statusInfo.tone}
                            label={statusInfo.label}
                          />
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[#334155] text-right whitespace-nowrap tabular-nums">
                          {formatDuration(item.durationMs)}
                        </td>
                        <td className="py-2.5 px-3 text-[#64748B] whitespace-nowrap">
                          {formatTimestamp(item.createdAt)}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onInspect(item.id)}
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

            {/* Mobile / Narrow-Viewport Cards */}
            <div className="lg:hidden divide-y divide-[#E2E8F0]">
              {items.map((item) => {
                const typeInfo = getExecutionTypeInfo(item.executionType);
                const statusInfo = getExecutionStatusInfo(item.status);
                const TypeIcon = getExecutionTypeIcon(item.executionType);

                return (
                  <div key={item.id} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F0F2F8]"
                          style={{ color: typeInfo.color }}
                        >
                          <TypeIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#1E293B] truncate">
                            {formatOperationName(item.operationName)}
                          </div>
                          <div className="text-[11px] text-[#64748B] mt-0.5">
                            {typeInfo.label} · {formatTimestamp(item.createdAt)}
                          </div>
                        </div>
                      </div>
                      <StatusIndicator
                        status={statusInfo.tone}
                        label={statusInfo.label}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
                      <span>
                        <code className="font-mono text-[#334155]">
                          {item.model ?? '—'}
                        </code>{' '}
                        · {formatDuration(item.durationMs)}
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => onInspect(item.id)}
                        leftIcon={<Eye className="h-3 w-3" />}
                      >
                        Inspect
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
