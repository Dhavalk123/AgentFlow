import { Bot, Users, Wrench } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { AvailableToolsTab } from '../components/agents/AvailableToolsTab';
import { MultiAgentTeamsTab } from '../components/agents/MultiAgentTeamsTab';
import { SingleAgentTab } from '../components/agents/SingleAgentTab';
import { Card, CardContent, InfoHelp, PageHeader } from '../components/ui';

type AgentsTabId = 'single-agent' | 'multi-agent' | 'tools';

const TABS: Array<{
  id: AgentsTabId;
  label: string;
  icon: typeof Bot;
}> = [
  { id: 'single-agent', label: 'Single Agent', icon: Bot },
  { id: 'multi-agent', label: 'Multi-Agent Teams', icon: Users },
  { id: 'tools', label: 'Available Tools', icon: Wrench },
];

function parseTab(raw: string | null): AgentsTabId {
  if (raw === 'multi-agent' || raw === 'tools' || raw === 'single-agent') {
    return raw;
  }
  return 'single-agent';
}

export function AgentsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = parseTab(searchParams.get('tab'));

  const handleSelectTab = (tabId: AgentsTabId) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', tabId);
        return next;
      },
      { replace: true },
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agents & Teams"
        description="Run autonomous single agents, orchestrate sequential multi-agent teams, and inspect registered AI tools."
      />

      {/* Concise Intro Bar */}
      <Card>
        <CardContent className="p-3.5 grid gap-3 sm:grid-cols-3 text-xs text-[#64748B]">
          <div>
            <span className="inline-flex items-center gap-1 font-semibold text-[#1E293B]">
              <span>Single Agent:</span>
              <InfoHelp
                topicId="chatbotVsAgent"
                ariaLabel="Learn the difference between a chatbot and an AI agent"
              />
            </span>{' '}
            Uses AI reasoning and active tools step by step to complete one task.
          </div>
          <div>
            <span className="font-semibold text-[#1E293B]">Multi-Agent Teams:</span>{' '}
            Assigns specialized roles and strict per-agent tool permissions in sequential order.
          </div>
          <div>
            <span className="font-semibold text-[#1E293B]">Available Tools:</span>{' '}
            Registered backend capabilities such as summarization, extraction, and document search.
          </div>
        </CardContent>
      </Card>

      {/* Accessible URL-Synced Tabs */}
      <div className="border-b border-[#E2E8F0] overflow-x-auto">
        <div
          role="tablist"
          aria-label="Agents and tools studio views"
          className="flex items-center gap-1 min-w-max"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`agents-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={`agents-tabpanel-${tab.id}`}
                onClick={() => handleSelectTab(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                  selected
                    ? 'border-[#635BDB] text-[#5145CD]'
                    : 'border-transparent text-[#64748B] hover:text-[#1E293B] hover:border-[#CBD5E1]'
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${selected ? 'text-[#635BDB]' : 'text-[#64748B]'}`}
                  aria-hidden="true"
                />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div
        role="tabpanel"
        id={`agents-tabpanel-${activeTab}`}
        aria-labelledby={`agents-tab-${activeTab}`}
      >
        {activeTab === 'single-agent' ? <SingleAgentTab /> : null}
        {activeTab === 'multi-agent' ? <MultiAgentTeamsTab /> : null}
        {activeTab === 'tools' ? <AvailableToolsTab /> : null}
      </div>
    </div>
  );
}

export default AgentsPage;
