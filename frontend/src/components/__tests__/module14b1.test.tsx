import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { healthApi } from '../../api/modules/health';
import { describeFriendlyBackendError } from '../../lib/executionUtils';
import {
  getAllHelpTopics,
  getHelpTopic,
  getHelpTopicKind,
  getParentGuideTopic,
  HELP_CATEGORY_LABELS,
  HELP_TOPICS,
  searchHelpTopics,
} from '../../lib/helpRegistry';
import {
  NAVIGATION_GROUPS,
  resolveGuideTargetForRoute,
} from '../../lib/navigation';
import { GuidePage } from '../../pages/GuidePage';
import { TopHeader } from '../layout/TopHeader';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import { InfoHelp } from '../ui';

describe('Module 14B.1: Help Registry, InfoHelp, GuidePage & Friendly Errors', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('helpRegistry preserves all 115 legacy topic IDs, classifies guides/fixes/terms cleanly, and keeps explanations honest', () => {
    const topics = getAllHelpTopics();
    expect(topics.length).toBeGreaterThanOrEqual(115);

    const legacyIds = [
      'agentflowPlatform',
      'totalExecutions',
      'knowledgeBase',
      'chunkSize',
      'similarityScore',
      'aiAgent',
      'workflow',
      'workflowNodes',
      'runId',
      'localPresets',
      'stopClientWait',
      'workbenchPlayground',
      'errorProviderUnavailable',
      'errorRateLimit',
      'errorConcurrencyLimit',
      'errorTimeout',
      'errorInvalidWorkflow',
      'errorMissingReference',
      'errorInvalidDocument',
      'errorFileTooLarge',
      'errorInsufficientContext',
      'errorAuthExpired',
      'errorPermissionDenied',
      'errorNetworkFailure',
    ];
    for (const id of legacyIds) {
      expect(getHelpTopic(id)).toBeDefined();
    }

    for (const topic of topics) {
      expect(topic.id.length).toBeGreaterThan(0);
      expect(HELP_CATEGORY_LABELS[topic.category]).toBeDefined();
      expect(topic.title.length).toBeGreaterThan(0);
      expect(topic.shortSummary.length).toBeGreaterThan(0);
      expect(topic.whatIsIt.length).toBeGreaterThan(0);
    }

    expect(getHelpTopic('similarityScore')?.limitsOrNotes).toMatch(
      /not calibrated probabilities of answer correctness/i,
    );
    const localPresetsTopic = getHelpTopic('localPresets');
    expect(localPresetsTopic?.shortSummary).toMatch(/PostgreSQL/i);
    expect(localPresetsTopic?.shortSummary).toMatch(/this browser/i);
    expect(localPresetsTopic?.limitsOrNotes).toMatch(
      /Clearing browser site data removes local-only presets/i,
    );
    expect(localPresetsTopic?.limitsOrNotes).toMatch(
      /never mutates past historical workflow runs/i,
    );
    expect(getHelpTopic('stopClientWait')?.whatIsIt).toMatch(/AbortController/i);
    expect(getHelpTopic('errorTimeout')?.whatIsIt).toMatch(/180s/i);
    expect(getHelpTopic('errorWorkflowQueueFull')?.technicalTerm).toBe('WORKFLOW_QUEUE_FULL');
    expect(getHelpTopic('nonexistent_topic_id')).toBeUndefined();

    // Practical guides and fixes classify accurately without circular parent links
    const chunkTopic = getHelpTopic('chunkSize')!;
    expect(getHelpTopicKind(chunkTopic)).toBe('term');
    expect(getParentGuideTopic(chunkTopic)?.id).toBe('guideKnowledgeBases');
    const kbGuide = getHelpTopic('guideKnowledgeBases')!;
    expect(getHelpTopicKind(kbGuide)).toBe('guide');
    expect(getParentGuideTopic(kbGuide)).toBeUndefined();

    const filtered = searchHelpTopics('cosine');
    expect(filtered.some((t) => t.id === 'similarityScore')).toBe(true);
    expect(
      searchHelpTopics('cosine', 'errors').some((t) => t.id === 'similarityScore'),
    ).toBe(false);

    // Relevance-first: exact title/ID & error-code matches rank first, while equal relevance ties prioritize guides/fixes over terms
    expect(searchHelpTopics('Workflow Automation')[0].id).toBe('workflow');
    expect(searchHelpTopics('WORKFLOW_QUEUE_FULL')[0].id).toBe('errorWorkflowQueueFull');

    const pgResults = searchHelpTopics('postgresql');
    // Relevance-first: topics matching technicalTerm + summary/body (localPresets=150, privacyDataHandling=110) rank ahead of score=60 ties
    expect(pgResults[0].id).toBe('localPresets');
    expect(pgResults.findIndex((t) => t.id === 'privacyDataHandling')).toBe(1);
    // Equal-score tie (score 60): fix (errorDatabaseUnavailable) ranks ahead of term (backgroundExecution)
    const dbFixIdx = pgResults.findIndex((t) => t.id === 'errorDatabaseUnavailable');
    const bgTermIdx = pgResults.findIndex((t) => t.id === 'backgroundExecution');
    expect(dbFixIdx).toBeGreaterThan(1);
    expect(bgTermIdx).toBe(dbFixIdx + 1);
    // Equal-score tie (score 20): guides rank ahead of equal-score technical terms
    const firstGuide20 = pgResults.findIndex((t) => t.id === 'guideKnowledgeBases');
    const firstTerm20 = pgResults.findIndex((t) => t.id === 'kbStatsOverview');
    expect(firstGuide20).toBeGreaterThan(bgTermIdx);
    expect(firstTerm20).toBeGreaterThan(firstGuide20);
  });

  it('InfoHelp supports hover preview, click dialog, Escape, outside click, touch tap, and viewport clamping', () => {
    const origInnerWidth = window.innerWidth;
    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });

    render(
      <MemoryRouter>
        <div>
          <label htmlFor="demo-chunk-input">Text Segment Size</label>
          <input id="demo-chunk-input" defaultValue="1000" />
          <InfoHelp topicId="chunkSize" />
          <button type="button">Outside Element</button>
        </div>
      </MemoryRouter>,
    );

    // Ensure getByLabelText on the form field remains unambiguous even with InfoHelp present
    expect(screen.getByLabelText(/text segment size/i)).toHaveValue('1000');

    const trigger = screen.getByRole('button', {
      name: /learn more about text segment size/i,
    });
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      x: 340,
      y: 790,
      left: 340,
      right: 356,
      top: 790,
      bottom: 806,
      width: 16,
      height: 16,
      toJSON: () => ({}),
    });

    // Hover opens preview tooltip only
    fireEvent.mouseEnter(trigger.parentElement!);
    expect(screen.getByRole('tooltip')).toHaveTextContent(/click for detailed explanation/i);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Click opens portal dialog with structured sections and Open in Help & Guide link
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(HELP_TOPICS.chunkSize.whatIsIt);
    expect(dialog).toHaveTextContent(/what is it\?/i);
    expect(dialog).toHaveTextContent(/how it works/i);
    expect(dialog).toHaveTextContent(/1,000 characters/i);
    expect(screen.getByRole('link', { name: /open in help & guide/i })).toHaveAttribute(
      'href',
      '/guide?topic=chunkSize',
    );
    expect(
      screen.getByRole('link', { name: /guide: knowledge bases & uploading documents/i }),
    ).toHaveAttribute('href', '/guide?topic=guideKnowledgeBases');
    expect(parseFloat(dialog.style.left)).toBeGreaterThanOrEqual(12);
    expect(parseFloat(dialog.style.top)).toBeGreaterThanOrEqual(12);

    // Escape closes dialog
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Touch tap opens dialog without sticking on hover tooltip, and outside click closes it
    fireEvent.pointerDown(trigger, { pointerType: 'touch' });
    fireEvent.focus(trigger);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByRole('button', { name: /outside element/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight });
  });

  it('InfoHelp works gracefully inside FriendlyErrorCard even outside a Router context', () => {
    render(
      <FriendlyErrorCard
        error={
          new ApiError({
            message: 'Session expired.',
            status: 401,
            code: 'UNAUTHORIZED',
          })
        }
        resourceLabel="Knowledge Bases"
      />,
    );

    expect(screen.getByText('Session expired or sign-in required')).toBeInTheDocument();
    const helpBtn = screen.getByRole('button', {
      name: /learn more about session expired/i,
    });
    fireEvent.click(helpBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /open in help & guide/i })).toHaveAttribute(
      'href',
      '/guide?topic=errorAuthExpired',
    );
  });

  it('GuidePage renders minimal landing page, collapsed Browse All Guides, search, section view, and dedicated ?topic= view', () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/guide']}>
        <Routes>
          <Route path="/guide" element={<GuidePage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: /^help$/i })).toBeInTheDocument();
    expect(screen.getByText('Get Started')).toBeInTheDocument();
    expect(screen.getByText('Fix a Problem')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /open templates/i })).toHaveAttribute(
      'href',
      '/workflows?tab=templates',
    );
    expect(screen.getByRole('link', { name: /open ai workbench/i })).toHaveAttribute(
      'href',
      '/workbench',
    );

    // Clutter removed from default landing page
    expect(screen.queryByText(/static documentation topics/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Highlighted')).not.toBeInTheDocument();

    // Browse All Guides starts collapsed and expands on click
    const browseBtn = screen.getByRole('button', { name: /browse all guides/i });
    expect(browseBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(browseBtn);
    expect(browseBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('AI Workbench')).toBeInTheDocument();

    // Search supports error codes, shows single Clear Search control inside input, and returns cleanly to landing page
    const searchInput = screen.getByLabelText(/search help/i);
    fireEvent.change(searchInput, { target: { value: 'WORKFLOW_QUEUE_FULL' } });
    expect(screen.getByText(/Background Workflow Queue Full/i)).toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: 'xyznonexistentterm999' } });
    expect(screen.getByText('No matching help entries found')).toBeInTheDocument();
    const clearButtons = screen.getAllByRole('button', { name: /^clear search$/i });
    expect(clearButtons).toHaveLength(1);
    fireEvent.click(clearButtons[0]);
    expect(screen.queryByText('No matching help entries found')).not.toBeInTheDocument();
    expect(screen.getByText('Get Started')).toBeInTheDocument();
    expect(screen.getByText('Fix a Problem')).toBeInTheDocument();

    unmount();

    // Dedicated ?topic= view with Back to Help link and parent guide link
    const { unmount: unmountTopic } = render(
      <MemoryRouter initialEntries={['/guide?topic=similarityScore']}>
        <Routes>
          <Route path="/guide" element={<GuidePage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { name: /relevance score \(similarity\)/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to help/i })).toHaveAttribute(
      'href',
      '/guide',
    );
    expect(
      screen.getByRole('link', { name: /ask questions from your documents/i }),
    ).toHaveAttribute('href', '/guide?topic=guideAskDocuments');
    unmountTopic();

    // Contextual ?section= view
    render(
      <MemoryRouter initialEntries={['/guide?section=workflows']}>
        <Routes>
          <Route path="/guide" element={<GuidePage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('heading', { name: /workflow studio help/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('Run a Ready-Made Workflow')).toBeInTheDocument();
  });

  it('TopHeader Help button links contextually including nested routes, and Help lives in footer outside primary nav', () => {
    const observeGroup = NAVIGATION_GROUPS.find((g) => g.id === 'observe');
    expect(observeGroup?.items.some((item) => item.id === 'guide')).toBe(false);

    expect(resolveGuideTargetForRoute('/').path).toBe('/guide?section=dashboard');
    expect(resolveGuideTargetForRoute('/knowledge-bases/kb-123').path).toBe(
      '/guide?section=knowledge-bases',
    );
    expect(resolveGuideTargetForRoute('/workflows/runs/run-123').path).toBe(
      '/guide?section=runs-history',
    );

    vi.spyOn(healthApi, 'check').mockResolvedValue({
      status: 'ok',
      message: 'AgentFlow operational',
      timestamp: '2026-12-21T10:00:00Z',
    });

    const qc = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/knowledge-bases/kb-123']}>
          <TopHeader onOpenMobileMenu={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('link', { name: /^open help$/i })).toHaveAttribute(
      'href',
      '/guide?section=knowledge-bases',
    );
    unmount();

    const qcRuns = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    render(
      <QueryClientProvider client={qcRuns}>
        <MemoryRouter initialEntries={['/workflows/runs/run-123']}>
          <TopHeader onOpenMobileMenu={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('link', { name: /^open help$/i })).toHaveAttribute(
      'href',
      '/guide?section=runs-history',
    );
  });

  it('describeFriendlyBackendError covers all documented failure scenarios with accurate source-verified help topics', () => {
    const cases: Array<{ err: ApiError; expectedTopic: string; label?: string }> = [
      {
        err: new ApiError({ message: 'Gemini 503', status: 503, code: 'PROVIDER_UNAVAILABLE' }),
        expectedTopic: 'errorProviderUnavailable',
      },
      {
        err: new ApiError({ message: 'Pool down', status: 503, code: 'DATABASE_UNAVAILABLE' }),
        expectedTopic: 'errorDatabaseUnavailable',
      },
      {
        err: new ApiError({ message: 'Rate exceeded', status: 429, code: 'RATE_LIMITED' }),
        expectedTopic: 'errorRateLimit',
      },
      {
        err: new ApiError({ message: 'Active slots full', status: 429, code: 'AI_CONCURRENCY_LIMIT' }),
        expectedTopic: 'errorConcurrencyLimit',
      },
      {
        err: new ApiError({ message: 'Queue full', status: 429, code: 'WORKFLOW_QUEUE_FULL' }),
        expectedTopic: 'errorWorkflowQueueFull',
      },
      {
        err: new ApiError({ message: 'Timed out', status: 504, code: 'TIMEOUT', isTimeout: true }),
        expectedTopic: 'errorTimeout',
      },
      {
        err: new ApiError({ message: 'Cycle detected in DAG', status: 400, code: 'WORKFLOW_CYCLE' }),
        expectedTopic: 'errorInvalidWorkflow',
      },
      {
        err: new ApiError({
          message: 'Unknown step reference {{nodes.missing.output}}',
          status: 400,
          code: 'WORKFLOW_MISSING_REFERENCE',
        }),
        expectedTopic: 'errorMissingReference',
      },
      {
        err: new ApiError({ message: 'Scanned PDF not supported', status: 422, code: 'SCANNED_PDF' }),
        expectedTopic: 'errorInvalidDocument',
      },
      {
        err: new ApiError({ message: 'Payload too large', status: 413, code: 'FILE_TOO_LARGE' }),
        expectedTopic: 'errorFileTooLarge',
      },
      {
        err: new ApiError({
          message: 'No matching document context found.',
          status: 400,
          code: 'INSUFFICIENT_CONTEXT',
        }),
        expectedTopic: 'errorInsufficientContext',
      },
      {
        err: new ApiError({ message: 'Expired JWT', status: 401, code: 'UNAUTHORIZED' }),
        expectedTopic: 'errorAuthExpired',
      },
      {
        err: new ApiError({ message: 'Not owner', status: 403, code: 'FORBIDDEN' }),
        expectedTopic: 'errorPermissionDenied',
      },
      {
        err: new ApiError({ message: 'Not found', status: 404, code: 'WORKFLOW_RUN_NOT_FOUND' }),
        expectedTopic: 'errorResourceNotFound',
      },
      {
        err: new ApiError({
          message: 'Failed to connect',
          status: 0,
          code: 'NETWORK_ERROR',
          isNetworkError: true,
        }),
        expectedTopic: 'errorNetworkFailure',
      },
    ];

    for (const c of cases) {
      const info = describeFriendlyBackendError(c.err, c.label ?? 'AI Execution');
      expect(info.helpTopicId).toBe(c.expectedTopic);
      expect(info.title.length).toBeGreaterThan(0);
      expect(info.friendlyMessage).not.toMatch(/GEMINI_API_KEY|DATABASE_URL|JWT_SECRET/i);
    }

    const timeoutInfo = describeFriendlyBackendError(cases[5].err, 'Workflow Execution');
    expect(timeoutInfo.friendlyMessage).toMatch(/check Activity History before retrying/i);
  });

  it('InfoHelp renders hover/focus tooltip via portal outside overflow-hidden KPI cards, flips near top boundary, updates on scroll/resize, and dismisses cleanly', () => {
    const origInnerWidth = window.innerWidth;
    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });

    const { unmount } = render(
      <MemoryRouter>
        <div data-testid="clipped-kpi-card" className="relative overflow-hidden">
          <span>Total Activity</span>
          <InfoHelp topicId="totalExecutions" />
        </div>
      </MemoryRouter>,
    );

    const card = screen.getByTestId('clipped-kpi-card');
    const trigger = screen.getByRole('button', {
      name: /learn more about total activity/i,
    });

    let currentRect: DOMRect = {
      x: 240,
      y: 28,
      left: 240,
      right: 256,
      top: 28,
      bottom: 44,
      width: 16,
      height: 16,
      toJSON: () => ({}),
    };
    vi.spyOn(trigger, 'getBoundingClientRect').mockImplementation(() => currentRect);

    // Near top of viewport inside an overflow-hidden card: must portal into document.body and flip below
    fireEvent.mouseEnter(trigger.parentElement!);
    const tooltip = screen.getByRole('tooltip');
    expect(card.contains(tooltip)).toBe(false);
    expect(document.body.contains(tooltip)).toBe(true);
    expect(tooltip).toHaveAttribute('data-placement', 'bottom');
    expect(parseFloat(tooltip.style.top)).toBe(52);
    expect(parseFloat(tooltip.style.left)).toBeGreaterThanOrEqual(12);

    // After scrolling trigger down so space above is available, placement updates cleanly to top
    currentRect = {
      ...currentRect,
      y: 300,
      top: 300,
      bottom: 316,
    };
    fireEvent(window, new Event('scroll'));
    expect(screen.getByRole('tooltip')).toHaveAttribute('data-placement', 'top');
    expect(parseFloat(screen.getByRole('tooltip').style.top)).toBe(204);

    // Near right edge after resize/sidebar layout shift: clamps left within viewport
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 480 });
    currentRect = {
      ...currentRect,
      x: 455,
      left: 455,
      right: 471,
    };
    fireEvent(window, new Event('resize'));
    expect(parseFloat(screen.getByRole('tooltip').style.left)).toBeLessThanOrEqual(480 - 256 - 12);

    // Escape closes focus/hover preview tooltip without needing click
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    // Keyboard focus re-opens tooltip; scrolling trigger completely out of viewport prevents stale tooltip
    fireEvent.focus(trigger);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    currentRect = {
      ...currentRect,
      y: -40,
      top: -40,
      bottom: -24,
    };
    fireEvent(window, new Event('scroll'));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    unmount();
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull();

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight });
  });
});
