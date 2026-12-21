import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Binary,
  BookOpenCheck,
  Braces,
  FileText,
  FileUp,
  Search,
  Sparkles,
  TerminalSquare,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { Card, CardContent, PageHeader, StatusIndicator } from '../components/ui';
import { DocumentsUtility } from '../components/workbench/DocumentsUtility';
import { EmbeddingsUtility } from '../components/workbench/EmbeddingsUtility';
import { ExtractUtility } from '../components/workbench/ExtractUtility';
import {
  type PlaygroundTransferPayload,
  PlaygroundUtility,
} from '../components/workbench/PlaygroundUtility';
import { PromptBuilderUtility } from '../components/workbench/PromptBuilderUtility';
import { RagPlaygroundUtility } from '../components/workbench/RagPlaygroundUtility';
import { RetrievalUtility } from '../components/workbench/RetrievalUtility';
import { SummarizeUtility } from '../components/workbench/SummarizeUtility';
import { WorkbenchUtilityShell } from '../components/workbench/WorkbenchShared';
import {
  WORKBENCH_UTILITIES,
  type WorkbenchUtilityId,
  type WorkbenchUtilityMeta,
} from '../lib/workbenchUtils';
import type { RagChunkInput } from '../types/api';

function getUtilityIcon(id: WorkbenchUtilityMeta['id']) {
  switch (id) {
    case 'playground':
      return TerminalSquare;
    case 'prompts':
      return Sparkles;
    case 'summarize':
      return FileText;
    case 'extract':
      return Braces;
    case 'documents':
      return FileUp;
    case 'embeddings':
      return Binary;
    case 'retrieval':
      return Search;
    case 'rag':
      return BookOpenCheck;
  }
}

const VALID_TOOL_IDS = new Set<string>(WORKBENCH_UTILITIES.map((u) => u.id));

const GROUP_ORDER: Array<{ id: WorkbenchUtilityMeta['group']; label: string; subtitle: string }> = [
  {
    id: 'text-ai',
    label: 'Text & AI',
    subtitle: 'Direct model responses, reusable prompt rendering, summaries, and JSON extraction.',
  },
  {
    id: 'docs-data',
    label: 'Documents & Data',
    subtitle: 'In-memory PDF/TXT parsing, character slicing, and 3,072-dimension text embeddings.',
  },
  {
    id: 'search-answers',
    label: 'Search & Answers',
    subtitle: 'Stateless semantic similarity search and cited RAG answers over supplied text or chunks.',
  },
];

