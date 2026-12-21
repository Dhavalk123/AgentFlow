import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  BookOpen,
  Bot,
  Database,
  FlaskConical,
  HelpCircle,
  LayoutDashboard,
  Workflow,
} from 'lucide-react';

export interface NavItemConfig {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  description: string;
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
      },
      {
        id: 'workflows',
        label: 'Workflow Studio',
        path: '/workflows',
        icon: Workflow,
        description: 'Visual DAG builder, validator, and synchronous/persistent runner.',
      },
      {
        id: 'agents',
        label: 'Agents & Teams',
        path: '/agents',
        icon: Bot,
        description: 'Bounded tool-calling agents and sequential multi-agent pipelines.',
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
      },
      {
        id: 'workbench',
        label: 'AI Workbench',
        path: '/workbench',
        icon: FlaskConical,
        description: 'Direct LLM, prompt rendering, summarization, extraction, and chunk sandbox.',
      },
    ],
  },
  {
    id: 'observe',
    label: 'Observe',
    items: [
      {
        id: 'executions',
        label: 'Activity History',
        path: '/executions',
        icon: Activity,
        description: 'Unified cross-module execution history, filters, and trace inspection.',
      },
    ],
  },
];

export const HELP_NAV_ITEM: NavItemConfig = {
  id: 'guide',
  label: 'Help',
  path: '/guide',
  icon: HelpCircle,
  description: 'Getting started guides, troubleshooting fixes, and workspace reference.',
};

export interface GuideContextTarget {
  path: string;
  section?: string;
  label?: string;
}

export function resolveGuideTargetForRoute(pathname: string): GuideContextTarget {
  if (pathname.startsWith('/workflows/runs/')) {
    return {
      path: '/guide?section=runs-history',
      section: 'runs-history',
      label: 'Runs & Activity History',
    };
  }
  if (pathname.startsWith('/workflows')) {
    return {
      path: '/guide?section=workflows',
      section: 'workflows',
      label: 'Workflow Studio',
    };
  }
  if (pathname.startsWith('/knowledge-bases')) {
    return {
      path: '/guide?section=knowledge-bases',
      section: 'knowledge-bases',
      label: 'Knowledge Bases & Search',
    };
  }
  if (pathname.startsWith('/agents')) {
    return {
      path: '/guide?section=agents',
      section: 'agents',
      label: 'AI Agents & Teams',
    };
  }
  if (pathname.startsWith('/executions')) {
    return {
      path: '/guide?section=runs-history',
      section: 'runs-history',
      label: 'Runs & Activity History',
    };
  }
  if (pathname.startsWith('/workbench')) {
    return {
      path: '/guide?section=workbench',
      section: 'workbench',
      label: 'AI Workbench',
    };
  }
  if (pathname === '/') {
    return {
      path: '/guide?section=dashboard',
      section: 'dashboard',
      label: 'Overview Dashboard',
    };
  }
  return { path: '/guide' };
}

export { BookOpen };

export interface ResolvedRouteMeta {
  groupLabel: string | null;
  title: string;
  subtitle?: string;
  parentPath?: string;
  parentLabel?: string;
}

export function resolveRouteMeta(pathname: string): ResolvedRouteMeta {
  if (pathname.startsWith('/workflows/runs/')) {
    return {
      groupLabel: null,
      parentLabel: 'Workflow Studio',
      parentPath: '/workflows',
      title: 'Workflow Run Monitor',
      subtitle: 'Persistent workflow execution status and per-node step trace.',
    };
  }

  if (pathname.startsWith('/knowledge-bases/')) {
    return {
      groupLabel: null,
      parentLabel: 'Knowledge Bases',
      parentPath: '/knowledge-bases',
      title: 'Knowledge Base Details',
      subtitle: 'Document ingestion, smart search, and grounded Q&A workspace.',
    };
  }

  if (pathname === '/guide' || pathname.startsWith('/guide/')) {
    return {
      groupLabel: null,
      title: 'Help',
      subtitle: 'Guides, troubleshooting fixes, and workspace reference.',
    };
  }

  for (const group of NAVIGATION_GROUPS) {
    for (const item of group.items) {
      if (item.path === pathname) {
        return {
          groupLabel: null,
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
