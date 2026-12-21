import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Bot,
  ChevronDown,
  ChevronRight,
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
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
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

  return (
    <div className="space-y-5">
      <PageHeader
        title="Overview"
        description="Build, run, and understand AI-powered workflows across Workbench, Knowledge Bases, Agents, and Workflows."
        badge={
          isRefreshing ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#64748B]">
              <LoadingSpinner size="sm" label="Refreshing dashboard" />
              <span>Updating…</span>
            </span>
          ) : latestSyncAt > 0 ? (
            <span className="text-[11px] text-[#64748B]">
              Updated {formatTimestamp(new Date(latestSyncAt).toISOString())}
            </span>
          ) : null
        }
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              aria-label="Refresh workspace"
              title="Refresh workspace"
              disabled={isRefreshing}
              onClick={handleRefreshAll}
              className="px-2.5"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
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
          className="border-[#C7D2FE]"
        >
          <CardHeader>
            <div className="min-w-[200px] flex-1">
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#635BDB]" aria-hidden="true" />
                <span>Start Your First Task in AgentFlow</span>
              </CardTitle>
              <CardDescription>
                Pick a starting path below or open AI Workbench to test individual capabilities.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/guide"
                className={buttonStyles({ variant: 'secondary', size: 'sm' })}
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Help</span>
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
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {FIRST_TIME_PATHS.map((path) => {
              const Icon = path.icon;
              return (
                <Link
                  key={path.to}
                  to={path.to}
                  className={`group rounded-2xl border p-3.5 flex flex-col justify-between gap-2 motion-safe:transition-all duration-150 ${path.surfaceClasses}`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#1E293B]">
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${path.iconClasses}`}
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

      {/* Primary Workspace Performance Metrics */}
      <section aria-label="Workspace performance metrics">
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

      {/* Full-Width Recent Activity directly below primary metrics */}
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

      {/* Active Workflows & Knowledge Base Inventory */}
      <div className="grid gap-5 xl:grid-cols-12 items-start">
        <div className="xl:col-span-6 min-w-0">
          <ActiveWorkflowRunsCard />
        </div>
        <div className="xl:col-span-6 min-w-0">
          <KnowledgeBaseOverviewCard />
        </div>
      </div>

      {/* Expandable Execution Analytics */}
      <section aria-label="Execution analytics" className="space-y-3">
        <div className="rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <button
            type="button"
            aria-expanded={analyticsOpen}
            onClick={() => setAnalyticsOpen((prev) => !prev)}
            className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[#F8FAFC] rounded-2xl motion-safe:transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {analyticsOpen ? (
                <ChevronDown className="h-4 w-4 text-[#64748B] shrink-0" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[#64748B] shrink-0" aria-hidden="true" />
              )}
              <BarChart3 className="h-4 w-4 text-[#635BDB] shrink-0" aria-hidden="true" />
              <span className="text-sm font-semibold text-[#1E293B]">Analytics</span>
              <span className="hidden sm:inline text-xs text-[#64748B] truncate">
                Activity by Feature &amp; Outcome Distribution
              </span>
            </div>
            <span className="text-xs font-medium text-[#5145CD] shrink-0">
              {analyticsOpen ? 'Hide Charts' : 'Show Charts'}
            </span>
          </button>

          {analyticsOpen ? (
            <div className="border-t border-[#E2E8F0] p-4">
              <ExecutionAnalyticsCharts
                stats={statsQuery.data}
                isLoading={statsQuery.isPending}
                isError={statsQuery.isError}
                error={statsQuery.error}
                onRetry={() => {
                  void statsQuery.refetch();
                }}
              />
            </div>
          ) : null}
        </div>
      </section>

      {/* Simplified Quick Start */}
      <QuickStartActions
        knowledgeBaseCount={kbTotals?.totalKnowledgeBases ?? null}
        totalExecutions={statsQuery.data?.totalExecutions ?? null}
        showRestoreGuideLink={isConfirmedEmptyAccount && ftueDismissed}
        onShowGuideBanner={() => handleToggleOnboarding(false)}
      />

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
