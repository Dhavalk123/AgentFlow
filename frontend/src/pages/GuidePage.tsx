import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  ChevronDown,
  ChevronRight,
  Database,
  FlaskConical,
  Search,
  Sparkles,
  Workflow,
  X,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  buttonStyles,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  PageHeader,
} from '../components/ui';
import {
  getAllHelpTopics,
  getHelpTopic,
  getHelpTopicKind,
  getParentGuideTopic,
  HELP_CATEGORY_LABELS,
  HELP_SECTION_ORDER,
  type HelpCategory,
  type HelpTopic,
  type HelpTopicKind,
  searchHelpTopics,
} from '../lib/helpRegistry';

const GETTING_STARTED_STEPS = [
  {
    step: '1',
    title: 'Run a ready-made workflow',
    description:
      'Open Workflow Templates and try Text Summarization Workflow with plain text — no Knowledge Base required.',
    to: '/workflows?tab=templates',
    cta: 'Open Templates',
    guideId: 'guideRunReadyWorkflow',
    icon: Sparkles,
    accentClass: 'bg-[#EDE9FE] text-[#635BDB] border-[#DDD6FE]',
  },
  {
    step: '2',
    title: 'Add your documents',
    description:
      'Create a private Knowledge Base and upload searchable .pdf or UTF-8 .txt files (up to 5 MB) for search and Q&A.',
    to: '/knowledge-bases',
    cta: 'Knowledge Bases',
    guideId: 'guideKnowledgeBases',
    icon: Database,
    accentClass: 'bg-[#DBEAFE] text-[#0284C7] border-[#BFDBFE]',
  },
  {
    step: '3',
    title: 'Use an agent or a team',
    description:
      'Run a single tool-using AI agent (60s cap) or chain 1–4 specialists sequentially in Multi-Agent Teams.',
    to: '/agents',
    cta: 'Agents & Teams',
    guideId: 'guideSingleAgentsAndTeams',
    icon: Bot,
    accentClass: 'bg-[#D1FAE5] text-[#059669] border-[#A7F3D0]',
  },
  {
    step: '4',
    title: 'Build your own workflow',
    description:
      'Connect inputs, AI tools, agents, True/False decisions, and outputs visually, then run and inspect steps.',
    to: '/workflows',
    cta: 'Workflow Studio',
    guideId: 'guideBuildWorkflow',
    icon: Workflow,
    accentClass: 'bg-[#FFEDD5] text-[#D97706] border-[#FED7AA]',
  },
] as const;

const COMMON_FIX_LINKS: Array<{
  topicId: string;
  label: string;
  codeHint: string;
}> = [
  {
    topicId: 'errorRateLimit',
    label: 'Rate limits reached (app cooldown vs Gemini quota)',
    codeHint: '429 · RATE_LIMITED / RATE_LIMIT',
  },
  {
    topicId: 'errorConcurrencyLimit',
    label: 'Too many concurrent AI tasks (3/user · 8 global)',
    codeHint: '429 · AI_CONCURRENCY_LIMIT',
  },
  {
    topicId: 'errorWorkflowQueueFull',
    label: 'Background workflow queue full (max 20 pending)',
    codeHint: '429 · WORKFLOW_QUEUE_FULL',
  },
  {
    topicId: 'errorTimeout',
    label: 'Execution timeout (30s model · 60s agent · 180s team/workflow)',
    codeHint: '504 · TIMEOUT',
  },
  {
    topicId: 'errorProviderUnavailable',
    label: 'AI provider temporarily unavailable or overloaded',
    codeHint: '502 / 503 · PROVIDER_UNAVAILABLE',
  },
  {
    topicId: 'errorDatabaseUnavailable',
    label: 'PostgreSQL database temporarily unavailable',
    codeHint: '503 · DATABASE_UNAVAILABLE',
  },
  {
    topicId: 'errorInvalidDocument',
    label: 'Unsupported file, UTF-8 decoding, or scanned PDF (no OCR)',
    codeHint: '400 / 422 · OCR_NOT_SUPPORTED',
  },
  {
    topicId: 'errorFileTooLarge',
    label: 'File over 5 MB upload limit or JSON body over 2 MB',
    codeHint: '413 · FILE_TOO_LARGE',
  },
  {
    topicId: 'errorInvalidWorkflow',
    label: 'Workflow validation or numeric condition error',
    codeHint: '400 · INVALID_WORKFLOW',
  },
  {
    topicId: 'errorMissingReference',
    label: 'Invalid or non-predecessor {{...}} placeholder',
    codeHint: '400 · INVALID_WORKFLOW_REFERENCE',
  },
  {
    topicId: 'errorInsufficientContext',
    label: 'Ask Your Documents returned insufficient context',
    codeHint: 'insufficientContext = true',
  },
  {
    topicId: 'errorAuthExpired',
    label: 'Session expired, sign-in required, or 403/404 isolation',
    codeHint: '401 / 403 / 404',
  },
];

