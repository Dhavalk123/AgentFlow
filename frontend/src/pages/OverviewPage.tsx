import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Bot,
  Database,
  FlaskConical,
  Plus,
  RefreshCw,
  Sparkles,
  Workflow,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { ActiveWorkflowRunsCard } from '../components/dashboard/ActiveWorkflowRunsCard';
import { DashboardKpis } from '../components/dashboard/DashboardKpis';
import { ExecutionAnalyticsCharts } from '../components/dashboard/ExecutionAnalyticsCharts';
import { KnowledgeBaseOverviewCard } from '../components/dashboard/KnowledgeBaseOverviewCard';
import { QuickStartActions } from '../components/dashboard/QuickStartActions';
import { RecentActivityCard } from '../components/dashboard/RecentActivityCard';
import { ExecutionDetailDrawer } from '../components/executions/ExecutionDetailDrawer';
import { FriendlyErrorCard } from '../components/shared/FriendlyErrorCard';
import {
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  LoadingSpinner,
  PageHeader,
} from '../components/ui';
import { useOptionalAuth } from '../context/AuthContext';
import { useBackendHealth } from '../hooks/useBackendHealth';
import { useExecutionsList, useExecutionStats } from '../hooks/useExecutions';
import { useKnowledgeBases } from '../hooks/useKnowledgeBases';
import { formatTimestamp, summarizeKnowledgeBases } from '../lib/executionUtils';
import {
  isOnboardingDismissed,
  setOnboardingDismissed,
} from '../lib/userPreferences';

const FIRST_TIME_PATHS = [
  {
    title: 'Work with documents',
    description: 'Upload PDF or text files and ask grounded questions.',
    to: '/knowledge-bases',
    cta: 'Open Knowledge Bases',
    icon: Database,
    surfaceClasses: 'border-[#BFDBFE] bg-[#DBEAFE]/55 hover:border-[#93C5FD] hover:bg-[#DBEAFE]/80',
    iconClasses: 'border-[#BFDBFE] bg-[#FFFFFF] text-[#1D4ED8]',
  },
  {
    title: 'Automate a task',
    description: 'Run an AI agent with scoped tool permissions.',
    to: '/agents',
    cta: 'Open AI Agents',
    icon: Bot,
    surfaceClasses: 'border-[#DDD6FE] bg-[#EDE9FE]/65 hover:border-[#C4B5FD] hover:bg-[#EDE9FE]/90',
    iconClasses: 'border-[#DDD6FE] bg-[#FFFFFF] text-[#6D28D9]',
  },
  {
    title: 'Build a workflow',
    description: 'Browse starter templates or connect steps visually.',
    to: '/workflows?tab=templates',
    cta: 'Browse Templates',
    icon: Workflow,
    surfaceClasses: 'border-[#C7D2FE] bg-[#E0E7FF]/65 hover:border-[#A5B4FC] hover:bg-[#E0E7FF]/90',
    iconClasses: 'border-[#C7D2FE] bg-[#FFFFFF] text-[#4338CA]',
  },
  {
    title: 'Explore AI tools',
    description: 'Test generation, summarization, extraction, and RAG.',
    to: '/workbench',
    cta: 'Open Workbench',
    icon: FlaskConical,
    surfaceClasses: 'border-[#A7F3D0] bg-[#D1FAE5]/55 hover:border-[#6EE7B7] hover:bg-[#D1FAE5]/80',
    iconClasses: 'border-[#A7F3D0] bg-[#FFFFFF] text-[#047857]',
  },
] as const;

