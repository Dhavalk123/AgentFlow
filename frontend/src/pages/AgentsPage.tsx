import { Bot } from 'lucide-react';
import { PlaceholderModuleNotice } from '../components/shared/PlaceholderModuleNotice';
import { PageHeader } from '../components/ui';

export function AgentsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Agents & Teams"
        description="Execute bounded single tool-calling agents and sequential multi-agent specialist pipelines."
      />

      <PlaceholderModuleNotice
        icon={Bot}
        moduleTitle="Agent Console & Multi-Agent Team Studio"
        plannedPhase="Phase 13D"
        summary="Configure Gemini function-calling tasks, knowledge base scoping, tool permissions, and step/budget bounds."
        capabilities={[
          'Inspect registered tools and JSON schemas from GET /api/tools.',
          'Run single agents (1–10 steps, 60s budget) with step-by-step tool trace and partial-failure preservation.',
          'Compose or load 3 built-in sequential agent teams (up to 4 agents, 20 aggregate iterations, 180s budget).',
          'Inspect inter-agent handoff metadata, canonical [Source N] citations, and source attribution.',
        ]}
        endpoints={[
          { method: 'GET', path: '/api/tools', purpose: 'Inspect registered tools and input JSON schemas.' },
          { method: 'POST', path: '/api/agents/run', purpose: 'Execute a bounded single agent with optional KB scope.' },
          { method: 'GET', path: '/api/agent-teams/templates', purpose: 'Load Research, Support, or Document Analysis team presets.' },
          { method: 'POST', path: '/api/agent-teams/validate', purpose: 'Validate team roles, tool permissions, and KB scope.' },
          { method: 'POST', path: '/api/agent-teams/run', purpose: 'Execute sequential multi-agent pipeline with shared budgets.' },
        ]}
      />
    </div>
  );
}
