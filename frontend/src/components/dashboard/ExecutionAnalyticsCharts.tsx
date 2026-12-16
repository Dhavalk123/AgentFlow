import { BarChart3, PieChart } from 'lucide-react';
import {
  buildStatusDistribution,
  buildTypeDistribution,
} from '../../lib/executionUtils';
import type { ExecutionStatsResponse } from '../../types/api';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  InfoHelp,
  Skeleton,
  Tooltip,
} from '../ui';

export interface ExecutionAnalyticsChartsProps {
  stats: ExecutionStatsResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
}

const DONUT_RADIUS = 50;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;

export function ExecutionAnalyticsCharts({
  stats,
  isLoading,
  isError,
  error,
  onRetry,
}: ExecutionAnalyticsChartsProps) {
  if (isLoading && !stats) {
    return (
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardContent className="p-4 space-y-3">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-40 w-full" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 space-y-3">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-40 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (isError && !stats) {
    return (
      <FriendlyErrorCard
        error={error}
        resourceLabel="Execution analytics"
        onRetry={onRetry}
      />
    );
  }

  if (!stats) {
    return null;
  }

  const typeRows = buildTypeDistribution(stats.countsByType);
  const statusRows = buildStatusDistribution(stats.countsByStatus);
  const maxTypeCount = typeRows.reduce((max, item) => Math.max(max, item.count), 0);
  const totalStatusCount = statusRows.reduce((sum, item) => sum + item.count, 0);

  let cumulativeOffset = 0;
  const donutSegments = statusRows.map((row) => {
    const fraction = totalStatusCount > 0 ? row.count / totalStatusCount : 0;
    const dashLength = fraction * DONUT_CIRCUMFERENCE;
    const offset = cumulativeOffset;
    cumulativeOffset += dashLength;
    return {
      ...row,
      dashArray: `${dashLength} ${DONUT_CIRCUMFERENCE}`,
      dashOffset: -offset,
    };
  });

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {/* Horizontal Bar Chart: Executions by Module */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-[#818cf8]" aria-hidden="true" />
              <span>Activity by Feature</span>
              <InfoHelp topicId="activityByType" />
            </CardTitle>
            <CardDescription>
              Execution volume split across AI modules (<code className="font-mono text-[11px]">countsByType</code>)
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent>
          {typeRows.length === 0 ? (
            <EmptyState
              icon={<BarChart3 className="h-5 w-5" aria-hidden="true" />}
              title="No feature activity yet"
              description="Run an AI tool, agent, or workflow to populate module distribution analytics."
            />
          ) : (
            <div
              role="img"
              aria-label={`Executions by feature across ${typeRows.length} categories`}
              className="space-y-3"
            >
              {typeRows.map((row) => {
                const barWidthPercent =
                  maxTypeCount > 0 ? Math.max(4, (row.count / maxTypeCount) * 100) : 0;
                return (
                  <div key={row.key} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: row.color }}
                          aria-hidden="true"
                        />
                        <Tooltip content={`Backend type: ${row.technicalName}`}>
                          <span className="font-medium text-[#e2e8f0] truncate">
                            {row.label}
                          </span>
                        </Tooltip>
                      </div>
                      <div className="font-mono text-[11px] text-[#cbd5e1] shrink-0 tabular-nums">
                        {row.count.toLocaleString()}{' '}
                        <span className="text-[#64748b]">({row.percentage}%)</span>
                      </div>
                    </div>

                    <div className="h-2 w-full rounded-full bg-[#131c31] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-[width] duration-300"
                        style={{
                          width: `${barWidthPercent}%`,
                          backgroundColor: row.color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Donut Chart + Legend: Execution Status Distribution */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <PieChart className="h-4 w-4 text-[#10b981]" aria-hidden="true" />
              <span>Outcome Distribution</span>
              <InfoHelp topicId="activityByStatus" />
            </CardTitle>
            <CardDescription>
              Breakdown by execution status (<code className="font-mono text-[11px]">countsByStatus</code>)
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent>
          {statusRows.length === 0 ? (
            <EmptyState
              icon={<PieChart className="h-5 w-5" aria-hidden="true" />}
              title="No execution outcomes yet"
              description="Status percentages will appear here once executions are recorded."
            />
          ) : (
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
              <div className="relative flex items-center justify-center shrink-0 mx-auto sm:mx-0">
                <svg
                  viewBox="0 0 140 140"
                  className="h-36 w-36 -rotate-90"
                  role="img"
                  aria-label={`Status distribution across ${totalStatusCount} total executions`}
                >
                  <circle
                    cx="70"
                    cy="70"
                    r={DONUT_RADIUS}
                    fill="none"
                    stroke="rgba(148, 163, 184, 0.14)"
                    strokeWidth="16"
                  />
                  {donutSegments.map((seg) => (
                    <circle
                      key={seg.key}
                      cx="70"
                      cy="70"
                      r={DONUT_RADIUS}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth="16"
                      strokeDasharray={seg.dashArray}
                      strokeDashoffset={seg.dashOffset}
                    />
                  ))}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                  <span className="font-mono text-xl font-semibold text-[#f8fafc] tabular-nums">
                    {totalStatusCount.toLocaleString()}
                  </span>
                  <span className="text-[10px] uppercase tracking-wider text-[#94a3b8]">
                    Total
                  </span>
                </div>
              </div>

              <ul className="flex-1 min-w-0 space-y-2" aria-label="Status distribution legend">
                {statusRows.map((row) => (
                  <li
                    key={row.key}
                    className="flex items-center justify-between gap-3 rounded-md border border-[rgba(148,163,184,0.12)] bg-[#131c31]/70 px-3 py-1.5 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: row.color }}
                        aria-hidden="true"
                      />
                      <span className="font-medium text-[#e2e8f0] truncate">
                        {row.label}
                      </span>
                      <span className="font-mono text-[10px] text-[#64748b] hidden 2xl:inline">
                        {row.technicalName}
                      </span>
                    </div>
                    <div className="font-mono text-xs text-[#cbd5e1] shrink-0 tabular-nums">
                      {row.count.toLocaleString()}{' '}
                      <span className="text-[#64748b]">({row.percentage}%)</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
