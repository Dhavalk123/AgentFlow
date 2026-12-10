import { Activity, ArrowUpRight, Eye } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  formatDuration,
  formatOperationName,
  formatTimestamp,
  getExecutionStatusInfo,
  getExecutionTypeInfo,
} from '../../lib/executionUtils';
import type { ExecutionSummarySchema } from '../../types/api';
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
            <Activity className="h-4 w-4 text-[#818cf8]" aria-hidden="true" />
            <span>Recent Activity</span>
          </CardTitle>
          <CardDescription>
            Latest 10 AI runs and workflows across your workspace.
          </CardDescription>
        </div>

        <Link
          to="/executions"
          className={buttonStyles({ variant: 'secondary', size: 'sm' })}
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
              icon={<Activity className="h-5 w-5" aria-hidden="true" />}
              title="No activity recorded yet"
              description="Once you run AI tools, ask documents, launch agents, or execute workflows, recent runs will appear here."
            />
          </div>
        ) : null}

        {items.length > 0 ? (
          <>
            {/* Desktop Table */}
            <div className="hidden xl:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[rgba(148,163,184,0.14)] text-[#94a3b8] bg-[#0b1120]/40">
                    <th className="py-2.5 px-4 font-medium">Operation</th>
                    <th className="py-2.5 px-3 font-medium">Module</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium">AI Model</th>
                    <th className="py-2.5 px-3 font-medium text-right">Time Taken</th>
                    <th className="py-2.5 px-3 font-medium">Created</th>
                    <th className="py-2.5 px-4 font-medium text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[rgba(148,163,184,0.1)]">
                  {items.map((item) => {
                    const typeInfo = getExecutionTypeInfo(item.executionType);
                    const statusInfo = getExecutionStatusInfo(item.status);

                    return (
                      <tr
                        key={item.id}
                        className="hover:bg-[rgba(148,163,184,0.05)] transition-colors"
                      >
                        <td className="py-2.5 px-4 font-medium text-[#f1f5f9] max-w-[220px] truncate">
                          {formatOperationName(item.operationName)}
                        </td>
                        <td className="py-2.5 px-3 text-[#cbd5e1] whitespace-nowrap">
                          {typeInfo.label}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <StatusIndicator
                            status={statusInfo.tone}
                            label={statusInfo.label}
                          />
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#94a3b8] whitespace-nowrap">
                          {item.model ?? '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[#cbd5e1] text-right whitespace-nowrap tabular-nums">
                          {formatDuration(item.durationMs)}
                        </td>
                        <td className="py-2.5 px-3 text-[#94a3b8] whitespace-nowrap">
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
            <div className="xl:hidden divide-y divide-[rgba(148,163,184,0.12)]">
              {items.map((item) => {
                const typeInfo = getExecutionTypeInfo(item.executionType);
                const statusInfo = getExecutionStatusInfo(item.status);

                return (
                  <div key={item.id} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#f1f5f9] truncate">
                          {formatOperationName(item.operationName)}
                        </div>
                        <div className="text-[11px] text-[#94a3b8] mt-0.5">
                          {typeInfo.label} · {formatTimestamp(item.createdAt)}
                        </div>
                      </div>
                      <StatusIndicator
                        status={statusInfo.tone}
                        label={statusInfo.label}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#94a3b8]">
                      <span>
                        Model:{' '}
                        <code className="font-mono text-[#cbd5e1]">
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
