import { useState } from 'react';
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
  const [hoveredStatusKey, setHoveredStatusKey] = useState<string | null>(null);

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

  const activeStatusRow =
    hoveredStatusKey !== null
      ? statusRows.find((r) => r.key === hoveredStatusKey) ?? null
      : null;

  return (
    <div className="grid gap-4 xl:grid-cols-12">
      {/* Horizontal Bar Chart: Executions by Feature */}
      <Card className="xl:col-span-7">
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#EDE9FE] text-[#635BDB]">
                <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span>Activity by Feature</span>
              <InfoHelp topicId="activityByType" />
            </CardTitle>
            <CardDescription>Volume across AI modules and workflows</CardDescription>
          </div>
        </CardHeader>

        <CardContent>
          {typeRows.length === 0 ? (
            <EmptyState
              icon={<BarChart3 className="h-5 w-5" aria-hidden="true" />}
              title="No feature activity yet"
              description="Run an AI tool, agent, or workflow to see distribution."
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
                          <span className="font-medium text-[#1E293B] truncate">
                            {row.label}
                          </span>
                        </Tooltip>
                      </div>
                      <div className="font-mono text-[11px] text-[#334155] shrink-0 tabular-nums">
                        {row.count.toLocaleString()}{' '}
                        <span className="text-[#64748B]">({row.percentage}%)</span>
                      </div>
                    </div>

                    <div className="h-2 w-full rounded-full bg-[#F0F2F8] overflow-hidden">
                      <div
                        className="h-full rounded-full motion-safe:transition-[width] duration-300"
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
      <Card className="xl:col-span-5">
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#D1FAE5] text-[#059669]">
                <PieChart className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span>Outcome Distribution</span>
              <InfoHelp topicId="activityByStatus" />
            </CardTitle>
            <CardDescription>Recorded execution outcomes across the workspace</CardDescription>
          </div>
        </CardHeader>

        <CardContent>
          {statusRows.length === 0 ? (
            <EmptyState
              icon={<PieChart className="h-5 w-5" aria-hidden="true" />}
              title="No execution outcomes yet"
              description="Outcome shares will appear once executions are recorded."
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
                    stroke="#F0F2F8"
                    strokeWidth="15"
                  />
                  {donutSegments.map((seg) => {
                    const isFocused = hoveredStatusKey === seg.key;
                    const isDimmed = hoveredStatusKey !== null && !isFocused;
                    return (
                      <circle
                        key={seg.key}
                        cx="70"
                        cy="70"
                        r={DONUT_RADIUS}
                        fill="none"
                        stroke={seg.color}
                        strokeWidth={isFocused ? '18' : '15'}
                        strokeDasharray={seg.dashArray}
                        strokeDashoffset={seg.dashOffset}
                        opacity={isDimmed ? 0.32 : 1}
                        className="motion-safe:transition-all duration-150 cursor-pointer"
                        onMouseEnter={() => setHoveredStatusKey(seg.key)}
                        onMouseLeave={() => setHoveredStatusKey(null)}
                      />
                    );
                  })}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-3">
                  <span className="font-mono text-xl font-semibold text-[#1E293B] tabular-nums">
                    {activeStatusRow
                      ? `${activeStatusRow.percentage}%`
                      : totalStatusCount.toLocaleString()}
                  </span>
                  <span className="text-[10px] uppercase tracking-wider text-[#64748B] truncate max-w-[76px]">
                    {activeStatusRow ? activeStatusRow.label : 'Total'}
                  </span>
                </div>
              </div>

              <ul className="flex-1 min-w-0 space-y-1.5" aria-label="Status distribution legend">
                {statusRows.map((row) => {
                  const isActive = hoveredStatusKey === row.key;
                  return (
                    <li
                      key={row.key}
                      onMouseEnter={() => setHoveredStatusKey(row.key)}
                      onMouseLeave={() => setHoveredStatusKey(null)}
                      className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-1.5 text-xs motion-safe:transition-colors ${
                        isActive
                          ? 'border-[#C7D2FE] bg-[#EDE9FE]/55'
                          : 'border-[#E2E8F0] bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: row.color }}
                          aria-hidden="true"
                        />
                        <span className="font-medium text-[#1E293B] truncate">
                          {row.label}
                        </span>
                      </div>
                      <div className="font-mono text-xs text-[#334155] shrink-0 tabular-nums">
                        {row.count.toLocaleString()}{' '}
                        <span className="text-[#64748B]">({row.percentage}%)</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
