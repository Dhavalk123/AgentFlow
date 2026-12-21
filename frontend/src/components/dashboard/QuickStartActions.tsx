import { ArrowRight, Bot, Database, FlaskConical, Workflow } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card, CardContent } from '../ui';

export interface QuickStartActionsProps {
  knowledgeBaseCount?: number | null;
  totalExecutions?: number | null;
  onShowGuideBanner?: () => void;
  showRestoreGuideLink?: boolean;
}

export function QuickStartActions({
  knowledgeBaseCount,
  totalExecutions,
  onShowGuideBanner,
  showRestoreGuideLink = false,
}: QuickStartActionsProps = {}) {
  const items = [
    {
      title: 'Work with Documents',
      description:
        typeof knowledgeBaseCount === 'number' && knowledgeBaseCount > 0
          ? `${knowledgeBaseCount.toLocaleString()} active collection${knowledgeBaseCount === 1 ? '' : 's'} ready for Search & Q&A.`
          : 'Upload searchable PDF or TXT files for Q&A.',
      to: '/knowledge-bases',
      icon: Database,
      iconColor: 'text-[#0284C7]',
    },
    {
      title: 'Run an Agent',
      description: 'Execute a bounded single agent or multi-agent team.',
      to: '/agents',
      icon: Bot,
      iconColor: 'text-[#635BDB]',
    },
    {
      title: 'Use a Workflow Template',
      description:
        typeof totalExecutions === 'number' && totalExecutions > 0
          ? 'Start from a ready-made template or edit your flow.'
          : 'Run the Text Summarization template in seconds.',
      to: '/workflows?tab=templates',
      icon: Workflow,
      iconColor: 'text-[#059669]',
    },
    {
      title: 'Explore AI Workbench',
      description: 'Test prompts, summaries, extraction, and chunking.',
      to: '/workbench',
      icon: FlaskConical,
      iconColor: 'text-[#D97706]',
    },
  ];

  return (
    <section aria-label="Quick-start actions" className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-widest text-[#64748B]">
            Quick Start
          </h2>
          <span className="text-[11px] text-[#64748B]">
            · Experiment (Workbench) → Ground (KBs) → Build (Agents &amp; Workflows) → Inspect (Activity History)
          </span>
        </div>
        {showRestoreGuideLink && onShowGuideBanner ? (
          <button
            type="button"
            onClick={onShowGuideBanner}
            className="text-xs text-[#635BDB] hover:text-[#5145CD] font-medium cursor-pointer"
          >
            Show first-time guide
          </button>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((action) => {
          const Icon = action.icon;
          return (
            <Link key={action.to} to={action.to} className="block group">
              <Card variant="interactive" className="h-full">
                <CardContent className="p-3.5 flex items-start gap-2.5 h-full">
                  <Icon
                    className={`h-4 w-4 shrink-0 mt-0.5 ${action.iconColor}`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <h3 className="text-xs font-semibold text-[#1E293B] truncate">
                        {action.title}
                      </h3>
                      <ArrowRight
                        className="h-3.5 w-3.5 text-[#94A3B8] group-hover:text-[#635BDB] group-hover:translate-x-0.5 motion-safe:transition-all shrink-0"
                        aria-hidden="true"
                      />
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B] leading-snug line-clamp-2">
                      {action.description}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
