import { Activity, ArrowRight, Bot, Database, FlaskConical, Workflow } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card, CardContent } from '../ui';

interface QuickAction {
  title: string;
  description: string;
  to: string;
  icon: typeof Workflow;
  phaseNote?: string;
}

const QUICK_START_ACTIONS: QuickAction[] = [
  {
    title: 'Build a Workflow',
    description: 'Automate tasks using AI steps and rules.',
    to: '/workflows',
    icon: Workflow,
    phaseNote: 'Phase 13E',
  },
  {
    title: 'Run an AI Agent',
    description: 'Let AI select tools and complete a task.',
    to: '/agents',
    icon: Bot,
    phaseNote: 'Phase 13D',
  },
  {
    title: 'Manage Knowledge Bases',
    description: 'Give AI access to your uploaded documents.',
    to: '/knowledge-bases',
    icon: Database,
    phaseNote: 'Phase 13C',
  },
  {
    title: 'Try AI Tools',
    description: 'Generate, summarize, and extract information.',
    to: '/workbench',
    icon: FlaskConical,
    phaseNote: 'Phase 13F',
  },
  {
    title: 'View Activity',
    description: 'Explore previous executions and detailed traces.',
    to: '/executions',
    icon: Activity,
  },
];

export function QuickStartActions() {
  return (
    <section aria-label="Quick-start actions" className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
          Quick Start
        </h2>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {QUICK_START_ACTIONS.map((action) => {
          const Icon = action.icon;
          return (
            <Link key={action.to} to={action.to} className="block group">
              <Card variant="interactive" className="h-full">
                <CardContent className="p-3.5 flex flex-col justify-between h-full gap-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex h-7 w-7 items-center justify-center rounded-md border border-[rgba(148,163,184,0.18)] bg-[#131c31] text-[#818cf8]">
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </div>
                      {action.phaseNote ? (
                        <span className="rounded border border-[rgba(148,163,184,0.18)] bg-[#0b1120] px-1.5 py-0.5 font-mono text-[10px] text-[#94a3b8]">
                          {action.phaseNote}
                        </span>
                      ) : null}
                    </div>
                    <div>
                      <h3 className="text-xs font-semibold text-[#f1f5f9] group-hover:text-[#c7d2fe] transition-colors">
                        {action.title}
                      </h3>
                      <p className="mt-0.5 text-[11px] text-[#94a3b8] leading-snug">
                        {action.description}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 text-[11px] font-medium text-[#818cf8]">
                    <span>Open</span>
                    <ArrowRight
                      className="h-3 w-3 transition-transform group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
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
