import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  Bot,
  Database,
  FlaskConical,
  LayoutDashboard,
  Workflow,
} from 'lucide-react';

export interface NavItemConfig {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  description: string;
  plannedPhase?: string;
}

export interface NavGroupConfig {
  id: string;
  label: string;
  items: NavItemConfig[];
}

export const NAVIGATION_GROUPS: NavGroupConfig[] = [
  {
    id: 'build-orchestrate',
    label: 'Build & Orchestrate',
    items: [
      {
        id: 'overview',
        label: 'Overview',
        path: '/',
        icon: LayoutDashboard,
        description: 'Workspace telemetry, connection health, and recent executions.',
        plannedPhase: 'Phase 13B',
      },
      {
        id: 'workflows',
        label: 'Workflow Studio',
        path: '/workflows',
        icon: Workflow,
        description: 'Visual DAG builder, validator, and synchronous/persistent runner.',
        plannedPhase: 'Phase 13E',
      },
      {
        id: 'agents',
        label: 'Agents & Teams',
        path: '/agents',
        icon: Bot,
        description: 'Bounded tool-calling agents and sequential multi-agent pipelines.',
        plannedPhase: 'Phase 13D',
      },
    ],
  },
  {
    id: 'data-grounding',
    label: 'Data & Grounding',
    items: [
      {
        id: 'knowledge-bases',
        label: 'Knowledge Bases',
        path: '/knowledge-bases',
        icon: Database,
        description: 'Persistent document ingestion, vector search, and grounded RAG.',
        plannedPhase: 'Phase 13C',
      },
      {
        id: 'workbench',
        label: 'AI Workbench',
        path: '/workbench',
        icon: FlaskConical,
        description: 'Direct LLM, prompt rendering, summarization, extraction, and chunk sandbox.',
        plannedPhase: 'Phase 13F',
      },
    ],
  },
  {
    id: 'observe',
    label: 'Observe',
    items: [
      {
        id: 'executions',
        label: 'Executions',
        path: '/executions',
        icon: Activity,
        description: 'Unified cross-module execution history, filters, and trace inspection.',
        plannedPhase: 'Phase 13B',
      },
    ],
  },
];

export interface ResolvedRouteMeta {
  groupLabel: string | null;
  title: string;
  subtitle?: string;
  parentPath?: string;
  parentLabel?: string;
}

export function resolveRouteMeta(pathname: string): ResolvedRouteMeta {
  if (pathname.startsWith('/workflows/runs/')) {
    const runId = pathname.slice('/workflows/runs/'.length);
    return {
      groupLabel: 'Build & Orchestrate',
      parentLabel: 'Workflow Studio',
      parentPath: '/workflows',
      title: runId ? `Run ${runId}` : 'Workflow Run Monitor',
      subtitle: 'Persistent workflow execution status and per-node step trace.',
    };
  }

  if (pathname.startsWith('/knowledge-bases/')) {
    const kbId = pathname.slice('/knowledge-bases/'.length);
    return {
      groupLabel: 'Data & Grounding',
      parentLabel: 'Knowledge Bases',
      parentPath: '/knowledge-bases',
      title: kbId ? `KB ${kbId.slice(0, 8)}…` : 'Knowledge Base Detail',
      subtitle: 'Document ingestion, smart search, and grounded Q&A workspace.',
    };
  }

  for (const group of NAVIGATION_GROUPS) {
    for (const item of group.items) {
      if (item.path === pathname) {
        return {
          groupLabel: group.label,
          title: item.label,
          subtitle: item.description,
        };
      }
    }
  }

  return {
    groupLabel: null,
    title: 'Page Not Found',
    subtitle: 'The requested workspace route does not exist.',
  };
}
