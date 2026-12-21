import { Bot, Users, Wrench } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { AvailableToolsTab } from '../components/agents/AvailableToolsTab';
import { MultiAgentTeamsTab } from '../components/agents/MultiAgentTeamsTab';
import { SingleAgentTab } from '../components/agents/SingleAgentTab';
import { PageHeader } from '../components/ui';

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
    <div className="space-y-5">
      <PageHeader
        title="Agents & Teams"
        description="Execute single agents using dynamic tools, coordinate specialized agent teams sequentially, or inspect registered tools."
      />

      {/* Accessible URL-Synced Segmented Tabs */}
      <div className="overflow-x-auto">
        <div
          role="tablist"
          aria-label="Agents and tools studio views"
          className="inline-flex items-center gap-1 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-1 shadow-[0_1px_2px_rgba(15,23,42,0.03)] min-w-max"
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
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${selected
                    ? 'bg-[#EDE9FE] text-[#5145CD] font-semibold shadow-xs'
                    : 'text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#1E293B]'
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