export function WorkbenchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTool = searchParams.get('tool');
  const activeTool: WorkbenchUtilityId =
    rawTool && VALID_TOOL_IDS.has(rawTool) ? (rawTool as WorkbenchUtilityId) : 'overview';
  const pillRefs = useRef<Map<WorkbenchUtilityId, HTMLButtonElement>>(new Map());

  useEffect(() => {
    if (activeTool === 'overview') return;
    const target = pillRefs.current.get(activeTool);
    if (!target || typeof target.scrollIntoView !== 'function') return;
    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({
      behavior: reducedMotion ? 'auto' : 'smooth',
      inline: 'nearest',
      block: 'nearest',
    });
  }, [activeTool]);

  const selectTool = (toolId: WorkbenchUtilityId) => {
    setSearchParams(toolId === 'overview' ? {} : { tool: toolId }, { replace: true });
  };

  // Explicit cross-utility transfer state (never auto-executes AI operations)
  const [playgroundTransfer, setPlaygroundTransfer] =
    useState<PlaygroundTransferPayload | null>(null);
  const [summarizeTransfer, setSummarizeTransfer] = useState<{
    id: number;
    text: string;
  } | null>(null);
  const [extractTransfer, setExtractTransfer] = useState<{
    id: number;
    text: string;
  } | null>(null);
  const [retrievalTransfer, setRetrievalTransfer] = useState<{
    id: number;
    text: string;
  } | null>(null);
  const [ragChunksTransfer, setRagChunksTransfer] = useState<{
    id: number;
    chunks: RagChunkInput[];
  } | null>(null);
  const [transferNotice, setTransferNotice] = useState<string | null>(null);

  const handleTransferPrompt = (prompt: string, systemInstruction?: string) => {
    setPlaygroundTransfer({
      id: Date.now(),
      prompt,
      ...(systemInstruction ? { systemInstruction } : {}),
    });
    setTransferNotice(
      'Transferred rendered prompt from Prompt Builder into AI Playground (previous prompt replaced). Review and click Generate Response to run.',
    );
    selectTool('playground');
  };

  const handleTransferText = (
    target: 'summarize' | 'extract' | 'retrieval',
    text: string,
    sourceLabel = 'extracted document text',
  ) => {
    const stamp = Date.now();
    if (target === 'summarize') {
      setSummarizeTransfer({ id: stamp, text });
      setTransferNotice(
        `Transferred ${sourceLabel} into Text Summarization. Review parameters and click Summarize Text.`,
      );
    } else if (target === 'extract') {
      setExtractTransfer({ id: stamp, text });
      setTransferNotice(
        `Transferred ${sourceLabel} into Information Extraction. Configure requested fields and click Extract Information.`,
      );
    } else {
      setRetrievalTransfer({ id: stamp, text });
      setTransferNotice(
        `Transferred ${sourceLabel} into Smart Retrieval. Enter a query and click Search Information.`,
      );
    }
    selectTool(target);
  };

  const handleTransferChunksToRag = (chunks: RagChunkInput[]) => {
    setRagChunksTransfer({ id: Date.now(), chunks });
    setTransferNotice(
      `Transferred ${chunks.length} document chunks into RAG Playground (Pre-Chunked JSON mode). Enter your question and click Answer Using Supplied Info.`,
    );
    selectTool('rag');
  };

  const activeMeta =
    activeTool === 'overview'
      ? null
      : WORKBENCH_UTILITIES.find((u) => u.id === activeTool) ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Workbench"
        description="Experiment directly with standalone AI generation, prompt templates, summarization, structured extraction, document chunking, embeddings, retrieval, and stateless RAG."
      />

      {/* Quick Utility Switcher Bar when inside a specific utility */}
      {activeMeta ? (
        <div
          role="navigation"
          aria-label="Workbench utilities"
          className="flex items-center gap-1.5 overflow-x-auto rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-1.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
        >
          {WORKBENCH_UTILITIES.map((util) => {
            const Icon = getUtilityIcon(util.id);
            const isSelected = util.id === activeMeta.id;
            return (
              <button
                key={util.id}
                ref={(el) => {
                  if (el) pillRefs.current.set(util.id, el);
                  else pillRefs.current.delete(util.id);
                }}
                type="button"
                aria-current={isSelected ? 'page' : undefined}
                onClick={() => {
                  setTransferNotice(null);
                  selectTool(util.id);
                }}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#EDE9FE] text-[#5145CD] font-semibold shadow-xs'
                    : 'text-[#64748B] hover:text-[#1E293B] hover:bg-[#F8FAFC]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{util.title}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Landing Overview Grid */}
      {activeTool === 'overview' ? (
        <div className="space-y-8">
          {GROUP_ORDER.map((group) => {
            const groupItems = WORKBENCH_UTILITIES.filter((u) => u.group === group.id);
            const iconBoxClass =
              group.id === 'text-ai'
                ? 'border-[#DDD6FE] bg-[#EDE9FE] text-[#635BDB]'
                : group.id === 'docs-data'
                  ? 'border-[#BFDBFE] bg-[#DBEAFE] text-[#0284C7]'
                  : 'border-[#A7F3D0] bg-[#D1FAE5] text-[#059669]';
            return (
              <section key={group.id} aria-label={group.label} className="space-y-3">
                <div>
                  <h2 className="text-sm font-semibold text-[#1E293B]">{group.label}</h2>
                  <p className="text-xs text-[#64748B]">{group.subtitle}</p>
                </div>

                <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
                  {groupItems.map((util) => {
                    const Icon = getUtilityIcon(util.id);
                    return (
                      <Card
                        key={util.id}
                        variant="interactive"
                        className="group flex flex-col hover:border-[#C7D2FE]"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setTransferNotice(null);
                            selectTool(util.id);
                          }}
                          className="flex h-full w-full flex-col justify-between text-left cursor-pointer rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#635BDB]"
                        >
                          <CardContent className="p-4 space-y-3 w-full">
                            <div className="flex items-start justify-between gap-2">
                              <span
                                className={`flex h-9 w-9 items-center justify-center rounded-xl border ${iconBoxClass}`}
                              >
                                <Icon className="h-4 w-4" aria-hidden="true" />
                              </span>
                              <StatusIndicator
                                status={util.trackedInHistory ? 'completed' : 'neutral'}
                                label={util.trackedInHistory ? 'Saved to History' : 'Instant · Not Saved'}
                                showDot={false}
                              />
                            </div>

                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <h3 className="text-sm font-semibold text-[#1E293B] group-hover:text-[#5145CD] transition-colors">
                                  {util.title}
                                </h3>
                                <ArrowRight
                                  className="h-3.5 w-3.5 shrink-0 text-[#94A3B8] group-hover:text-[#635BDB] group-hover:translate-x-0.5 transition-all"
                                  aria-hidden="true"
                                />
                              </div>
                              <p className="text-xs text-[#475569] leading-relaxed">
                                {util.description}
                              </p>
                            </div>
                          </CardContent>
                        </button>
                      </Card>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      ) : activeMeta ? (
        <WorkbenchUtilityShell
          meta={activeMeta}
          onBackToOverview={() => {
            setTransferNotice(null);
            selectTool('overview');
          }}
          transferNotice={transferNotice}
          onDismissTransferNotice={() => setTransferNotice(null)}
        >
          {activeTool === 'playground' ? (
            <PlaygroundUtility
              incomingTransfer={playgroundTransfer}
              onTransferToSummarize={(text) =>
                handleTransferText('summarize', text, 'AI Playground response')
              }
              onTransferToExtract={(text) =>
                handleTransferText('extract', text, 'AI Playground response')
              }
            />
          ) : null}
          {activeTool === 'prompts' ? (
            <PromptBuilderUtility onSendToPlayground={handleTransferPrompt} />
          ) : null}
          {activeTool === 'summarize' ? (
            <SummarizeUtility
              incomingText={summarizeTransfer}
              onTransferToExtract={(text) =>
                handleTransferText('extract', text, 'summary output')
              }
            />
          ) : null}
          {activeTool === 'extract' ? (
            <ExtractUtility incomingText={extractTransfer} />
          ) : null}
          {activeTool === 'documents' ? (
            <DocumentsUtility
              incomingText={null}
              onTransferText={handleTransferText}
              onTransferChunksToRag={handleTransferChunksToRag}
            />
          ) : null}
          {activeTool === 'embeddings' ? <EmbeddingsUtility /> : null}
          {activeTool === 'retrieval' ? (
            <RetrievalUtility incomingText={retrievalTransfer} />
          ) : null}
          {activeTool === 'rag' ? (
            <RagPlaygroundUtility incomingChunks={ragChunksTransfer} />
          ) : null}
        </WorkbenchUtilityShell>
      ) : null}
    </div>
  );
}

export default WorkbenchPage;