export function OverviewPage() {
  const auth = useOptionalAuth();
  const userId = auth?.user?.id ?? null;

  const [selectedExecutionId, setSelectedExecutionId] = useState<string | null>(null);
  const [ftueDismissed, setFtueDismissed] = useState<boolean>(() =>
    isOnboardingDismissed(userId),
  );

  useEffect(() => {
    setFtueDismissed(isOnboardingDismissed(userId));
  }, [userId]);

  const handleToggleOnboarding = (dismiss: boolean) => {
    setOnboardingDismissed(dismiss, userId);
    setFtueDismissed(dismiss);
  };

  const health = useBackendHealth();
  const statsQuery = useExecutionStats();
  const recentQuery = useExecutionsList({ limit: 10, offset: 0 });
  const kbQuery = useKnowledgeBases();

  const isRefreshing =
    statsQuery.isFetching || recentQuery.isFetching || kbQuery.isFetching || health.isFetching;

  const latestSyncAt = Math.max(
    statsQuery.dataUpdatedAt || 0,
    recentQuery.dataUpdatedAt || 0,
    kbQuery.dataUpdatedAt || 0,
  );

  const handleRefreshAll = () => {
    health.refetch();
    void statsQuery.refetch();
    void recentQuery.refetch();
    void kbQuery.refetch();
  };

  const kbTotals = useMemo(
    () => (kbQuery.isSuccess ? summarizeKnowledgeBases(kbQuery.knowledgeBases) : null),
    [kbQuery.isSuccess, kbQuery.knowledgeBases],
  );

  const isConfirmedEmptyAccount =
    statsQuery.isSuccess &&
    recentQuery.isSuccess &&
    kbQuery.isSuccess &&
    statsQuery.data.totalExecutions === 0 &&
    recentQuery.data.executions.length === 0 &&
    kbQuery.knowledgeBases.length === 0;

  const showOnboardingCard = isConfirmedEmptyAccount && !ftueDismissed;
  const hasExistingActivity =
    Boolean(statsQuery.data && statsQuery.data.totalExecutions > 0) ||
    kbQuery.knowledgeBases.length > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workspace Overview"
        description="Monitor AI executions, active workflows, and document knowledge bases."
        className="rounded-2xl border border-[#E2E8F0] bg-gradient-to-r from-[#EDE9FE]/70 via-[#FFFFFF] to-[#DBEAFE]/60 px-5 py-4 shadow-[0_2px_10px_rgba(15,23,42,0.04)]"
        badge={
          isRefreshing ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#64748B]">
              <LoadingSpinner size="sm" label="Refreshing dashboard" />
              <span>Updating…</span>
            </span>
          ) : latestSyncAt > 0 ? (
            <span className="rounded-full border border-[#E2E8F0] bg-[#FFFFFF]/80 px-2.5 py-0.5 text-[11px] text-[#64748B]">
              Updated {formatTimestamp(new Date(latestSyncAt).toISOString())}
            </span>
          ) : null
        }
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              loading={isRefreshing}
              onClick={handleRefreshAll}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Refresh All
            </Button>
            <Link
              to="/workflows"
              className={buttonStyles({ variant: 'primary', size: 'sm' })}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Workflow</span>
            </Link>
          </>
        }
      />

      {/* Actionable Connectivity Alert (only rendered when API connection fails; healthy state stays in TopHeader) */}
      {health.connectionState === 'disconnected' ||
      health.connectionState === 'unexpected_error' ? (
        <FriendlyErrorCard
          error={new Error(health.errorMessage ?? 'Backend unavailable')}
          resourceLabel="API server"
          onRetry={health.refetch}
        />
      ) : null}

      {/* Confirmed First-Time Empty Account Guidance (never shown on loading or API errors) */}
      {showOnboardingCard ? (
        <Card
          variant="elevated"
          aria-label="First-time workspace guide"
          className="relative overflow-hidden border-[#C7D2FE]"
        >
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#635BDB] via-[#8B5CF6] to-[#0284C7]"
          />
          <CardHeader>
            <div className="min-w-[200px] flex-1">
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#635BDB]" aria-hidden="true" />
                <span>Start Your First Task in AgentFlow</span>
              </CardTitle>
              <CardDescription>
                Pick a starting path below or open the Workbench to test single capabilities.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/guide"
                className={buttonStyles({ variant: 'secondary', size: 'sm' })}
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Help &amp; Guide</span>
              </Link>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Dismiss first-time guide"
                onClick={() => handleToggleOnboarding(true)}
                leftIcon={<X className="h-3.5 w-3.5" />}
              >
                Dismiss
              </Button>
            </div>
          </CardHeader>
          <CardContent className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {FIRST_TIME_PATHS.map((path) => {
              const Icon = path.icon;
              return (
                <Link
                  key={path.to}
                  to={path.to}
                  className={`group rounded-2xl border p-3.5 flex flex-col justify-between gap-2.5 motion-safe:transition-all duration-150 ${path.surfaceClasses}`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center gap-2.5 text-xs font-semibold text-[#1E293B]">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border ${path.iconClasses}`}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <span>{path.title}</span>
                    </div>
                    <p className="text-xs text-[#475569] leading-relaxed">{path.description}</p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5145CD]">
                    <span>{path.cta}</span>
                    <ArrowRight
                      className="h-3 w-3 motion-safe:transition-transform group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </span>
                </Link>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      {/* Quick Start Actions */}
      <QuickStartActions
        showRestoreGuideLink={isConfirmedEmptyAccount && ftueDismissed}
        onShowGuideBanner={() => handleToggleOnboarding(false)}
      />

      {/* Performance Metrics */}
      <section aria-label="Workspace performance metrics" className="space-y-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-widest text-[#64748B]">
          Performance Metrics
        </h2>
        <DashboardKpis
          stats={statsQuery.data}
          isLoading={statsQuery.isPending}
          isError={statsQuery.isError}
          error={statsQuery.error}
          knowledgeBaseCount={kbTotals?.totalKnowledgeBases ?? null}
          documentCount={kbTotals?.totalDocuments ?? null}
          onRetry={() => {
            void statsQuery.refetch();
          }}
        />
      </section>

      {hasExistingActivity ? (
        <>
          <ActiveWorkflowRunsCard />
          <div className="grid gap-6 xl:grid-cols-12 items-start">
            <div className="xl:col-span-7 min-w-0">
              <RecentActivityCard
                executions={recentQuery.data?.executions}
                isLoading={recentQuery.isPending}
                isError={recentQuery.isError}
                error={recentQuery.error}
                onRetry={() => {
                  void recentQuery.refetch();
                }}
                onInspect={(id) => setSelectedExecutionId(id)}
              />
            </div>
            <div className="xl:col-span-5 min-w-0">
              <KnowledgeBaseOverviewCard />
            </div>
          </div>
          <section aria-label="Execution analytics" className="space-y-3">
            <h2 className="text-[11px] font-semibold uppercase tracking-widest text-[#64748B]">
              Execution Analytics
            </h2>
            <ExecutionAnalyticsCharts
              stats={statsQuery.data}
              isLoading={statsQuery.isPending}
              isError={statsQuery.isError}
              error={statsQuery.error}
              onRetry={() => {
                void statsQuery.refetch();
              }}
            />
          </section>
        </>
      ) : (
        <>
          <section aria-label="Execution analytics" className="space-y-3">
            <h2 className="text-[11px] font-semibold uppercase tracking-widest text-[#64748B]">
              Execution Analytics
            </h2>
            <ExecutionAnalyticsCharts
              stats={statsQuery.data}
              isLoading={statsQuery.isPending}
              isError={statsQuery.isError}
              error={statsQuery.error}
              onRetry={() => {
                void statsQuery.refetch();
              }}
            />
          </section>
          <ActiveWorkflowRunsCard />
          <div className="grid gap-6 xl:grid-cols-12 items-start">
            <div className="xl:col-span-7 min-w-0">
              <RecentActivityCard
                executions={recentQuery.data?.executions}
                isLoading={recentQuery.isPending}
                isError={recentQuery.isError}
                error={recentQuery.error}
                onRetry={() => {
                  void recentQuery.refetch();
                }}
                onInspect={(id) => setSelectedExecutionId(id)}
              />
            </div>
            <div className="xl:col-span-5 min-w-0">
              <KnowledgeBaseOverviewCard />
            </div>
          </div>
        </>
      )}

      {/* Reusable Execution Detail Inspector */}
      <ExecutionDetailDrawer
        executionId={selectedExecutionId}
        onClose={() => setSelectedExecutionId(null)}
        knowledgeBaseMap={kbQuery.knowledgeBaseMap}
        isKbLoading={kbQuery.isPending}
      />
    </div>
  );
}
