import { useState } from 'react';
import {
  ArrowRight,
  Binary,
  BookOpenCheck,
  Braces,
  FileText,
  FileUp,
  FlaskConical,
  Search,
  Sparkles,
  TerminalSquare,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { Button, Card, CardContent, PageHeader, StatusIndicator } from '../components/ui';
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
  ) => {
    const stamp = Date.now();
    if (target === 'summarize') {
      setSummarizeTransfer({ id: stamp, text });
      setTransferNotice(
        'Transferred extracted document text into Text Summarization. Review parameters and click Summarize Text.',
      );
    } else if (target === 'extract') {
      setExtractTransfer({ id: stamp, text });
      setTransferNotice(
        'Transferred extracted document text into Information Extraction. Configure requested fields and click Extract Information.',
      );
    } else {
      setRetrievalTransfer({ id: stamp, text });
      setTransferNotice(
        'Transferred extracted document text into Smart Retrieval. Enter a query and click Search Information.',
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
        actions={
          activeTool !== 'overview' ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setTransferNotice(null);
                selectTool('overview');
              }}
              leftIcon={<FlaskConical className="h-3.5 w-3.5" />}
            >
              Utility Directory
            </Button>
          ) : undefined
        }
      />

      {/* Quick Utility Switcher Bar when inside a specific utility */}
      {activeMeta ? (
        <div
          role="navigation"
          aria-label="Workbench utilities"
          className="flex items-center gap-1.5 overflow-x-auto pb-1"
        >
          {WORKBENCH_UTILITIES.map((util) => {
            const Icon = getUtilityIcon(util.id);
            const isSelected = util.id === activeMeta.id;
            return (
              <button
                key={util.id}
                type="button"
                aria-current={isSelected ? 'page' : undefined}
                onClick={() => {
                  setTransferNotice(null);
                  selectTool(util.id);
                }}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-[#818cf8] bg-[rgba(129,140,248,0.16)] text-[#f8fafc]'
                    : 'border-[rgba(148,163,184,0.18)] bg-[#0f172a] text-[#94a3b8] hover:text-[#e2e8f0]'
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
            return (
              <section key={group.id} aria-label={group.label} className="space-y-3">
                <div>
                  <h2 className="text-sm font-semibold text-[#f8fafc]">{group.label}</h2>
                  <p className="text-xs text-[#94a3b8]">{group.subtitle}</p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {groupItems.map((util) => {
                    const Icon = getUtilityIcon(util.id);
                    return (
                      <Card
                        key={util.id}
                        variant="elevated"
                        className="flex flex-col justify-between"
                      >
                        <CardContent className="p-4 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[rgba(129,140,248,0.3)] bg-[rgba(129,140,248,0.12)] text-[#818cf8]">
                              <Icon className="h-4 w-4" aria-hidden="true" />
                            </span>
                            <StatusIndicator
                              status={util.trackedInHistory ? 'completed' : 'neutral'}
                              label={util.trackedInHistory ? 'Tracked' : 'Stateless'}
                              showDot={false}
                            />
                          </div>

                          <div className="space-y-1">
                            <h3 className="text-sm font-semibold text-[#f8fafc]">{util.title}</h3>
                            <div className="font-mono text-[10px] text-[#64748b] truncate">
                              {util.technicalName} · {util.endpoint}
                            </div>
                            <p className="text-xs text-[#94a3b8] leading-relaxed">
                              {util.description}
                            </p>
                          </div>
                        </CardContent>

                        <div className="px-4 pb-4">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="w-full"
                            onClick={() => {
                              setTransferNotice(null);
                              selectTool(util.id);
                            }}
                            rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
                          >
                            Open {util.title}
                          </Button>
                        </div>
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
            <PlaygroundUtility incomingTransfer={playgroundTransfer} />
          ) : null}
          {activeTool === 'prompts' ? (
            <PromptBuilderUtility onSendToPlayground={handleTransferPrompt} />
          ) : null}
          {activeTool === 'summarize' ? (
            <SummarizeUtility incomingText={summarizeTransfer} />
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
