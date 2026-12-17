import { Activity, ArrowRight, BookOpen, Bot, Database, FlaskConical, Workflow } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card, CardContent } from '../ui';

interface QuickAction {
  title: string;
  description: string;
  to: string;
  icon: typeof Workflow;
  surfaceClasses: string;
  iconClasses: string;
}

const QUICK_START_ACTIONS: QuickAction[] = [
  {
    title: 'Work with Documents',
    description: 'Upload PDFs or text files and ask grounded questions.',
    to: '/knowledge-bases',
    icon: Database,
    surfaceClasses:
      'border-[#BFDBFE] bg-[#DBEAFE]/55 hover:border-[#93C5FD] hover:bg-[#DBEAFE]/80',
    iconClasses: 'border-[#BFDBFE] bg-[#FFFFFF] text-[#1D4ED8]',
  },
  {
    title: 'Automate a Task',
    description: 'Run autonomous agents with scoped tool permissions.',
    to: '/agents',
    icon: Bot,
    surfaceClasses:
      'border-[#DDD6FE] bg-[#EDE9FE]/65 hover:border-[#C4B5FD] hover:bg-[#EDE9FE]/90',
    iconClasses: 'border-[#DDD6FE] bg-[#FFFFFF] text-[#6D28D9]',
  },
  {
    title: 'Build a Workflow',
    description: 'Connect steps, branches, and agents visually.',
    to: '/workflows?tab=templates',
    icon: Workflow,
    surfaceClasses:
      'border-[#C7D2FE] bg-[#E0E7FF]/65 hover:border-[#A5B4FC] hover:bg-[#E0E7FF]/90',
    iconClasses: 'border-[#C7D2FE] bg-[#FFFFFF] text-[#4338CA]',
  },
  {
    title: 'Explore AI Tools',
    description: 'Test generation, extraction, chunking, and RAG.',
    to: '/workbench',
    icon: FlaskConical,
    surfaceClasses:
      'border-[#A7F3D0] bg-[#D1FAE5]/55 hover:border-[#6EE7B7] hover:bg-[#D1FAE5]/80',
    iconClasses: 'border-[#A7F3D0] bg-[#FFFFFF] text-[#047857]',
  },
];

export interface QuickStartActionsProps {
  onShowGuideBanner?: () => void;
  showRestoreGuideLink?: boolean;
}

export function QuickStartActions({
  onShowGuideBanner,
  showRestoreGuideLink = false,
}: QuickStartActionsProps = {}) {
  return (
    <section aria-label="Quick-start actions" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-widest text-[#64748B]">
          Quick Start
        </h2>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {showRestoreGuideLink && onShowGuideBanner ? (
            <button
              type="button"
              onClick={onShowGuideBanner}
              className="text-[#635BDB] hover:text-[#5145CD] font-medium cursor-pointer"
            >
              Show first-time guide
            </button>
          ) : null}
          <Link
            to="/executions"
            className="inline-flex items-center gap-1 text-[#64748B] hover:text-[#1E293B] motion-safe:transition-colors"
          >
            <Activity className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Activity History</span>
          </Link>
          <Link
            to="/guide"
            className="inline-flex items-center gap-1 text-[#64748B] hover:text-[#1E293B] motion-safe:transition-colors"
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Help &amp; Guide</span>
          </Link>
        </div>
      </div>

      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {QUICK_START_ACTIONS.map((action) => {
          const Icon = action.icon;
          return (
            <Link key={action.to} to={action.to} className="block group">
              <Card
                variant="interactive"
                className={`h-full shadow-[0_1px_3px_rgba(15,23,42,0.04)] ${action.surfaceClasses}`}
              >
                <CardContent className="p-3.5 flex items-start gap-3 h-full">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border shadow-[0_1px_2px_rgba(15,23,42,0.05)] ${action.iconClasses}`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
                    <div>
                      <div className="flex items-center justify-between gap-1.5">
                        <h3 className="text-xs font-semibold text-[#1E293B] truncate">
                          {action.title}
                        </h3>
                        <ArrowRight
                          className="h-3.5 w-3.5 text-[#64748B] group-hover:text-[#1E293B] group-hover:translate-x-0.5 motion-safe:transition-all shrink-0"
                          aria-hidden="true"
                        />
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#475569] leading-snug line-clamp-2">
                        {action.description}
                      </p>
                    </div>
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
