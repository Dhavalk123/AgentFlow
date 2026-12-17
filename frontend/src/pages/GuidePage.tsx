import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Bot,
  Database,
  FlaskConical,
  LayoutDashboard,
  Search,
  Sparkles,
  Workflow,
  X,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  PageHeader,
} from '../components/ui';
import {
  getAllHelpTopics,
  HELP_CATEGORY_LABELS,
  type HelpCategory,
  searchHelpTopics,
} from '../lib/helpRegistry';

const CATEGORY_ORDER: Array<HelpCategory | 'all'> = [
  'all',
  'fundamentals',
  'dashboard',
  'knowledge-bases',
  'agents',
  'workflows',
  'runs-history',
  'workbench',
  'errors',
];

const GETTING_STARTED_STEPS = [
  {
    step: '1',
    title: 'Upload Your Documents',
    description:
      'Create a private Knowledge Base and upload searchable PDF or UTF-8 TXT files (up to 5 MB) so AI answers can cite your actual materials.',
    to: '/knowledge-bases',
    cta: 'Open Knowledge Bases',
  },
  {
    step: '2',
    title: 'Test Building Blocks',
    description:
      'Try AI Playground, Summaries, Typed Extraction, Chunking, and Document Q&A individually in AI Workbench before automating.',
    to: '/workbench',
    cta: 'Open AI Workbench',
  },
  {
    step: '3',
    title: 'Delegate with Bounded Agents',
    description:
      'Let a Single Agent choose allowed tools step by step, or chain 1–4 specialists in Multi-Agent Teams.',
    to: '/agents',
    cta: 'Open Agents & Teams',
  },
  {
    step: '4',
    title: 'Automate Repeatable Workflows',
    description:
      'Connect inputs, AI tools, agents, True/False decisions, and outputs visually, then run instantly or track in Persistent Run Monitor.',
    to: '/workflows',
    cta: 'Open Workflow Studio',
  },
];

const PRACTICAL_EXAMPLES = [
  {
    title: 'Customer Support Automation',
    summary:
      'Upload support playbooks into a Knowledge Base, then ask questions or run an agent scoped exclusively to those policies so replies cite [Source N] passages.',
    path: '/knowledge-bases',
    linkLabel: 'Set up Knowledge Base',
  },
  {
    title: 'Business Report Analysis',
    summary:
      'Chain Financial Extractor, Operations Reviewer, and Executive Synthesizer in Multi-Agent Teams to pull metrics and summarize risks with bounded handoffs.',
    path: '/agents?tab=multi-agent',
    linkLabel: 'Try Multi-Agent Teams',
  },
  {
    title: 'Document Question Answering (RAG)',
    summary:
      'Use Ask Your Documents to verify answers against uploaded PDFs and inspect both cited sources and retrieved-only candidate passages.',
    path: '/knowledge-bases',
    linkLabel: 'Ask Your Documents',
  },
  {
    title: 'Typed Information Extraction',
    summary:
      'Pull exact string, number, and boolean fields from emails or resumes in AI Workbench without guessing missing fields (missing values stay null).',
    path: '/workbench?tool=extract',
    linkLabel: 'Open Information Extraction',
  },
  {
    title: 'Customer Complaint Escalation',
    summary:
      'Extract ticket severity as a number, evaluate severity >= 4 in a Decision step, and branch automatically into Urgent Escalation vs Standard Queue.',
    path: '/workflows',
    linkLabel: 'Open Workflow Studio',
  },
];

function getCategoryIcon(category: HelpCategory) {
  switch (category) {
    case 'fundamentals':
      return Sparkles;
    case 'dashboard':
      return LayoutDashboard;
    case 'knowledge-bases':
      return Database;
    case 'agents':
      return Bot;
    case 'workflows':
      return Workflow;
    case 'runs-history':
      return Activity;
    case 'workbench':
      return FlaskConical;
    case 'errors':
      return AlertTriangle;
  }
}