const KIND_BADGE_META: Record<
  HelpTopicKind,
  { label: string; className: string }
> = {
  guide: {
    label: 'Guide',
    className: 'border-[#C7D2FE] bg-[#EDE9FE] text-[#5145CD]',
  },
  fix: {
    label: 'Troubleshooting',
    className: 'border-[#FED7AA] bg-[#FFEDD5] text-[#9A3412]',
  },
  term: {
    label: 'Concept',
    className: 'border-[#E2E8F0] bg-[#F0F2F8] text-[#475569]',
  },
};

function TopicListRow({ topic }: { topic: HelpTopic }) {
  const kind = getHelpTopicKind(topic);
  const badge = KIND_BADGE_META[kind];

  return (
    <Link
      to={`/guide?topic=${encodeURIComponent(topic.id)}`}
      className="group flex items-start justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 hover:border-[#C7D2FE] hover:bg-[#F8FAFC] motion-safe:transition-colors"
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[#1E293B] group-hover:text-[#5145CD]">
            {topic.title}
          </span>
          <span
            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${badge.className}`}
          >
            {badge.label}
          </span>
          {topic.technicalTerm ? (
            <code className="rounded bg-[#F0F2F8] px-1.5 py-0.5 font-mono text-[10px] text-[#64748B]">
              {topic.technicalTerm}
            </code>
          ) : null}
        </div>
        <p className="text-xs text-[#64748B] line-clamp-2 leading-relaxed">
          {topic.shortSummary}
        </p>
      </div>
      <ChevronRight
        className="h-4 w-4 shrink-0 text-[#94A3B8] group-hover:text-[#635BDB] mt-0.5"
        aria-hidden="true"
      />
    </Link>
  );
}

export function GuidePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTopicId = searchParams.get('topic')?.trim() ?? '';
  const requestedSection = searchParams.get('section')?.trim() ?? '';

  const [searchQuery, setSearchQuery] = useState('');
  const [browseAllOpen, setBrowseAllOpen] = useState(false);

  const validSection: HelpCategory | null =
    requestedSection && requestedSection in HELP_CATEGORY_LABELS
      ? (requestedSection as HelpCategory)
      : null;

  const selectedTopic = requestedTopicId ? getHelpTopic(requestedTopicId) : undefined;
  const parentGuide = selectedTopic ? getParentGuideTopic(selectedTopic) : undefined;

  const isSearching = searchQuery.trim().length > 0;
  const searchResults = useMemo(
    () => (isSearching ? searchHelpTopics(searchQuery) : []),
    [isSearching, searchQuery],
  );

  const allTopicsBySection = useMemo(() => {
    const all = getAllHelpTopics();
    const map = new Map<HelpCategory, HelpTopic[]>();
    for (const cat of HELP_SECTION_ORDER) {
      map.set(cat, []);
    }
    for (const topic of all) {
      const list = map.get(topic.category) ?? [];
      list.push(topic);
      map.set(topic.category, list);
    }
    for (const [, list] of map) {
      list.sort((a, b) => {
        const order: Record<HelpTopicKind, number> = { guide: 0, fix: 1, term: 2 };
        const diff = order[getHelpTopicKind(a)] - order[getHelpTopicKind(b)];
        return diff !== 0 ? diff : a.title.localeCompare(b.title);
      });
    }
    return map;
  }, []);

  const clearToLanding = () => {
    setSearchQuery('');
    if (requestedTopicId || requestedSection) {
      setSearchParams({}, { replace: true });
    }
  };

  // Dedicated Topic View (?topic=<id>)
  if (requestedTopicId && !isSearching) {
    if (!selectedTopic) {
      return (
        <div className="space-y-6">
          <Link
            to="/guide"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5145CD] hover:text-[#4338CA]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Help</span>
          </Link>

          <EmptyState
            icon={<BookOpen className="h-5 w-5" aria-hidden="true" />}
            title="Help entry not found"
            description={`No help entry exists for "${requestedTopicId}".`}
            action={
              <Link to="/guide" className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
                Back to Help
              </Link>
            }
          />
        </div>
      );
    }

    const topicKind = getHelpTopicKind(selectedTopic);
    const kindMeta = KIND_BADGE_META[topicKind];

    return (
      <div className="max-w-3xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            to="/guide"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5145CD] hover:text-[#4338CA]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Help</span>
          </Link>

          <Link
            to={`/guide?section=${encodeURIComponent(selectedTopic.category)}`}
            className="text-xs font-medium text-[#64748B] hover:text-[#1E293B]"
          >
            {HELP_CATEGORY_LABELS[selectedTopic.category]}
          </Link>
        </div>

        <Card variant="elevated">
          <CardHeader>
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${kindMeta.className}`}
                >
                  {kindMeta.label}
                </span>
                {selectedTopic.technicalTerm ? (
                  <code className="rounded bg-[#F0F2F8] border border-[#E2E8F0] px-2 py-0.5 font-mono text-[11px] text-[#475569]">
                    {selectedTopic.technicalTerm}
                  </code>
                ) : null}
              </div>
              <h1 className="text-xl font-semibold tracking-tight text-[#1E293B]">
                {selectedTopic.title}
              </h1>
              <p className="text-sm text-[#64748B] leading-relaxed">
                {selectedTopic.shortSummary}
              </p>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 text-sm text-[#334155] leading-relaxed">
            <div>
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#635BDB]">
                What it is
              </h2>
              <p className="mt-1 text-[#1E293B]">{selectedTopic.whatIsIt}</p>
            </div>

            {selectedTopic.howItWorks ? (
              <div>
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#0284C7]">
                  How it works
                </h2>
                <p className="mt-1 text-[#475569]">{selectedTopic.howItWorks}</p>
              </div>
            ) : null}

            {selectedTopic.example ? (
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#059669]">
                  Example
                </div>
                <p className="mt-1 text-[#334155] leading-relaxed">
                  {selectedTopic.example}
                </p>
              </div>
            ) : null}

            {selectedTopic.limitsOrNotes ? (
              <div className="rounded-xl border border-[#FED7AA] bg-[#FFEDD5]/70 p-3.5 text-xs text-[#9A3412]">
                {selectedTopic.limitsOrNotes}
              </div>
            ) : null}

            {parentGuide && parentGuide.id !== selectedTopic.id ? (
              <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-between gap-2 text-xs">
                <span className="text-[#64748B]">Related guide:</span>
                <Link
                  to={`/guide?topic=${encodeURIComponent(parentGuide.id)}`}
                  className="inline-flex items-center gap-1 font-medium text-[#5145CD] hover:text-[#4338CA]"
                >
                  <span>{parentGuide.title}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
    );
  }

  // Contextual Section View (?section=<category>)
  if (validSection && !isSearching) {
    const sectionTopics = allTopicsBySection.get(validSection) ?? [];
    const guidesAndFixes = sectionTopics.filter(
      (t) => getHelpTopicKind(t) !== 'term',
    );
    const terms = sectionTopics.filter((t) => getHelpTopicKind(t) === 'term');

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/guide"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5145CD] hover:text-[#4338CA]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Help</span>
          </Link>
        </div>

        <PageHeader
          title={`${HELP_CATEGORY_LABELS[validSection]} Help`}
          description="Relevant guides and technical reference for this section."
        />

        {guidesAndFixes.length > 0 ? (
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
              Guides &amp; Fixes
            </h2>
            <div className="grid gap-2.5 md:grid-cols-2">
              {guidesAndFixes.map((topic) => (
                <TopicListRow key={topic.id} topic={topic} />
              ))}
            </div>
          </section>
        ) : null}

        {terms.length > 0 ? (
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
              Key Terms &amp; Settings
            </h2>
            <div className="grid gap-2.5 md:grid-cols-2">
              {terms.map((topic) => (
                <TopicListRow key={topic.id} topic={topic} />
              ))}
            </div>
          </section>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Help" />

      {/* Prominent Help Search */}
      <div className="relative max-w-2xl">
        <Input
          type="search"
          aria-label="Search Help"
          placeholder="Search guides, errors, or settings (e.g. 429, OCR, timeout, workflow)…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="pl-9 pr-9 h-10"
        />
        <Search
          className="pointer-events-none h-4 w-4 text-[#64748B] absolute left-3 top-3"
          aria-hidden="true"
        />
        {searchQuery ? (
          <button
            type="button"
            onClick={clearToLanding}
            aria-label="Clear search"
            className="absolute right-2.5 top-2.5 rounded p-0.5 text-[#64748B] hover:text-[#1E293B] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {isSearching ? (
        <section aria-label="Search results" className="space-y-3">
          <div className="text-xs text-[#64748B]">
            {searchResults.length}{' '}
            {searchResults.length === 1 ? 'result' : 'results'} for &ldquo;
            {searchQuery.trim()}&rdquo;
          </div>

          {searchResults.length === 0 ? (
            <EmptyState
              icon={<Search className="h-5 w-5" aria-hidden="true" />}
              title="No matching help entries found"
              description="Try a simpler keyword, HTTP status (such as 429 or 422), or an error code."
            />
          ) : (
            <div className="grid gap-2.5 md:grid-cols-2">
              {searchResults.map((topic) => (
                <TopicListRow key={topic.id} topic={topic} />
              ))}
            </div>
          )}
        </section>
      ) : (
        <>
          {/* Side-by-Side Get Started & Fix a Problem */}
          <div className="grid gap-5 lg:grid-cols-2 items-start">
            {/* Get Started */}
            <Card variant="elevated">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <BookOpen className="h-4 w-4 text-[#635BDB]" aria-hidden="true" />
                  <span>Get Started</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {GETTING_STARTED_STEPS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.step}
                      className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border mt-0.5 ${item.accentClass}`}
                        >
                          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 space-y-0.5">
                          <Link
                            to={`/guide?topic=${encodeURIComponent(item.guideId)}`}
                            className="text-xs font-semibold text-[#1E293B] hover:text-[#5145CD]"
                          >
                            {item.step}. {item.title}
                          </Link>
                          <p className="text-xs text-[#64748B] leading-relaxed">
                            {item.description}
                          </p>
                        </div>
                      </div>

                      <Link
                        to={item.to}
                        className={`${buttonStyles({ variant: 'secondary', size: 'sm' })} shrink-0`}
                      >
                        <span>{item.cta}</span>
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    </div>
                  );
                })}
              </CardContent>
            </Card>

            {/* Fix a Problem */}
            <Card variant="elevated">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <AlertTriangle className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
                  <span>Fix a Problem</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="divide-y divide-[#E2E8F0] py-0">
                {COMMON_FIX_LINKS.map((item) => (
                  <Link
                    key={item.topicId}
                    to={`/guide?topic=${encodeURIComponent(item.topicId)}`}
                    className="group flex items-center justify-between gap-3 py-2.5 text-xs hover:text-[#5145CD]"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[#1E293B] group-hover:text-[#5145CD] truncate">
                        {item.label}
                      </div>
                      <div className="font-mono text-[10px] text-[#64748B]">
                        {item.codeHint}
                      </div>
                    </div>
                    <ChevronRight
                      className="h-3.5 w-3.5 shrink-0 text-[#94A3B8] group-hover:text-[#635BDB]"
                      aria-hidden="true"
                    />
                  </Link>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Collapsed Browse All Guides Section */}
          <Card>
            <CardContent className="p-4 space-y-4">
              <button
                type="button"
                onClick={() => setBrowseAllOpen((prev) => !prev)}
                aria-expanded={browseAllOpen}
                className="flex w-full items-center justify-between gap-2 text-left text-sm font-semibold text-[#1E293B] hover:text-[#5145CD] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  {browseAllOpen ? (
                    <ChevronDown className="h-4 w-4 text-[#64748B]" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-[#64748B]" aria-hidden="true" />
                  )}
                  <span>Browse All Guides</span>
                </span>
                <span className="text-xs font-normal text-[#64748B]">
                  {browseAllOpen ? 'Collapse' : 'Organized by section'}
                </span>
              </button>

              {browseAllOpen ? (
                <div className="space-y-5 border-t border-[#E2E8F0] pt-4">
                  {HELP_SECTION_ORDER.map((section) => {
                    const topics = allTopicsBySection.get(section) ?? [];
                    if (topics.length === 0) return null;
                    return (
                      <section key={section} className="space-y-2">
                        <h2 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                          {HELP_CATEGORY_LABELS[section]}
                        </h2>
                        <div className="grid gap-2 md:grid-cols-2">
                          {topics.map((topic) => (
                            <TopicListRow key={topic.id} topic={topic} />
                          ))}
                        </div>
                      </section>
                    );
                  })}
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Subtle AI Workbench & Data Handling Links */}
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 pt-1">
            <Link
              to="/workbench"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] hover:text-[#5145CD]"
            >
              <FlaskConical className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
              <span>Want to experiment with individual AI tools? Open AI Workbench</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <Link
              to="/guide?topic=privacyDataHandling"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] hover:text-[#5145CD]"
            >
              <BookOpen className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
              <span>Privacy &amp; Data Handling Disclosure</span>
            </Link>
          </div>
        </>
      )}
    </div>
  );
}

export default GuidePage;