export function GuidePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTopicId = searchParams.get('topic');

  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<HelpCategory | 'all'>('all');
  const topicRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const allTopics = useMemo(() => getAllHelpTopics(), []);
  const filteredTopics = useMemo(
    () => searchHelpTopics(query, selectedCategory),
    [query, selectedCategory],
  );

  useEffect(() => {
    if (!requestedTopicId) {
      return;
    }
    setQuery('');
    setSelectedCategory('all');
    const el = topicRefs.current[requestedTopicId];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [requestedTopicId]);

  const handleClearSearch = () => {
    setQuery('');
    setSelectedCategory('all');
    if (requestedTopicId) {
      setSearchParams({}, { replace: true });
    }
  };

  const hasSearchFilter = Boolean(query.trim()) || selectedCategory !== 'all';

  return (
    <div className="space-y-6">
      <PageHeader
        title="AgentFlow Help & Guide"
        description="Plain-language explanations, practical examples, and a searchable glossary of every metric, setting, workflow step, and error in AgentFlow."
        badge={
          <span className="inline-flex items-center gap-1 rounded-full border border-[#C7D2FE] bg-[#EDE9FE] px-2.5 py-0.5 text-xs font-medium text-[#5145CD]">
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{allTopics.length} documented topics</span>
          </span>
        }
      />

      {/* Search & Category Filter */}
      <Card variant="elevated">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748B]"
                aria-hidden="true"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search AgentFlow help topics and technical glossary"
                placeholder="Search any concept, setting, status, metric, or error (e.g. similarity, handoff, 429, chunk)…"
                className="pl-9 pr-9"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear help search query"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#64748B] hover:text-[#1E293B] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            {hasSearchFilter ? (
              <Button variant="secondary" size="sm" onClick={handleClearSearch}>
                Reset Filters
              </Button>
            ) : null}
          </div>

          <div
            role="group"
            aria-label="Filter guide topics by category"
            className="flex flex-wrap items-center gap-1.5"
          >
            {CATEGORY_ORDER.map((cat) => {
              const active = selectedCategory === cat;
              const label = cat === 'all' ? 'All Topics' : HELP_CATEGORY_LABELS[cat];
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  aria-pressed={active}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'border-[#635BDB] bg-[#EDE9FE] text-[#5145CD]'
                      : 'border-[#E2E8F0] bg-[#FFFFFF] text-[#64748B] hover:text-[#1E293B] hover:bg-[#F0F2F8]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <p className="text-xs text-[#64748B]">
            Showing{' '}
            <span className="font-mono font-semibold text-[#1E293B]">
              {filteredTopics.length}
            </span>{' '}
            of {allTopics.length} static documentation topics (offline — no AI calls used).
          </p>
        </CardContent>
      </Card>

      {/* Getting Started + Examples (shown cleanly when not filtering into a narrow search) */}
      {!hasSearchFilter && !requestedTopicId ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Getting Started in 4 Steps</CardTitle>
                <CardDescription>
                  A beginner-friendly path from uploading documents to running automated workflows.
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {GETTING_STARTED_STEPS.map((item) => (
                <div
                  key={item.step}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 flex items-start gap-3"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EDE9FE] font-mono text-xs font-semibold text-[#5145CD]">
                    {item.step}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs font-semibold text-[#1E293B]">{item.title}</div>
                    <p className="text-xs text-[#64748B] leading-relaxed">
                      {item.description}
                    </p>
                    <Link
                      to={item.to}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#635BDB] hover:text-[#5145CD]"
                    >
                      <span>{item.cta}</span>
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Real-World Examples</CardTitle>
                <CardDescription>
                  Common business workflows you can build directly in AgentFlow today.
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {PRACTICAL_EXAMPLES.map((ex) => (
                <div
                  key={ex.title}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#1E293B]">{ex.title}</span>
                    <Link
                      to={ex.path}
                      className={buttonStyles({ variant: 'ghost', size: 'sm' })}
                    >
                      <span>{ex.linkLabel}</span>
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </div>
                  <p className="text-xs text-[#64748B] leading-relaxed">{ex.summary}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* Glossary & Concept Cards */}
      <section aria-label="Help topics and technical glossary" className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#1E293B]">
            Concepts, Settings &amp; Technical Glossary
          </h2>
        </div>

        {filteredTopics.length === 0 ? (
          <Card>
            <CardContent className="p-6">
              <EmptyState
                icon={<Search className="h-5 w-5" aria-hidden="true" />}
                title="No matching help topics found"
                description={`No glossary entries or explanations matched "${query}". Try searching for words like similarity, chunk, agent, workflow, handoff, or 429.`}
                action={
                  <Button variant="secondary" size="sm" onClick={handleClearSearch}>
                    Clear Search &amp; Show All Topics
                  </Button>
                }
              />
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {filteredTopics.map((topic) => {
              const Icon = getCategoryIcon(topic.category);
              const isHighlighted = requestedTopicId === topic.id;
              return (
                <div
                  key={topic.id}
                  ref={(el) => {
                    topicRefs.current[topic.id] = el;
                  }}
                >
                  <Card
                    variant="elevated"
                    className={
                      isHighlighted
                        ? 'border-[#635BDB] ring-2 ring-[#EDE9FE]'
                        : undefined
                    }
                  >
                    <CardContent className="p-4 space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E2E8F0] pb-2.5">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2">
                            <Icon
                              className="h-3.5 w-3.5 text-[#635BDB] shrink-0"
                              aria-hidden="true"
                            />
                            <h3 className="text-sm font-semibold text-[#1E293B]">
                              {topic.title}
                            </h3>
                          </div>
                          {topic.technicalTerm ? (
                            <code className="inline-block rounded bg-[#F0F2F8] border border-[#E2E8F0] px-1.5 py-0.5 font-mono text-[11px] text-[#475569]">
                              {topic.technicalTerm}
                            </code>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {isHighlighted ? (
                            <span className="rounded-full border border-[#C7D2FE] bg-[#EDE9FE] px-2 py-0.5 text-[10px] font-medium text-[#5145CD]">
                              Highlighted
                            </span>
                          ) : null}
                          <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[10px] text-[#64748B]">
                            {HELP_CATEGORY_LABELS[topic.category]}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-2 text-xs leading-relaxed">
                        <div>
                          <span className="font-semibold text-[#635BDB]">What is it? </span>
                          <span className="text-[#1E293B]">{topic.whatIsIt}</span>
                        </div>
                        {topic.howItWorks ? (
                          <div>
                            <span className="font-semibold text-[#0284C7]">
                              How it works:{' '}
                            </span>
                            <span className="text-[#475569]">{topic.howItWorks}</span>
                          </div>
                        ) : null}
                        {topic.example ? (
                          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2 text-[#334155]">
                            <span className="font-semibold text-[#059669]">Example: </span>
                            {topic.example}
                          </div>
                        ) : null}
                        {topic.limitsOrNotes ? (
                          <div className="rounded-lg border border-[#FED7AA] bg-[#FFEDD5]/70 px-2.5 py-1.5 text-[11px] text-[#9A3412]">
                            {topic.limitsOrNotes}
                          </div>
                        ) : null}
                      </div>
                    </CardContent>
                  </Card>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

export default GuidePage;
